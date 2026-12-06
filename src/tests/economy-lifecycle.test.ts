import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { commitCommands, DomainCommandSchema, type DomainCommand } from '../domain/commands';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { commandsForPhase } from '../domain/stageCommands';
import { parseTextVariables } from '../services/validation/aiOutputs';
import { SaveRepository } from '../services/storage/saveRepository';
import { migrateSave } from '../services/storage/migrations';
import { ownedAssets } from '../ui/panels/economyView';
import { phoneGame } from './fixtures/phone';
import { completeDraft, submission } from './fixtures/turn';

const action = '办理本轮财务和资产手续';
const narrative = '资产手续办理完成，各方确认了这次变更。';
const story = { turnKind: 'regular' as const, narrative, summary: '完成本轮手续', variableGuide: [] };
const write = (path: string, value: unknown) => `set economy.${path} = ${JSON.stringify(value)}`;
function commandText(rows: readonly string[]) {
  return ['<thinking></thinking><说明></说明><命令>', ...rows, '</命令>'].join('\n');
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
    expect(next.economy.cash).toBe(state.economy.cash! + receipt.amount);
    expect(next.economy.onlineBalance).toBe(state.economy.onlineBalance);
    expect(next.economy.incomes[receipt.id]).toEqual({ ...receipt, status: 'received', sourceTurnId: draft.turnId });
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
    expect(next.economy.cash).toBe(state.economy.cash);
    expect(next.economy.onlineBalance).toBe(state.economy.onlineBalance);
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
});

describe('预期收入与其他经济字段', () => {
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
    expect(next.economy.incomes.wage).toEqual({ id: 'wage', ...schedule, amount: 600000, scheduleText: '改为每月二十日', status: 'cancelled' });
    expect(next.economy.incomes.paid).toEqual({ id: 'paid', ...schedule, source: '其他佣金', status: 'expected' });
    expect(next.economy.incomes['salary-receipt']).toEqual({ id: 'salary-receipt', ...receipt });
    expect(next.economy.cash).toBe(state.economy.cash! + receipt.amount);
    expect(next.economy.onlineBalance).toBe(state.economy.onlineBalance);
  });

  it('已过期但仍有效的安排可调整其他字段，原定日期和实际余额均保留', async () => {
    const { state, draft } = fixture();
    const expectedAt = '2026-10-01T09:00:00+08:00';
    state.economy.incomes.wage = { id: 'wage', status: 'expected', ...schedule, expectedAt };
    const updated = await apply([write('incomes[wage].expected', { ...schedule, expectedAt, amount: 520000 })], { state, draft });
    expect(updated.economy.incomes.wage).toEqual({ ...state.economy.incomes.wage, amount: 520000 });
    expect(updated.economy.cash).toBe(state.economy.cash);
    expect(updated.economy.onlineBalance).toBe(state.economy.onlineBalance);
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
    expect(next.economy.cash).toBe(state.economy.cash);
    expect(next.economy.onlineBalance).toBe(state.economy.onlineBalance);
  });

  it('资料与债务入口拒绝类型越权、悬空引用或篡改金额', async () => {
    const params = fixture(), {state, draft} = params;
    await expect(apply([write('assets[car].details', { kind: 'property', changes: { ownershipText: '无效' } })], params)).rejects.toBeDefined();
    await expect(apply([write('assets[car].details', { kind: 'vehicle', changes: { locationId: 'missing' } })], params)).rejects.toBeDefined();
    expect(() => commitCommands(state, draft.turnId, state.revision, [{ type: 'UpdateDebtTerms', commandId: 'terms',
      evidence: narrative, debtId: 'mortgage', terms: { collateralAssetIds: ['missing'] } }])).toThrow();
    expect(DomainCommandSchema.safeParse({ type: 'UpdateDebtTerms', commandId: 'terms', evidence: narrative,
      debtId: 'mortgage', terms: { outstanding: 0, status: 'repaid' } }).success).toBe(false);
    const types = ['DisposeAsset', 'UpdateAssetDetails', 'SetExpectedIncome', 'UpdateDebtTerms'];
    for (const type of types) {
      expect(commandsForPhase('scene', 'regular')).toContain(type);
      for (const phase of ['entities', 'offscreen'] as const) expect(commandsForPhase(phase, 'regular')).not.toContain(type);
    }
  });
});

it('旧档在正式回合处置资产并更新预期收入，读取与撤回完整还原数据', async () => {
  const {state} = fixture();
  const old = migrateSave({ ...state, schemaVersion: 12 });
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
