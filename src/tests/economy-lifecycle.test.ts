import { explicitMoneyFixture } from './fixtures/moneyReply';
import { legacyMoneyFixture } from './fixtures/legacyMoney';
import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { commitCommands, DomainCommandSchema, type DomainCommand } from '../domain/commands';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { commandsForPhase } from '../domain/stageCommands';
import { parseTextVariables } from '../services/validation/aiOutputs';
import { parsePartialVariables } from '../services/validation/partialOutputs';
import { SaveRepository } from '../services/storage/saveRepository';
import { migrateSave } from '../services/storage/migrations';
import { ownedAssets } from '../ui/panels/economyView';
import { playerView } from '../ui/panels/playerView';
import { diffTurn } from '../ui/game/turnChanges';
import { phoneGame } from './fixtures/phone';
import { completeDraft, submission } from './fixtures/turn';

const action = '办理本轮财务和资产手续';
const narrative = '资产手续办理完成，各方确认了这次变更。';
const story = { turnKind: 'regular' as const, narrative, summary: '完成本轮手续', variableGuide: [] };
const write = (path: string, value: unknown) => `set economy.${path} = ${JSON.stringify(value)}`;
function commandText(rows: readonly string[]) {
  return explicitMoneyFixture(['<thinking>核对本轮发生的资产与财务变更。</thinking><说明>登记已经完成的事项。</说明><命令>', ...rows, '</命令>'].join('\n'));
}
function fixture() {
  const state = phoneGame();
  state.saveId = 'save-a';
  state.protagonist.currentWear.currentVehicleAssetId = 'car';
  const turnDraft = createTurnDraft(state.saveId, state.revision, 'financial-turn', 'regular', action);
  return { state, draft: rerollStory(turnDraft, story) };
}
async function apply(rows: string[], {state, draft} = fixture()) {
  const result = await parseTextVariables(commandText(rows), state, draft);
  return commitCommands(state, draft.turnId, state.revision, result.commands);
}
const schedule = { source: '工资', amount: 510000, account: 'onlineBalance', scheduleText: '每月十五日' } as const;
const to = { kind: 'npc', id: 'colleague' } as const;

describe('资产处置和原账目', () => {
  it('实际出售仅入账一次并沿用来源回合，取消载具和持有但保留资产及历史', async () => {
    const { state, draft } = fixture();
    const receipt = { id: 'car-sale', source: '旧车已到账款', amount: 600000, account: 'cash', receivedAt: state.worldClock };
    const sale = { action: 'sold', reason: '旧车已交割', to, income: receipt };
    const result = await parseTextVariables(commandText([write('assets[car].disposition', sale)]), state, draft);
    const next = commitCommands(state, draft.turnId, state.revision, result.commands);
    expect(next.economy.balances.CNY.cash).toBe(state.economy.balances.CNY.cash! + receipt.amount);
    expect(next.economy.balances.CNY.onlineBalance).toBe(state.economy.balances.CNY.onlineBalance);
    expect(next.economy.incomes[receipt.id]).toEqual({ ...receipt, currencyId: 'CNY', status: 'received', sourceTurnId: draft.turnId });
    expect(next.economy.vehicles.car).toMatchObject({ id: 'car', ownerRef: to, statusText: '已出售。旧车已交割' });
    expect(next.protagonist.currentWear.currentVehicleAssetId).toBeUndefined();
    expect(ownedAssets(next).some(asset => asset.id === 'car')).toBe(false);
    expect(next.timeline.at(-1)).toMatchObject({
      title: '出售 · 银色轿车', summary: '旧车已交割。接收方：许舟。处置前状态：停放中', occurredAt: state.worldClock, sourceTurnId: draft.turnId,
    });
    expect(commitCommands(next, draft.turnId, state.revision, result.commands)).toEqual(next);
  });

  it.each([
    ['transferred', { to }, '转让'],
    ['lost', {}, '遗失'],
    ['destroyed', {}, '损毁'],
    ['sold', {}, '出售'],
  ] as const)('%s 从持有中移除，仍可检索资产与抵押且不增加余额', async (kind, extra, title) => {
    const params = fixture(), {state} = params;
    const next = await apply([write('assets[flat].disposition', { action: kind, reason: '已有具体处置', ...extra })], params);
    expect(next.economy.properties.flat).toMatchObject({ id: 'flat', mortgageDebtId: 'mortgage' });
    expect(next.economy.properties.flat.ownerRef).toEqual(kind === 'transferred' ? to : undefined);
    expect(ownedAssets(next).some(asset => asset.id === 'flat')).toBe(false);
    expect(next.timeline.at(-1)?.title).toBe(title + ' · 临江公寓');
    expect(next.economy.debts).toEqual(state.economy.debts);
    expect(next.economy.incomes).toEqual(state.economy.incomes);
    expect(next.economy.balances.CNY.cash).toBe(state.economy.balances.CNY.cash);
    expect(next.economy.balances.CNY.onlineBalance).toBe(state.economy.balances.CNY.onlineBalance);
  });

  it.each(['sold', 'transferred', 'lost', 'destroyed'] as const)('%s 拒绝处置他人资产', action => {
    const { state, draft } = fixture();
    state.economy.otherAssets.studio.ownerRef = to;
    const disposition = action === 'transferred' ? { action, reason: '强行转让', to } : { action, reason: '无权处置' };
    expect(() => commitCommands(state, draft.turnId, state.revision, [{
      type: 'DisposeAsset', commandId: 'forged', evidence: narrative, assetId: 'studio', disposition,
    }])).toThrow(expect.objectContaining({ code: 'OWNERSHIP' }));
  });

  it('接收方必须是已有 NPC 或组织，未来款项使出售和到账一起失败', () => {
    const {state, draft} = fixture(), before = structuredClone(state);
    const disposal = { type: 'DisposeAsset', commandId: 'disposal', evidence: narrative, assetId: 'studio' } as const;
    expect(() => commitCommands(state, draft.turnId, state.revision, [
      { ...disposal, disposition: { action: 'transferred', reason: '交给对方', to: { kind: 'npc', id: 'unknown' } } },
    ])).toThrow(expect.objectContaining({code: 'NOT_FOUND'}));
    const income = { id: 'future', source: '尚未支付', amount: 10000, account: 'cash', receivedAt: '2099-01-01T00:00:00Z' } as const;
    expect(() => commitCommands(state, draft.turnId, state.revision, [
      { ...disposal, disposition: { action: 'sold', reason: '约定交割', income } },
    ])).toThrow(expect.objectContaining({code: 'FUTURE_INCOME'}));
    expect(DomainCommandSchema.safeParse({ ...disposal, disposition: { action: 'lost', reason: '意外遗失', income } }).success).toBe(false);
    expect(state).toEqual(before);
  });

  it('买回已出售的资产，恢复原 ID 和原有引用并且只扣款一次', async () => {
    const { state, draft } = fixture();
    const saved = await apply([write('assets[flat].disposition', { action: 'sold', reason: '原交易交割', to })], { state, draft });
    const disposed = migrateSave(JSON.parse(JSON.stringify(saved)));
    const nextDraft = rerollStory(createTurnDraft(disposed.saveId, disposed.revision, 'buy-back', 'regular', action), story);
    const price = 5000;
    const buyBack = write('assets[flat].reacquisition', { action: 'purchased', from: to, account: 'cash', price,
      reason: '完成回购交割', statusText: '主角重新持有' });
    const { commands } = await parseTextVariables(commandText([buyBack]), disposed, nextDraft);
    const next = commitCommands(disposed, nextDraft.turnId, disposed.revision, commands);
    expect(commands.map(command => command.type)).toEqual(['ReacquireAsset']);
    expect(next.economy.properties).toEqual({ flat: { ...state.economy.properties.flat, statusText: '主角重新持有' } });
    expect(next.economy.debts).toEqual(state.economy.debts);
    expect(next.economy.balances.CNY.cash).toBe(disposed.economy.balances.CNY.cash! - price);
    expect(next.timeline.slice(0, -1)).toEqual(disposed.timeline);
    expect(next.timeline.at(-1)?.title).toBe('回购 · 临江公寓');
    expect(commitCommands(next, nextDraft.turnId, disposed.revision, commands)).toEqual(next);
  });

  it('同回合转让后接受返还、遗失后找回，保留原资产且不虚构收支', async () => {
    const { state, draft } = fixture();
    const result = await parsePartialVariables(commandText([
      write('assets[studio].disposition', { action: 'transferred', reason: '送给许舟', to }),
      write('assets[studio].reacquisition', { action: 'returned', from: to, reason: '许舟退回', statusText: '再次持有' }),
      write('assets[car].disposition', { action: 'lost', reason: '找不到车' }),
      write('assets[car].reacquisition', { action: 'found', reason: '在旧车库找回', statusText: '停放在旧车库' }),
    ]), state, draft);
    expect(result.settlement).toBeUndefined();
    expect(result.commands.map(command => command.type)).toEqual(['DisposeAsset', 'ReacquireAsset', 'DisposeAsset', 'ReacquireAsset']);
    const restored = commitCommands(state, draft.turnId, state.revision, result.commands);
    expect(restored.economy).toEqual({ ...state.economy,
      vehicles: { car: { ...state.economy.vehicles.car, statusText: '停放在旧车库' } },
      otherAssets: { studio: { ...state.economy.otherAssets.studio, statusText: '再次持有' } },
    });
    expect(restored.protagonist.currentWear.currentVehicleAssetId).toBeUndefined();
    expect(restored.timeline.map(entry => entry.title)).toEqual([
      ...state.timeline.map(entry => entry.title), '转让 · 工作室份额', '返还 · 工作室份额', '遗失 · 银色轿车', '找回 · 银色轿车',
    ]);
  });

  it('同回合出售与回购各结算一次，重新生成的回购命令不会重复扣款', async () => {
    const { state, draft } = fixture();
    const income = { id: 'sale-receipt', source: '旧车已到账款', amount: 8000, account: 'cash', receivedAt: state.worldClock } as const;
    const result = await parsePartialVariables(commandText([
      write('assets[car].disposition', { action: 'sold', reason: '出售给未登记的买家', income }),
      write('assets[car].reacquisition', { action: 'purchased', from: null, reason: '撤回买卖并重新付款', statusText: '停放中', account: 'cash', price: 6000 }),
    ]), state, draft);
    expect(result.settlement).toBeUndefined();
    const settled = commitCommands(state, draft.turnId, state.revision, result.commands);
    expect(settled.economy.balances.CNY.cash).toBe(state.economy.balances.CNY.cash! + 2000);
    expect(settled.economy.vehicles).toEqual(state.economy.vehicles);
    expect(Object.keys(settled.economy.incomes)).toEqual([...Object.keys(state.economy.incomes), income.id]);
    const reacquire = result.commands.find(command => command.type === 'ReacquireAsset')!;
    expect(() => commitCommands(settled, 'duplicate-purchase', settled.revision, [{ ...reacquire, commandId: 'duplicate-purchase' }]))
      .toThrow(expect.objectContaining({ code: 'OWNERSHIP' }));
    expect(commitCommands(settled, draft.turnId, state.revision, result.commands)).toEqual(settled);
  });

  it('买家当时未登记，确认无偿返还后可恢复原资产和所有权', async () => {
    const { state, draft } = fixture();
    const next = await apply([
      write('assets[car].disposition', { action: 'sold', reason: '未登记买家身份' }),
      write('assets[car].reacquisition', { action: 'returned', from: null, reason: '原买家同意无偿返还', statusText: '停放中' }),
    ], { state, draft });
    expect(next.economy).toEqual(state.economy);
    expect(next.timeline.at(-1)?.title).toBe('返还 · 银色轿车');
  });

  it('拒绝用状态说明冒充已结算处置、找回已出售或毁损资产、伪造原持有人及资金不足的回购', () => {
    const { state, draft } = fixture();
    state.economy.vehicles.car.statusText = '已遗失。找不到车';
    delete state.economy.vehicles.car.ownerRef;
    delete state.protagonist.currentWear.currentVehicleAssetId;
    const found = { type: 'ReacquireAsset', commandId: 'find-car', assetId: 'car', evidence: narrative,
      reacquisition: { action: 'found', reason: '找到并取回', statusText: '在旧车库' } } as const;
    expect(() => commitCommands(state, draft.turnId, state.revision, [found])).toThrow(expect.objectContaining({ code: 'ASSET_DISPOSITION' }));
    expect(() => commitCommands(state, draft.turnId, state.revision, [{ ...found, assetId: 'missing' }]))
      .toThrow(expect.objectContaining({ code: 'NOT_FOUND' }));
    const disposed = commitCommands(state, draft.turnId, state.revision, [
      { type: 'DisposeAsset', commandId: 'sold-flat', assetId: 'flat', evidence: narrative, disposition: { action: 'sold', to, reason: '已交割' } },
      { type: 'DisposeAsset', commandId: 'destroyed-studio', assetId: 'studio', evidence: narrative, disposition: { action: 'destroyed', reason: '已拆除' } },
    ]);
    const before = structuredClone(disposed);
    for (const assetId of ['flat', 'studio']) expect(() => commitCommands(disposed, 'next-turn', disposed.revision, [{ ...found, assetId }]))
      .toThrow(expect.objectContaining({ code: 'ASSET_DISPOSITION' }));
    const buy = { ...found, assetId: 'flat', reacquisition: { action: 'purchased', from: null, reason: '回购',
      statusText: '自住', account: 'cash', price: disposed.economy.balances.CNY.cash! + 1 } } as const;
    expect(() => commitCommands(disposed, 'next-turn', disposed.revision, [buy])).toThrow(expect.objectContaining({ code: 'OWNERSHIP' }));
    expect(() => commitCommands(disposed, 'next-turn', disposed.revision, [{ ...found, assetId: 'flat',
      reacquisition: { ...found.reacquisition, action: 'returned', from: null } }])).toThrow(expect.objectContaining({ code: 'OWNERSHIP' }));
    expect(() => commitCommands(disposed, 'next-turn', disposed.revision, [{ ...buy, reacquisition: { ...buy.reacquisition, from: to } }]))
      .toThrow(expect.objectContaining({ code: 'INSUFFICIENT_FUNDS' }));
    expect(DomainCommandSchema.safeParse({ ...found, reacquisition: { ...found.reacquisition, account: 'cash', price: 100 } }).success).toBe(false);
    expect(disposed).toEqual(before);
  });
});

describe('预期收入与其他经济字段', () => {
  it('明确更换房贷房产时同步双向链接，同时保留普通抵押物', async () => {
    const { state, draft } = fixture();
    const house = { ...state.economy.properties.flat };
    delete house.mortgageDebtId;
    state.economy.properties.replacement = { ...house, id: 'replacement', name: '新抵押房产' };
    state.economy.properties.ordinary = { ...house, id: 'ordinary', name: '普通抵押房产' };
    const next = await apply([write('debts[mortgage].terms', {
      collateralAssetIds: ['replacement', 'ordinary'], mortgagePropertyIds: ['replacement'],
    })], { state, draft });
    expect(next.economy.debts.mortgage.collateralAssetIds).toEqual(['replacement', 'ordinary']);
    expect(next.economy.properties.flat.mortgageDebtId).toBeUndefined();
    expect(next.economy.properties.replacement.mortgageDebtId).toBe('mortgage');
    expect(next.economy.properties.ordinary.mortgageDebtId).toBeUndefined();
    expect(next.economy.balances.CNY.cash).toBe(state.economy.balances.CNY.cash);
    expect(next.economy.balances.CNY.onlineBalance).toBe(state.economy.balances.CNY.onlineBalance);
  });

  it('同批购买的新房产已明确解除房贷时，结算补链不会重新添加', async () => {
    const { state, draft } = fixture();
    const { id, currencyId, ...property } = state.economy.properties.flat; void currencyId;
    const result = await parsePartialVariables(commandText([
      write('properties[replacement].purchase', { account: 'cash', price: 1000, property: { ...property, name: '新购房产' } }),
      write('debts[mortgage].terms', { collateralAssetIds: [id, 'replacement'], mortgagePropertyIds: [id] }),
    ]), state, draft);
    expect(result.settlement).toBeUndefined();
    const next = commitCommands(state, draft.turnId, state.revision, result.commands);
    expect(next.economy.debts.mortgage.collateralAssetIds).toEqual(['flat', 'replacement']);
    expect(next.economy.properties.flat.mortgageDebtId).toBe('mortgage');
    expect(next.economy.properties.replacement.mortgageDebtId).toBeUndefined();
    expect(next.economy.balances.CNY.cash).toBe(state.economy.balances.CNY.cash! - 1000);
  });

  it('普通抵押不抢占其他房贷，只有抵押清单里的房产可成为本次房贷关联', () => {
    const { state, draft } = fixture();
    state.economy.debts.consumer = { ...state.economy.debts.mortgage, id: 'consumer', collateralAssetIds: [] };
    const terms = { type: 'UpdateDebtTerms', commandId: 'linked-property', debtId: 'consumer', evidence: narrative } as const;
    const next = commitCommands(state, draft.turnId, state.revision, [{ ...terms, terms: { collateralAssetIds: ['flat', 'car'] } }]);
    expect(next.economy.properties.flat.mortgageDebtId).toBe('mortgage');
    expect(next.economy.debts.consumer.collateralAssetIds).toEqual(['flat', 'car']);
    const assign = (mortgagePropertyIds: string[]) => commitCommands(next, 'change-loan', next.revision, [{ ...terms, terms: { mortgagePropertyIds } }]);
    expect(() => assign(['flat'])).toThrow(expect.objectContaining({ code: 'MORTGAGE_CONFLICT' }));
    for (const id of ['car', 'missing']) expect(() => assign([id])).toThrow(expect.objectContaining({ code: 'MORTGAGE_REFERENCE' }));
    const reassigned = commitCommands(next, 'change-loan', next.revision, [
      { ...terms, commandId: 'release-old-mortgage', debtId: 'mortgage', terms: { mortgagePropertyIds: [] } },
      { ...terms, terms: { mortgagePropertyIds: ['flat'] } },
    ]);
    expect(reassigned.economy.properties.flat.mortgageDebtId).toBe('consumer');
    expect(reassigned.economy.debts.consumer.collateralAssetIds).toEqual(['flat', 'car']);
    expect(reassigned.economy.debts.mortgage.collateralAssetIds).toEqual(['flat']);
    expect(reassigned.economy.balances.CNY.cash).toBe(state.economy.balances.CNY.cash);
  });

  it.each(['repaid', 'cancelled'] as const)('原房贷为 %s 时可明确建立新房贷，完整保留旧债资料', async status => {
    const { state, draft } = fixture();
    const prior = state.economy.debts.mortgage;
    state.economy.debts.refinanced = { ...prior, id: 'refinanced', collateralAssetIds: [] };
    prior.status = status;
    if (status === 'repaid') prior.outstanding = 0;
    const next = await apply([write('debts[refinanced].terms', { collateralAssetIds: ['flat'], mortgagePropertyIds: ['flat'] })], { state, draft });
    expect(next.economy.properties.flat.mortgageDebtId).toBe('refinanced');
    expect(next.economy.debts.refinanced.collateralAssetIds).toEqual(['flat']);
    expect(next.economy.debts.mortgage).toEqual(prior);
    expect(next.economy.balances.CNY.cash).toBe(state.economy.balances.CNY.cash);
    expect(next.economy.balances.CNY.onlineBalance).toBe(state.economy.balances.CNY.onlineBalance);
  });

  it('新增、修改、终止预期收入，已有到账和后续独立到账保持原语义', async () => {
    const params = fixture(), {state} = params;
    const receipt = { source: '本月工资已到账', amount: 200000, status: 'received', account: 'cash', receivedAt: state.worldClock };
    const next = await apply([
      write('incomes[wage].expected', schedule),
      write('incomes[wage].expected', { ...schedule, amount: 600000, scheduleText: '改为每月二十日' }),
      write('incomes[paid].expected', { ...schedule, source: '其他佣金' }),
      write('incomes[wage].expected', null),
      write('incomes[salary-receipt]', receipt),
    ], params);
    expect(next.economy.incomes.wage).toEqual({ id: 'wage', currencyId: 'CNY', ...schedule, amount: 600000, scheduleText: '改为每月二十日', status: 'cancelled' });
    expect(next.economy.incomes.paid).toEqual({ id: 'paid', currencyId: 'CNY', ...schedule, source: '其他佣金', status: 'expected' });
    expect(next.economy.incomes['salary-receipt']).toEqual({ id: 'salary-receipt', ...receipt, currencyId: 'CNY' });
    expect(next.economy.balances.CNY.cash).toBe(state.economy.balances.CNY.cash! + receipt.amount);
    expect(next.economy.balances.CNY.onlineBalance).toBe(state.economy.balances.CNY.onlineBalance);
  });

  it('已过期但仍有效的安排可调整其他字段，原定日期和实际余额均保留', async () => {
    const { state, draft } = fixture();
    const expectedAt = '2026-10-01T09:00:00+08:00';
    state.economy.incomes.wage = { currencyId: 'CNY', id: 'wage', status: 'expected', ...schedule, expectedAt };
    const updated = await apply([write('incomes[wage].expected', { ...schedule, expectedAt, amount: 520000 })], { state, draft });
    expect(updated.economy.incomes.wage).toEqual({ ...state.economy.incomes.wage, amount: 520000 });
    expect(updated.economy.balances.CNY.cash).toBe(state.economy.balances.CNY.cash);
    expect(updated.economy.balances.CNY.onlineBalance).toBe(state.economy.balances.CNY.onlineBalance);
    expect(() => commitCommands(state, draft.turnId, state.revision, [{
      type: 'SetExpectedIncome', commandId: 'new-past-due', evidence: narrative, incomeId: 'new-wage',
      schedule: { ...schedule, expectedAt },
    }])).toThrow(expect.objectContaining({ code: 'INCOME_TIME' }));
  });

  it('预期收入不能复用真实到账或不存在的 ID，也不能混入真实入账字段', async () => {
    const params = fixture(), {state, draft} = params;
    const receipt = { source: '旧收入', amount: 200, status: 'received', account: 'cash', receivedAt: state.worldClock };
    const prior = await apply([write('incomes[receipt]', receipt)], params);
    const writeExpected = (incomeId: string, value: typeof schedule | null): DomainCommand => ({
      type: 'SetExpectedIncome', commandId: 'schedule', evidence: narrative, incomeId, schedule: value,
    });
    expect(() => commitCommands(prior, 'edit', prior.revision, [writeExpected('receipt', schedule)])).toThrow(
      expect.objectContaining({code: 'INCOME_STATUS'}));
    expect(() => commitCommands(state, draft.turnId, state.revision, [writeExpected('missing', null)])).toThrow(
      expect.objectContaining({code: 'NOT_FOUND'}));
    expect(DomainCommandSchema.safeParse({ ...writeExpected('unused', schedule), schedule: { ...schedule, receivedAt: state.worldClock } }).success).toBe(false);
  });

  it('现有资产资料可按类型更新、清除可选项，债务条款的显式变更不会自动付账', async () => {
    const params = fixture(), {state} = params;
    const next = await apply([
      write('assets[car].details', { kind: 'vehicle', changes: { name: '通勤车', locationId: null, plate: null } }),
      write('assets[flat].details', { kind: 'property', changes: { ownershipText: '更正的权属说明' } }),
      write('assets[studio].details', { kind: 'other', changes: { category: '工作室', details: '调整的经营资料' } }),
      write('debts[mortgage].terms', { creditor: '原贷款接管机构', dueAt: null, repaymentTerms: '已暂停还款', autoPaymentAuthorized: false,
        collateralAssetIds: ['studio'], status: 'disputed' }),
      write('debts[mortgage].terms', { status: 'active' }),
      write('debts[mortgage].terms', { status: 'cancelled' }),
    ], params);
    expect(next.economy.vehicles.car).toMatchObject({ name: '通勤车' });
    expect(next.economy.vehicles.car).not.toHaveProperty('locationId');
    expect(next.economy.vehicles.car).not.toHaveProperty('plate');
    expect(next.economy.properties.flat).toMatchObject({ ownershipText: '更正的权属说明' });
    expect(next.economy.properties.flat).not.toHaveProperty('mortgageDebtId');
    expect(next.economy.otherAssets.studio).toMatchObject({ category: '工作室', details: '调整的经营资料' });
    expect(next.economy.debts.mortgage).toMatchObject({ creditor: '原贷款接管机构', status: 'cancelled',
      principal: state.economy.debts.mortgage.principal, outstanding: state.economy.debts.mortgage.outstanding, collateralAssetIds: ['studio'] });
    expect(next.economy.debts.mortgage).not.toHaveProperty('dueAt');
    expect(next.economy.balances.CNY.cash).toBe(state.economy.balances.CNY.cash);
    expect(next.economy.balances.CNY.onlineBalance).toBe(state.economy.balances.CNY.onlineBalance);
  });

  it('资料与债务入口拒绝类型越权、悬空引用或篡改金额', async () => {
    const params = fixture(), {state, draft} = params;
    await expect(apply([write('assets[car].details', { kind: 'property', changes: { ownershipText: '无效' } })], params)).rejects.toBeDefined();
    await expect(apply([write('assets[car].details', { kind: 'vehicle', changes: { locationId: 'missing' } })], params)).rejects.toBeDefined();
    expect(() => commitCommands(state, draft.turnId, state.revision, [{ type: 'UpdateDebtTerms', commandId: 'terms',
      evidence: narrative, debtId: 'mortgage', terms: { collateralAssetIds: ['missing'] } }])).toThrow();
    expect(DomainCommandSchema.safeParse({ type: 'UpdateDebtTerms', commandId: 'terms', evidence: narrative,
      debtId: 'mortgage', terms: { outstanding: 0, status: 'repaid' } }).success).toBe(false);
    const types = ['DisposeAsset', 'ReacquireAsset', 'UpdateAssetDetails', 'SetExpectedIncome', 'UpdateDebtTerms'];
    for (const type of types) {
      expect(commandsForPhase('scene', 'regular')).toContain(type);
      for (const phase of ['entities', 'offscreen'] as const) expect(commandsForPhase(phase, 'regular')).not.toContain(type);
    }
  });
});

it('旧档在正式回合处置资产并更新预期收入，读取与撤回完整还原数据', async () => {
  const {state} = fixture();
  const old = migrateSave(legacyMoneyFixture({ ...state, schemaVersion: 12 }));
  const repo = await SaveRepository.open('asset-lifecycle-undo', new IDBFactory());
  try {
    const entry = { state: old, draft: createTurnDraft(old.saveId, old.revision, 'undo-finances', 'regular', '') };
    await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
    const live = await repo.loadGame(old.saveId);
    await repo.bindTurnAction(live.draft!, action, true, true, true, live.instance);
    const staged = rerollStory((await repo.loadDraft(old.saveId))!, story);
    const variables = await parseTextVariables(commandText([
      write('assets[car].disposition', { action: 'destroyed', reason: '车辆报废' }),
      write('incomes[wage].expected', schedule),
    ]), old, staged);
    const ready = await completeDraft(repo, { variables, narrative,
      world: { worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] } });
    const applied = await repo.commitTurn(submission(ready, ''), live.instance);
    expect(await repo.load(old.saveId)).toEqual(applied.state);
    expect(applied.state.economy.vehicles.car.ownerRef).toBeUndefined();
    expect(applied.state.economy.incomes.wage.status).toBe('expected');
    expect(applied.state.protagonist.currentWear.currentVehicleAssetId).toBeUndefined();
    const undone = await repo.undoTurn({ saveId: old.saveId, expectedRevision: applied.state.revision,
      expectedDraft: applied.draft, operationId: 'undo-financial-change' });
    expect(undone.state.economy).toEqual(old.economy);
    expect(undone.state.timeline).toEqual(old.timeline);
    expect(undone.state.protagonist.currentWear).toEqual(old.protagonist.currentWear);
  } finally { repo.close(); }
});

describe('可更正的资料及未定账目', () => {
  it('场景文本修改主角资料、两类 NPC 的基础背景、物品名称和车辆型号', async () => {
    const { state, draft } = fixture();
    const ordinary = state.npc.colleague;
    state.npc.partner = { ...state.npc.partner, kind: 'special',
      detailedBackground: '原有专属履历', activeGoals: [], habits: [], offscreenTaskIds: [], longTermMemories: [] };
    state.items.letter = { id: 'letter', name: '旧名称', category: 'document', quantity: 2,
      ownerRef: { kind: 'protagonist', id: state.protagonist.id }, conditionText: '完好' };
    const result = await parseTextVariables(commandText([
      'set protagonist = {"name":"林然","gender":"女"}',
      'set protagonist.background = "已确认的家庭经历"',
      'set npc[colleague].background = "旧同学"',
      'set npc[partner].background = "在学校相识"',
      'set npc[partner].detailedBackground = "修订专属履历"',
      'set items[letter].name = "录取通知书"',
      write('assets[car].details', { kind: 'vehicle', changes: { model: '旅行版' } }),
    ]), state, draft);
    expect(result.commands.map(command => command.type)).toEqual([
      'UpdateProtagonist', 'UpdateProtagonist', 'UpdateNpcProfile', 'UpdateNpcProfile',
      'UpdateNpc', 'UpdateItem', 'UpdateAssetDetails',
    ]);
    const next = commitCommands(state, draft.turnId, state.revision, result.commands);
    expect(next.protagonist).toEqual({ ...state.protagonist, name: '林然', gender: '女', background: '已确认的家庭经历' });
    expect(next.npc.colleague).toEqual({ ...ordinary, background: '旧同学' });
    expect(next.npc.partner).toEqual({ ...state.npc.partner, background: '在学校相识', detailedBackground: '修订专属履历' });
    expect(next.items.letter).toEqual({ ...state.items.letter, name: '录取通知书' });
    expect(next.economy.vehicles.car).toEqual({ ...state.economy.vehicles.car, model: '旅行版' });
    const protectedField = await parsePartialVariables(commandText(['set protagonist.talentId = "other"']), state, draft);
    expect(protectedField.commands).toEqual([]);
    expect(protectedField.settlement?.skipped).toHaveLength(1);
  });

  it('旧档普通回合可以补两个余额，已确定为零也不能重新设定', async () => {
    const { state, draft } = fixture();
    state.economy.balances.CNY.cash = state.economy.balances.CNY.onlineBalance = null;
    const legacy = migrateSave(legacyMoneyFixture({ ...state, schemaVersion: 13 }));
    const result = await parseTextVariables(commandText([
      write('cash', 0), write('onlineBalance', 23100),
    ]), legacy, draft);
    expect(result.commands.map(command => command.type)).toEqual(['EstablishBalance', 'EstablishBalance']);
    const next = commitCommands(legacy, draft.turnId, legacy.revision, result.commands);
    expect(next.economy).toEqual({ ...legacy.economy, balances: { CNY: { cash: 0, onlineBalance: 23100 } } });
    expect(diffTurn(legacy, next).flatMap(group => group.rows).filter(row => row.value === '确定余额').map(row => row.subject))
      .toEqual(['现金', '线上资金']);
    for (const command of result.commands) expect(() => commitCommands(next, 'another-turn', next.revision, [command]))
      .toThrow(expect.objectContaining({ code: 'BALANCE_EXISTS' }));
    expect(DomainCommandSchema.safeParse({ ...result.commands[0], amount: -1 }).success).toBe(false);
  });

  it('补债务金额只填 null，利息和罚息可使未偿金额超过本金，追加借款仅按实际到账入账', async () => {
    const params = fixture(), { state, draft } = params;
    state.economy.debts.mortgage.principal = state.economy.debts.mortgage.outstanding = null;
    const next = await apply([
      write('debts[mortgage].terms', { principal: 10000, outstanding: 9900 }),
      'push economy.debts[mortgage].increases = {"kind":"interest","amount":500,"reason":"本期利息"}',
      'push economy.debts[mortgage].increases = {"kind":"penalty","amount":100,"reason":"逾期罚息"}',
      'push economy.debts[mortgage].increases = {"kind":"additional","amount":200,"reason":"尚未到账的追加"}',
      'push economy.debts[mortgage].increases = {"kind":"additional","amount":1000,"reason":"新增借款已到账","account":"cash"}',
    ], params);
    expect(next.economy.debts.mortgage).toMatchObject({ principal: 11200, outstanding: 11700 });
    expect(next.economy.balances.CNY.cash).toBe(state.economy.balances.CNY.cash! + 1000);
    expect(next.economy.balances.CNY.onlineBalance).toBe(state.economy.balances.CNY.onlineBalance);
    expect(next.economy.incomes).toEqual(state.economy.incomes);
    expect(migrateSave(JSON.parse(JSON.stringify(next)))).toEqual(next);
    expect(playerView(next).debtIncreases.map(row => [row.kind, row.amount])).toEqual([
      ['interest', 500], ['penalty', 100], ['additional', 200], ['additional', 1000],
    ]);
    expect(diffTurn(state, next).flatMap(group => group.rows).map(row => row.field))
      .toEqual(expect.arrayContaining(['利息', '罚息', '追加借款']));
    const base = { commandId: 'overwriting', type: 'UpdateDebtTerms', debtId: 'mortgage', evidence: narrative } as const;
    for (const terms of [{ principal: 1 }, { outstanding: 0 }])
      expect(() => commitCommands(next, 'another-turn', next.revision, [{ ...base, terms }]))
        .toThrow(expect.objectContaining({ code: 'DEBT_AMOUNT' }));
    expect(DomainCommandSchema.safeParse({ type: 'IncreaseDebt', debtId: 'mortgage', amount: 1,
      kind: 'interest', reason: '利息', account: 'cash', commandId: 'fake-credit', evidence: narrative }).success).toBe(false);
    expect(next.appliedCommands.filter(entry => entry.turnId === draft.turnId)).toHaveLength(5);
  });
});
