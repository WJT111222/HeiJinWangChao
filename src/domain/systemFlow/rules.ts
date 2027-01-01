import { readBalance } from '../economy/accounts';
import { currencyFor, formatAmount } from '../economy/money';
import { allEntityIds } from '../commands';
import { isSystemCommandType } from './protocol';
import type { DomainCommand } from '../commands';
import { DataError, requireData } from '../common';
import { pendingOpeningClock } from '../openingTime';
import type { GameState } from '../state';
import { hash53 } from '../worldbook/triggerSupport';
import { checkRedParticipants, settleAttentionDecay } from './autonomous';
import { hasSystemCapability } from './capabilities';
import { addSystemRecord as addRecord, systemPoints } from './records';
import { SystemTaskSchema } from './schema';
import type { SystemCommand, SystemDelivery, SystemProduct, SystemReward, SystemState, SystemTask } from './schema';
export { systemPoints } from './records';

export type SystemDeliveryCommand = Extract<DomainCommand, { type: 'ReceiveIncome' | 'AcquireItem' | 'AcquireAsset' }>;
type Deliver = (state: GameState, command: SystemDeliveryCommand, turnId: string) => void;
type GrantOrigin = { taskId: string } | { operationId: string; productId: string };
const hour = 3_600_000;

export function isSystemCommand(command: { type: string }): command is SystemCommand {
  return isSystemCommandType(command.type);
}

export function systemTaskDeadlinePassed(deadline: string, publicationClock: string) {
  return Date.parse(deadline) <= Date.parse(publicationClock);
}

export function systemFlags(system: SystemState, clock: string) {
  const elapsed = (from: string, hours: number) => clock !== pendingOpeningClock &&
    from !== pendingOpeningClock && Date.parse(clock) - Date.parse(from) >= hours * hour;
  const interval = system.taskRules.intervalHours;
  return {
    canIssue: system.tasks.filter(task => task.status === 'active').length < system.taskRules.maxActive
      && (!system.lastIssuedAt || interval === 0 || elapsed(system.lastIssuedAt, interval)),
    needsStock: !system.shop.lastStockAt || elapsed(system.shop.lastStockAt, 24),
  };
}

function boundSystem(state: GameState) {
  requireData(state.system, 'SYSTEM_UNBOUND', '此存档没有绑定系统');
  return state.system;
}
function paysTaskPoints(system: SystemState, kind: SystemTask['kind']) {
  return system.pointSources.some(rule => rule.kind === 'task' || (rule.kind === 'checkin' && kind === 'checkin'));
}

function cappedReward(system: SystemState, reward: SystemReward, kind: SystemTask['kind']): SystemReward {
  const left = { ...system.rewardCaps };
  const deliveries: SystemDelivery[] = [];
  const moneyRemaining = new Map<string, number>();
  for (const delivery of reward.deliveries) {
    if (delivery.kind === 'money') {
      const id = delivery.currencyId ?? system.currencyId;
      const remaining = moneyRemaining.get(id) ?? left.money;
      const amount = Math.min(remaining, delivery.amount);
      if (amount > 0) deliveries.push({ ...delivery, amount });
      moneyRemaining.set(id, remaining - amount);
    } else if (delivery.kind === 'item') {
      const quantity = Math.min(left.items, delivery.quantity);
      if (quantity > 0) deliveries.push({ ...delivery, quantity });
      left.items -= quantity;
    } else if (left.assets > 0) {
      deliveries.push({ ...delivery });
      left.assets--;
    }
  }
  return { points: paysTaskPoints(system, kind) ? Math.min(reward.points, systemPoints(system).max) : 0, deliveries };
}

function deliveryCommand(state: GameState, id: string, delivery: SystemDelivery, at: string, reason: string): SystemDeliveryCommand {
  const ownerRef = { kind: 'protagonist' as const, id: state.protagonist.id };
  const fields = { commandId: id, evidence: reason };
  const source = '系统：' + boundSystem(state).name;
  if (delivery.kind === 'money') {
    const currencyId = delivery.currencyId ?? boundSystem(state).currencyId;
    const online = readBalance(state.economy, { currencyId, kind: 'onlineBalance' });
    const cash = readBalance(state.economy, { currencyId, kind: 'cash' });
    requireData(delivery.account || !state.openingTimePending || online != null || cash != null,
      'UNKNOWN_BALANCE', '账户余额尚未确定，请在开局结算确定余额后兑换现金。');
    return { ...fields, type: 'ReceiveIncome', income: {
      id, amount: delivery.amount, currencyId, account: delivery.account ?? (online != null ? 'onlineBalance' : 'cash'),
      status: 'received', receivedAt: at, source,
    } };
  }
  if (delivery.kind === 'item') return { ...fields, type: 'AcquireItem', item: {
    id, ownerRef, name: delivery.name, category: delivery.category ?? 'other', quantity: delivery.quantity,
    conditionText: '', description: delivery.description,
  } };
  const common = { id, ownerRef, name: delivery.name, currencyId: delivery.currencyId ?? boundSystem(state).currencyId, estimatedValue: delivery.value ?? null,
    statusText: delivery.description ?? '', source, acquiredAt: at };
  if (delivery.assetKind === 'property' || delivery.assetKind === 'vehicle') {
    const locationId = delivery.locationId ?? state.protagonist.locationId;
    requireData(Object.hasOwn(state.locations, locationId), 'SYSTEM_DELIVERY', '资产发货地点不存在');
    return { ...fields, type: 'AcquireAsset', asset: delivery.assetKind === 'property'
      ? { ...common, kind: 'property', locationId, ownershipText: '主角持有' }
      : { ...common, kind: 'vehicle', model: delivery.name, locationId } };
  }
  return { ...fields, type: 'AcquireAsset', asset: { ...common, kind: 'other', category: '系统奖励', details: delivery.description ?? '' } };
}

// Run each ledger command on its own copy. ReceiveIncome can write a balance and a receipt together.
function postDelivery(state: GameState, command: SystemDeliveryCommand, turnId: string, deliver: Deliver) {
  const pending = { ...state, economy: { ...state.economy } };
  if (command.type === 'AcquireItem') pending.items = { ...state.items };
  else if (command.type === 'ReceiveIncome') pending.economy.incomes = { ...state.economy.incomes };
  else {
    const table = command.asset.kind === 'property' ? 'properties' : command.asset.kind === 'vehicle' ? 'vehicles' : 'otherAssets';
    // All three asset commands create a new row and leave the existing rows alone.
    pending.economy = { ...pending.economy, [table]: { ...state.economy[table] } };
  }
  deliver(pending, command, turnId);
  state.economy = pending.economy;
  state.items = pending.items;
}

function grant(state: GameState, origin: GrantOrigin, deliveries: readonly SystemDelivery[], turnId: string, reason: string, deliver: Deliver) {
  const delivered: { id: string; type: SystemDeliveryCommand['type'] }[] = [];
  if (!deliveries.length) return delivered;
  const used = new Set(allEntityIds(state));
  // An accepted downstream command can reference these IDs before the transaction commits.
  // Manual purchases must never occupy a projected task reward's slot.
  const source = 'taskId' in origin ? 'task-' + hash53(origin.taskId).toString(36)
    : 'shop-' + hash53(JSON.stringify([origin.operationId, origin.productId])).toString(36);
  for (const [index, delivery] of deliveries.entries()) {
    if (delivery.kind === 'money' && !delivery.amount) continue;
    const baseId = `sys-${source}-${index + 1}`;
    let id = baseId;
    for (let suffix = 1; used.has(id); suffix++) id = `${baseId}-${suffix}`;
    try {
      const command = deliveryCommand(state, id, delivery, state.worldClock, reason);
      postDelivery(state, command, turnId, deliver);
      used.add(id);
      delivered.push({ id, type: command.type });
    } catch (error) {
      if (!(error instanceof DataError) || !('taskId' in origin)) throw error;
      const label = delivery.kind === 'money' ? formatAmount({ minor: delivery.amount, currencyId: delivery.currencyId ?? boundSystem(state).currencyId }, state.economy.currencies) : delivery.name;
      addRecord(state, 'reward_undelivered', `${reason}，第 ${index + 1} 项「${label}」：${error.message}`,
        { turnId, taskId: origin.taskId, deliveryIndex: index, reason: error.code });
    }
  }
  return delivered;
}

function resolve(state: GameState, task: SystemTask, outcome: Exclude<SystemTask['status'], 'active'>, turnId: string, deliver: Deliver) {
  const system = boundSystem(state);
  const points = systemPoints(system);
  const previous = points.value;
  if (outcome === 'completed') {
    checkRedParticipants(state, task);
    points.value = Math.min(points.max, points.value + task.reward.points);
  } else if (outcome === 'failed' && system.taskRules.penaltyEnabled) {
    points.value = Math.max(points.min, points.value - system.taskRules.penaltyPoints);
  }
  task.status = outcome;
  const change = points.value - previous;
  const delta = change ? `（积分${change > 0 ? '+' : ''}${change}）` : '';
  const label = { completed: '完成任务：', failed: '任务失败：', cancelled: '取消任务：' };
  addRecord(state, outcome, label[outcome] + task.goal + delta, { turnId });
  if (outcome === 'completed') grant(state, { taskId: task.id }, task.reward.deliveries, turnId, '系统任务完成：' + task.goal, deliver);
}

function validateDeliveries(state: GameState, deliveries: readonly SystemDelivery[]) {
  for (const delivery of deliveries)
    if (delivery.kind !== 'item' && delivery.currencyId !== undefined)
      currencyFor(state.economy.currencies, delivery.currencyId);
}

export function validateSystemCurrencies(state: GameState, command: SystemCommand) {
  if (command.type === 'ProposeSystemTask') validateDeliveries(state, command.task.reward.deliveries);
  if (command.type === 'UpdateSystemTask' && command.changes.reward) validateDeliveries(state, command.changes.reward.deliveries);
  if (command.type === 'RestockSystemShop') validateDeliveries(state, command.products.map(product => product.delivery));
}

function stock(state: GameState, products: readonly SystemProduct[], origin: { turnId?: string; operationId?: string }) {
  const system = boundSystem(state);
  requireData(products.length && new Set(products.map(p => p.id)).size === products.length, 'SYSTEM_STOCK', '商品列表为空或商品 ID 重复');
  validateDeliveries(state, products.map(product => product.delivery));
  const ceiling = systemPoints(system).max;
  system.shop = { products: products.map(p => ({ ...p, delivery: { ...p.delivery }, price: Math.min(ceiling, p.price) })), lastStockAt: state.worldClock };
  addRecord(state, 'restocked', '商城进货：' + products.map(p => p.name).join('、'), origin);
}

export function restockSystemShop(state: GameState, products: readonly SystemProduct[], operationId: string, turnId?: string) {
  const system = boundSystem(state);
  const old = system.records.find(r => r.operationId === operationId);
  if (old) {
    requireData(old.kind === 'restocked', 'SYSTEM_CONFLICT', '商城操作 ID 已用于其他操作');
    return;
  }
  stock(state, products, { operationId, ...(turnId ? { turnId } : {}) });
}

export function attentionConversion(system: SystemState) {
  if (!hasSystemCapability(system.templateId, 'attentionConversion')) return undefined;
  const rate = system.pointSources.find(source => source.kind === 'stat' && source.statId === 'attention' && source.consume);
  const stat = system.stats.find(s => s.id === 'attention');
  if (!stat || rate?.kind !== 'stat') return undefined;
  const points = systemPoints(system);
  const convertible = Math.min(points.max - points.value, Math.floor((stat.value - stat.min) / rate.unitsPerPoint));
  return { points: convertible, units: convertible * rate.unitsPerPoint, unitsPerPoint: rate.unitsPerPoint };
}

export function convertAttention(state: GameState, operationId: string) {
  const system = boundSystem(state);
  const old = system.records.find(r => r.operationId === operationId);
  if (old) {
    requireData(old.source === 'conversion', 'SYSTEM_CONFLICT', '此操作 ID 已经用于其他交易');
    return;
  }
  const quote = attentionConversion(system);
  requireData(quote && quote.points > 0, 'SYSTEM_POINTS', '当前没有可兑换的关注度，或积分已达到上限');
  const stat = system.stats.find(s => s.id === 'attention')!;
  stat.value -= quote.units;
  systemPoints(system).value += quote.points;
  addRecord(state, 'stat', `消耗 ${quote.units} 关注度兑换 ${quote.points} 积分，剩余关注度 ${stat.value}。`,
    { source: 'conversion', operationId });
}

export function redeemSystemProduct(state: GameState, productId: string, operationId: string, deliver: Deliver) {
  const system = boundSystem(state);
  const old = system.records.find(r => r.operationId === operationId);
  if (old) {
    requireData(old.kind === 'redeemed' && old.productId === productId, 'SYSTEM_CONFLICT', '商城操作 ID 已用于其他兑换');
    return;
  }
  const product = system.shop.products.find(p => p.id === productId);
  requireData(product, 'SYSTEM_PRODUCT', '商品已更换，请重新查看商城');
  const points = systemPoints(system);
  requireData(points.value >= product.price, 'SYSTEM_POINTS', `兑换还差 ${product.price - points.value} 积分`);
  const [delivery] = grant(state, { operationId, productId }, [product.delivery], operationId, '系统商城兑换：' + product.name, deliver);
  points.value -= product.price;
  addRecord(state, 'redeemed', `兑换${product.name}（${product.price} 积分）`, { productId, operationId,
    ...(state.openingTimePending && delivery ? { openingDelivery: delivery } : {}) });
}

export function applySystemCommand(state: GameState, command: SystemCommand, turnId: string, deliver: Deliver,
  gateClock = state.worldClock, gateSystem?: SystemState) {
  const system = boundSystem(state);
  switch (command.type) {
    case 'ProposeSystemTask': {
      const task = command.task;
      requireData(!systemTaskDeadlinePassed(task.deadline, state.worldClock), 'SYSTEM_TASK_DEADLINE', '任务截止时间必须晚于发布时间');
      requireData(!gateSystem || systemFlags(gateSystem, gateClock).canIssue, 'SYSTEM_ISSUE', '本回合尚未开放新任务');
      requireData(systemFlags(system, gateClock).canIssue, 'SYSTEM_ISSUE', '任务栏已满或尚未达到发任务间隔');
      requireData(!system.tasks.some(t => t.id === task.id), 'SYSTEM_TASK', '任务 ID 已存在');
      checkRedParticipants(state, task);
      const reward = cappedReward(system, task.reward, task.kind);
      system.tasks.push({ ...task, status: 'active', reward, issuedAt: state.worldClock });
      system.lastIssuedAt = state.worldClock;
      addRecord(state, 'issued', '发布任务：' + task.goal, { turnId });
      break;
    }
    case 'ResolveSystemTask': {
      const task = system.tasks.find(t => t.id === command.taskId);
      requireData(task?.status === 'active' && (command.outcome === 'cancelled' || task.kind === 'normal'),
        'SYSTEM_TASK', '只能判定进行中的普通任务，取消也适用于签到任务');
      requireData(command.outcome !== 'completed' || Date.parse(state.worldClock) <= Date.parse(task.deadline), 'SYSTEM_EXPIRED', '任务已过期，不能再判定完成');
      resolve(state, task, command.outcome, turnId, deliver);
      break;
    }
    case 'UpdateSystemTask': {
      const index = system.tasks.findIndex(task => task.id === command.taskId);
      const task = system.tasks[index];
      requireData(task?.status === 'active', 'SYSTEM_TASK', '只能修改进行中的系统任务');
      const { startsAt, locationId, reward, ...changes } = command.changes;
      const next = { ...task, ...changes };
      if (startsAt === null) delete next.startsAt;
      else if (startsAt !== undefined) next.startsAt = startsAt;
      if (locationId === null) delete next.locationId;
      else if (locationId !== undefined) {
        requireData(Object.hasOwn(state.locations, locationId), 'SYSTEM_TASK', '任务地点不存在');
        next.locationId = locationId;
      }
      if (reward) next.reward = cappedReward(system, reward, task.kind);
      requireData(SystemTaskSchema.safeParse(next).success, 'SYSTEM_TASK', '签到需要地点和有效时段');
      system.tasks[index] = next;
      break;
    }
    case 'AdjustSystemStat': {
      const stat = system.stats.find(s => s.id === command.statId);
      requireData(stat && stat.id !== 'points', 'SYSTEM_STAT', '只能调整已配置的非积分数值，积分按来源结算');
      if (stat.id === 'attention') settleAttentionDecay(state, gateClock, turnId);
      const previous = stat.value;
      stat.value = Math.max(stat.min, Math.min(stat.max, previous + command.delta));
      const conversion = system.pointSources.find(rule => rule.kind === 'stat' && rule.statId === stat.id);
      if (conversion?.kind === 'stat' && !conversion.consume && stat.value > previous) {
        const remainder = Object.hasOwn(system.conversionRemainders, stat.id) ? system.conversionRemainders[stat.id] : 0;
        const units = remainder + (stat.value - previous);
        const points = systemPoints(system);
        points.value = Math.min(points.max, points.value + Math.floor(units / conversion.unitsPerPoint));
        system.conversionRemainders[stat.id] = units % conversion.unitsPerPoint;
      }
      addRecord(state, 'stat', `${stat.name} ${previous} → ${stat.value}，${command.evidence}`, { turnId });
      break;
    }
    case 'RestockSystemShop':
      requireData(!gateSystem || systemFlags(gateSystem, gateClock).needsStock, 'SYSTEM_STOCK', '本回合尚未开放进货');
      requireData(systemFlags(system, gateClock).needsStock, 'SYSTEM_STOCK', '距上次进货尚未满一个游戏日');
      stock(state, command.products, { turnId });
      break;
  }
}

export interface SystemVisit { locationId: string; from: string; until: string }
export function settleSystemTasks(state: GameState, turnId: string, deliver: Deliver, visits?: readonly SystemVisit[]) {
  const skipped: { taskId: string; message: string }[] = [];
  if (!state.system) return skipped;
  const now = Date.parse(state.worldClock);
  const route = visits ?? [{ locationId: state.protagonist.locationId, from: state.worldClock, until: state.worldClock }];
  for (const task of state.system.tasks) {
    if (task.status !== 'active') continue;
    const deadline = Date.parse(task.deadline);
    const start = Math.max(Date.parse(task.issuedAt), Date.parse(task.startsAt ?? task.issuedAt));
    const arrived = task.kind === 'checkin' && start <= deadline && route.some(visit =>
      visit.locationId === task.locationId && Date.parse(visit.until) >= start && Date.parse(visit.from) <= deadline);
    if (!arrived && now < deadline) continue;
    try { resolve(state, task, arrived ? 'completed' : 'failed', turnId, deliver); }
    catch (error) {
      if (!(error instanceof DataError)) throw error;
      skipped.push({ taskId: task.id, message: error.message });
    }
  }
  return skipped;
}
