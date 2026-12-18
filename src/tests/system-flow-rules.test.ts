import { describe, expect, it } from 'vitest';
import { applySystemDelivery } from '../domain/commands';
import { DataError, IdSchema } from '../domain/common';
import { GameStateSchema } from '../domain/state';
import { openingTimeBase, pendingOpeningClock } from '../domain/openingTime';
import { applySystemCommand, redeemSystemProduct, restockSystemShop, settleSystemTasks, systemFlags, systemPoints } from '../domain/systemFlow/rules';
import type { SystemCommand, SystemProduct, SystemTemplateId } from '../domain/systemFlow/schema';
import { SystemConfigSchema } from '../domain/systemFlow/schema';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { game, gameTime } from './fixtures/game';

const bound = (id: SystemTemplateId = 'faction') => Object.assign(game(), { system: initializeSystem(createSystemConfig(id)) });
const clock = (hours: number) => new Date(Date.parse(gameTime) + hours * 3_600_000).toISOString();
const normal: Extract<SystemCommand, { type: 'ProposeSystemTask' }>['task'] = {
  id: 'job', kind: 'normal', goal: '签下供货合同', condition: '双方签字', deadline: clock(10),
  reward: { points: 5, deliveries: [] },
};
const checkin = { ...normal, kind: 'checkin' as const, goal: '在车站签到', condition: '限时到达', locationId: 'station', startsAt: clock(2), deadline: clock(3) };
const product: SystemProduct = {
  id: 'ticket', name: '车票', description: '旧式车票', price: 7, delivery: { kind: 'item', category: 'document', name: '车票', quantity: 1 },
};
type CommandInput = SystemCommand extends infer C ? C extends SystemCommand ? Omit<C, 'commandId' | 'evidence'> : never : never;
function run(state: ReturnType<typeof bound>, command: CommandInput) {
  applySystemCommand(state, { ...command, commandId: 'cmd', evidence: '本回合实际变化' }, 'current-turn', applySystemDelivery);
}
function issue(state: ReturnType<typeof bound>, task = normal) { run(state, { type: 'ProposeSystemTask', task }); }

describe('系统流规则与正式账本', () => {
  it('旧存档缺省不绑定；同一模板的两个存档有各自独立的运行数据', () => {
    const legacy = game();
    expect(GameStateSchema.parse(JSON.parse(JSON.stringify(legacy)))).toEqual(legacy);
    expect(legacy).not.toHaveProperty('system');
    for (const id of ['faction', 'checkin'] as const) {
      const a = bound(id), b = bound(id);
      systemPoints(a.system).value = 5;
      expect(systemPoints(b.system).value).toBe(30);
      expect(GameStateSchema.parse(JSON.parse(JSON.stringify(a))).system).toEqual(a.system);
      expect(a.system.taskRules.penaltyEnabled).toBe(id === 'faction');
      expect(a.system.pointSources).toEqual([{ kind: id === 'faction' ? 'task' : 'checkin' }]);
    }
  });
  it('仅初次、满游戏时长且有空位时可发任务', () => {
    const s = bound(); s.system.taskRules.maxActive = 1;
    issue(s);
    expect(systemFlags(s.system, clock(12)).canIssue).toBe(false);
    expect(() => issue(s, { ...normal, id: 'other' })).toThrow();
    run(s, { type: 'ResolveSystemTask', taskId: 'job', outcome: 'completed' });
    expect(systemFlags(s.system, clock(7.9)).canIssue).toBe(false);
    expect(systemFlags(s.system, clock(8)).canIssue).toBe(true);
  });
  it.each([normal, checkin])('拒绝发布时已到期的 $kind 任务，旧开闸时钟不会让它入账', task => {
    const s = bound();
    s.worldClock = clock(4);
    const before = structuredClone(s);
    const requestSystem = { ...s.system, lastIssuedAt: gameTime };
    for (const deadline of [clock(3), clock(4)]) {
      expect(() => applySystemCommand(s, { type: 'ProposeSystemTask', commandId: 'late', evidence: '发布',
        task: { ...task, deadline } }, 'turn', applySystemDelivery, gameTime, requestSystem)).toThrow('截止时间');
      expect(s).toEqual(before);
    }
    issue(s, { ...task, deadline: clock(5) });
    expect(s.system.tasks).toMatchObject([{ status: 'active', issuedAt: clock(4) }]);
  });
  it('一个任务多笔奖励合计截顶，完成后通过正式收入、物品及资产命令发货', () => {
    const s = bound();
    s.system.rewardCaps = { money: 100, items: 2, assets: 1 };
    issue(s, { ...normal, reward: { points: 8, deliveries: [
      { kind: 'money', amount: 50 }, { kind: 'money', amount: 300 },
      { kind: 'item', name: '车票', quantity: 9 }, { kind: 'item', name: '铅笔', quantity: 1 },
      { kind: 'asset', assetKind: 'vehicle', name: '面包车', value: 500000 },
      { kind: 'asset', assetKind: 'property', name: '办公室' },
    ] } });
    const promised = structuredClone(s.system.tasks[0].reward);
    expect(promised.deliveries).toHaveLength(4);
    expect(s.economy.balances.CNY.onlineBalance).toBe(20000);
    run(s, { type: 'ResolveSystemTask', taskId: normal.id, outcome: 'completed' });
    expect(s.system.tasks[0].reward).toEqual(promised);
    expect(s.economy.balances.CNY.onlineBalance).toBe(20100);
    expect(Object.values(s.economy.incomes).map(i => [i.amount, i.source])).toEqual([[50, '系统：黑道养成系统'], [50, '系统：黑道养成系统']]);
    expect(Object.values(s.items)).toMatchObject([{ name: '车票', quantity: 2 }]);
    expect(Object.values(s.economy.vehicles)).toMatchObject([{ name: '面包车', ownerRef: { kind: 'protagonist', id: 'hero' } }]);
    expect(systemPoints(s.system).value).toBe(38);
    expect(() => run(s, { type: 'ResolveSystemTask', taskId: normal.id, outcome: 'completed' })).toThrow();
    expect(GameStateSchema.parse(s)).toEqual(s);
  });
  it('过期普通任务只扣一次，处罚止于零；签到模板漏签不扣积分', () => {
    const a = bound(), b = bound('checkin');
    a.system.taskRules.penaltyPoints = 100;
    for (const s of [a,b]) {
      issue(s, s === a ? normal : checkin);
      s.worldClock = clock(11);
      settleSystemTasks(s, 'timeout', applySystemDelivery);
      settleSystemTasks(s, 'again', applySystemDelivery);
      expect(s.system.tasks[0].status).toBe('failed');
      expect(s.system.records.filter(r => r.kind === 'failed')).toHaveLength(1);
    }
    expect(systemPoints(a.system).value).toBe(0);
    expect(systemPoints(b.system).value).toBe(30);
  });
  it('签到由最终位置与游戏时钟共同判定，时段两端均可到达', () => {
    for (const time of [2, 3]) {
      const s = bound('checkin');
      s.locations.station = { id: 'station', name: '车站' };
      issue(s, checkin);
      expect(() => run(s, { type: 'ResolveSystemTask', taskId: normal.id, outcome: 'completed' })).toThrow();
      s.protagonist.locationId = 'station';
      settleSystemTasks(s, 'early', applySystemDelivery);
      s.worldClock = clock(time); s.protagonist.locationId = 'chongqing';
      if (time < 3) settleSystemTasks(s, 'wrong-location', applySystemDelivery);
      expect(s.system.tasks[0].status).toBe('active');
      s.protagonist.locationId = 'station';
      settleSystemTasks(s, 'visit', applySystemDelivery);
      settleSystemTasks(s, 'replay', applySystemDelivery);
      expect(systemPoints(s.system).value).toBe(35);
      expect(s.system.records.map(row => row.kind)).toEqual(['issued', 'completed']);
    }
  });
  it('跨越整个时段按途中实际停留地签到，漏签、过期与迟发任务不补签', () => {
    const s = bound('checkin');
    s.system.taskRules.intervalHours = 0; s.system.taskRules.maxActive = 4;
    issue(s, checkin);
    issue(s, { ...checkin, id: 'missed', locationId: 'elsewhere' });
    s.worldClock = clock(4);
    expect(() => issue(s, { ...checkin, id: 'late-issue' })).toThrow('截止时间');
    const route = [
      { locationId: 'chongqing', from: clock(0), until: clock(1) },
      { locationId: 'station', from: clock(1), until: clock(3.5) },
      { locationId: 'chongqing', from: clock(3.5), until: clock(4) },
    ];
    settleSystemTasks(s, 'travel', applySystemDelivery, route);
    settleSystemTasks(s, 'travel', applySystemDelivery, route);
    expect(s.system.tasks.map(t => t.status)).toEqual(['completed', 'failed']);
    expect(systemPoints(s.system).value).toBe(35);
  });
  it('待定开局的商城操作与指定发货实体归正为真实开场时间，正式库和无关资产原样保留', () => {
    const s = bound(); s.worldClock = pendingOpeningClock; s.openingTimePending = true;
    const cash: SystemProduct = { ...product, id: 'cash', price: 2, delivery: { kind: 'money', amount: 50 } };
    const car: SystemProduct = { ...product, id: 'car', price: 3, delivery: { kind: 'asset', name: '车', assetKind: 'vehicle' } };
    s.economy.vehicles['existing-car'] = { currencyId: 'CNY', id: 'existing-car', name: '自有车辆', kind: 'vehicle', model: '轿车',
      ownerRef: { kind: 'protagonist', id: s.protagonist.id }, estimatedValue: null, acquiredAt: pendingOpeningClock, source: '原有资产', statusText: '' };
    restockSystemShop(s, [cash, car], 'first-stock');
    redeemSystemProduct(s, 'cash', 'first-money', applySystemDelivery);
    redeemSystemProduct(s, 'car', 'first-car', applySystemDelivery);
    const before = GameStateSchema.parse(JSON.parse(JSON.stringify(s)));
    expect(s.economy.balances.CNY.onlineBalance).toBe(20050);
    const base = openingTimeBase(s, { turnKind: 'opening', userInput: '', story: {
      turnKind: 'opening', narrative: '正文', summary: '摘要',
      variableGuide: [{ group: 'time', subjectHint: 'time:opening', observedFact: JSON.stringify({ startAt: gameTime, endAt: gameTime }) }],
    } });
    expect(s).toEqual(before);
    expect(systemFlags(base.system!, gameTime).needsStock).toBe(false);
    expect(base.system?.records.map(r => r.at)).toEqual([gameTime, gameTime, gameTime]);
    expect(base.economy.balances.CNY.onlineBalance).toBe(20050);
    expect(Object.values(base.economy.incomes).map(i => i.receivedAt)).toEqual([gameTime]);
    expect(Object.values(base.economy.vehicles).map(v => v.acquiredAt)).toEqual([pendingOpeningClock, gameTime]);
    expect(GameStateSchema.safeParse(base).success).toBe(true);
    const foreign = structuredClone(s), first = Object.values(s.economy.incomes)[0];
    foreign.economy.incomes.foreign = { ...first, id: 'foreign', source: '另一笔收入' };
    expect(GameStateSchema.safeParse(foreign).success).toBe(false);
  });
  it('开局未定的现金账户不能记账时仅该兑换失败，物品仍可照常购买', () => {
    const s = bound(); s.worldClock = pendingOpeningClock; s.openingTimePending = true;
    s.economy.balances.CNY.cash = null; s.economy.balances.CNY.onlineBalance = null;
    restockSystemShop(s, [{ ...product, id: 'cash', delivery: { kind: 'money', amount: 10 } }, product], 'first-stock');
    const before = structuredClone(s);
    expect(() => redeemSystemProduct(s, 'cash', 'money', applySystemDelivery)).toThrow('开局结算确定余额');
    expect(s).toEqual(before);
    redeemSystemProduct(s, product.id, 'first-item', applySystemDelivery);
    expect(Object.values(s.items)).toMatchObject([{ name: product.name }]);
  });
  it('进货只在首次或满一个游戏日开放；价格以积分上限截断，手动进货刷新时间', () => {
    const s = bound(); systemPoints(s.system).max = 35;
    expect(systemFlags(s.system, gameTime).needsStock).toBe(true);
    run(s, { type: 'RestockSystemShop', products: [{ ...product, price: 999 }] });
    expect(s.system.shop.products[0].price).toBe(35);
    expect(systemFlags(s.system, clock(23.9)).needsStock).toBe(false);
    expect(systemFlags(s.system, clock(24)).needsStock).toBe(true);
    expect(() => run(s, { type: 'RestockSystemShop', products: [product] })).toThrow();
    s.worldClock = clock(23);
    restockSystemShop(s, [product], 'refresh');
    restockSystemShop(s, [product], 'refresh');
    expect(s.system.records).toHaveLength(2);
    expect(systemFlags(s.system, clock(24)).needsStock).toBe(false);
  });
  it('兑换按一次操作扣分、发货和写记录，积分不足时完整保留原值', () => {
    const s = bound(); restockSystemShop(s, [product], 'refresh');
    redeemSystemProduct(s, 'ticket', 'redeem-1', applySystemDelivery);
    redeemSystemProduct(s, 'ticket', 'redeem-1', applySystemDelivery);
    expect(Object.values(s.items)).toMatchObject([{ name: '车票', quantity: 1 }]);
    expect(systemPoints(s.system).value).toBe(23);
    expect(s.system.records[1]).toMatchObject({ kind: 'redeemed', productId: 'ticket', operationId: 'redeem-1', afterTurnNumber: 0 });
    systemPoints(s.system).value = 3;
    const before = structuredClone(s);
    expect(() => redeemSystemProduct(s, 'ticket', 'redeem-2', applySystemDelivery)).toThrow('还差 4 积分');
    expect(s).toEqual(before);
  });
  it('最长任务与兑换标识可同名；已有实体撞名仅影响本项发货，预览和重放引用稳定', () => {
    const id = 'a'.repeat(128);
    const s = bound();
    issue(s, { ...normal, id, reward: { points: 0, deliveries: [
      { kind: 'item', name: '签到章', quantity: 1 }, { kind: 'item', name: '地图册', quantity: 1 },
    ] } });
    const complete = { type: 'ResolveSystemTask', taskId: id, outcome: 'completed' } as const;
    const preview = structuredClone(s);
    run(preview, complete);
    const [stamp, map] = Object.values(preview.items);

    s.locations[stamp.id] = { id: stamp.id, name: '原存档地点' };
    const beforeShop = structuredClone(s);
    run(beforeShop, complete);
    restockSystemShop(s, [{ ...product, id }], 'manual-stock');
    redeemSystemProduct(s, id, id, applySystemDelivery);
    redeemSystemProduct(s, id, id, applySystemDelivery);
    run(s, complete);
    expect(s.locations[stamp.id].name).toBe('原存档地点');
    const actual = Object.values(s.items);
    expect(actual.map(i => i.name)).toEqual([product.name, '签到章', '地图册']);
    const actualRewards = actual.filter(item => item.name !== product.name);
    expect(actualRewards).toEqual(Object.values(beforeShop.items));
    expect(actualRewards[0].id).not.toBe(stamp.id);
    expect(actualRewards[1].id).toBe(map.id);
    expect(actual.every(item => IdSchema.safeParse(item.id).success)).toBe(true);
    expect(GameStateSchema.parse(s)).toEqual(s);
  });
  it('数值换算仅按实际增加计分，保留零头，保留的来源类型不会自动发分', () => {
    const s = bound();
    const stat = s.system.stats[1]; stat.max = 8;
    s.system.pointSources = [{ kind: 'stat', statId: stat.id, unitsPerPoint: 3 },
      { kind: 'periodic', intervalHours: 1, points: 500 }, { kind: 'affinity', threshold: 10, points: 100 }];
    expect(SystemConfigSchema.shape.pointSources.safeParse(s.system.pointSources).success).toBe(true);
    run(s, { type: 'AdjustSystemStat', statId: stat.id, delta: 2 });
    expect(systemPoints(s.system).value).toBe(30);
    run(s, { type: 'AdjustSystemStat', statId: stat.id, delta: 1000 });
    expect(s.system.conversionRemainders[stat.id]).toBe(2);
    expect(systemPoints(s.system).value).toBe(32);
    expect(() => run(s, { type: 'AdjustSystemStat', statId: 'points', delta: 55 })).toThrow();
    issue(s);
    run(s, { type: 'ResolveSystemTask', taskId: normal.id, outcome: 'completed' });
    expect(systemPoints(s.system).value).toBe(32);
  });
  it('签到完成即结算积分，单个奖项失败只跳过该项，其他奖励和同位置签到均保留', () => {
    const s = bound('checkin');
    s.system.taskRules.intervalHours = 0;
    const arrival = { ...checkin, locationId: 'chongqing' };
    issue(s, { ...arrival, reward: { points: 50, deliveries: [
      { kind: 'money', amount: 50 }, { kind: 'asset', assetKind: 'property', name: '办公室', locationId: 'missing-location' },
      { kind: 'item', name: '办公凭条', quantity: 1 },
    ] } });
    issue(s, { ...arrival, id: 'second' });
    s.worldClock = clock(2);
    settleSystemTasks(s, 'visit', applySystemDelivery);
    expect(s.economy.balances.CNY.onlineBalance).toBe(20050);
    expect(Object.values(s.economy.incomes)).toHaveLength(1);
    expect(s.economy.properties).toEqual({});
    expect(Object.values(s.items)).toMatchObject([{ name: '办公凭条', id: expect.stringMatching(/-3$/) }]);
    expect(s.system.tasks.map(t => t.status)).toEqual(['completed', 'completed']);
    expect(systemPoints(s.system).value).toBe(85);
    expect(s.system.records.filter(r => r.kind === 'reward_undelivered')).toMatchObject([{
      turnId: 'visit', taskId: 'job', deliveryIndex: 1, reason: 'SYSTEM_DELIVERY', text: expect.stringContaining('办公室'),
    }]);
    const before = structuredClone(s);
    settleSystemTasks(s, 'again', applySystemDelivery);
    expect(s).toEqual(before);
    s.worldClock = clock(24);
    settleSystemTasks(s, 'later', applySystemDelivery);
    expect(s.system).toEqual(before.system);
    expect(GameStateSchema.safeParse(s).success).toBe(true);
  });
  it('发货指令部分写入后失败仍回滚该行；普通任务与商城使用各自的结算规则', () => {
    const s = bound();
    const failIncome: typeof applySystemDelivery = (state, command, turnId) => {
      applySystemDelivery(state, command, turnId);
      if (command.type === 'ReceiveIncome') throw new DataError('INCOME_FAILURE', '本次入账失败');
    };
    issue(s, { ...normal, reward: { points: 7, deliveries: [
      { kind: 'money', amount: 100 }, { kind: 'item', name: '签收单', quantity: 1 },
    ] } });
    applySystemCommand(s, { type: 'ResolveSystemTask', taskId: normal.id, outcome: 'completed',
      commandId: 'complete', evidence: '签收' }, 'turn', failIncome);
    expect(s.system.tasks[0].status).toBe('completed');
    expect(systemPoints(s.system).value).toBe(37);
    expect(s.economy.balances.CNY.onlineBalance).toBe(20000);
    expect(s.economy.incomes).toEqual({});
    expect(Object.values(s.items)).toMatchObject([{ name: '签收单', id: expect.stringMatching(/-2$/) }]);
    expect(s.system.records.filter(r => r.kind === 'reward_undelivered')).toMatchObject([{ reason: 'INCOME_FAILURE', deliveryIndex: 0 }]);
    restockSystemShop(s, [{ ...product, delivery: { kind: 'money', amount: 100 } }], 'stock');
    const before = structuredClone(s);
    expect(() => redeemSystemProduct(s, product.id, 'failed-exchange', failIncome)).toThrow('本次入账失败');
    expect(s).toEqual(before);
  });
});

it.each([normal, checkin])('取消过期的 $kind 任务，保存取消记录且不发奖励或处罚', task => {
  const state = bound();
  issue(state, { ...task, reward: { points: 10, deliveries: [{ kind: 'money', amount: 200 }] } });
  state.worldClock = clock(24);
  const before = structuredClone(state);
  run(state, { type: 'ResolveSystemTask', taskId: task.id, outcome: 'cancelled' });
  expect(state.system.tasks[0]).toEqual({ ...before.system.tasks[0], status: 'cancelled' });
  expect(state.system.stats).toEqual(before.system.stats);
  expect(state.economy).toEqual(before.economy);
  expect(state.items).toEqual(before.items);
  expect(state.system.records.at(-1)).toMatchObject({ kind: 'cancelled', text: '取消任务：' + task.goal });
  expect(settleSystemTasks(state, 'next-turn', applySystemDelivery)).toEqual([]);
  expect(GameStateSchema.parse(JSON.parse(JSON.stringify(state)))).toEqual(state);
  expect(() => run(state, { type: 'UpdateSystemTask', taskId: task.id, changes: { goal: '终态不能修改' } })).toThrow();
});

it('进行中的签到任务可以改目标、条件、时段、地点和奖励，保留身份并执行奖励上限', () => {
  const state = bound('checkin');
  state.locations.station = { id: 'station', name: '车站' };
  state.system.rewardCaps = { money: 100, items: 2, assets: 0 };
  issue(state, checkin);
  const original = structuredClone(state.system.tasks[0]);
  const change = (changes: Extract<SystemCommand, { type: 'UpdateSystemTask' }>['changes']) =>
    run(state, { type: 'UpdateSystemTask', taskId: original.id, changes });
  for (const changes of [{ locationId: null }, { locationId: 'unknown' }, { startsAt: clock(4) }]) {
    expect(() => change(changes)).toThrow();
    expect(state.system.tasks[0]).toEqual(original);
  }
  const before = structuredClone(state);
  change({
    goal: '改到重庆站签到', condition: '到场登记', deadline: clock(6), startsAt: clock(5), locationId: 'chongqing',
    reward: { points: 7, deliveries: [{ kind: 'money', amount: 300 }, { kind: 'item', name: '车票', quantity: 5 },
      { kind: 'asset', assetKind: 'vehicle', name: '汽车' }] },
  });
  expect(state.system.tasks[0]).toEqual({
    ...original, goal: '改到重庆站签到', condition: '到场登记', deadline: clock(6), startsAt: clock(5), locationId: 'chongqing',
    reward: { points: 7, deliveries: [{ kind: 'money', amount: 100 }, { kind: 'item', name: '车票', quantity: 2 }] },
  });
  expect(state.economy).toEqual(before.economy);
  expect(state.system.stats).toEqual(before.system.stats);
  expect(state.system.records).toEqual(before.system.records);
});
