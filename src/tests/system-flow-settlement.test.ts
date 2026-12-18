import { explicitMoneyFixture } from './fixtures/moneyReply';
import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { createTurnDraft, rerollStory, TurnDraftSchema, type TurnDraft } from '../domain/drafts';
import type { GameState } from '../domain/state';
import { commandsForPhase } from '../domain/stageCommands';
import { systemFlowCommandTypes } from '../domain/systemFlow/protocol';
import { systemPoints } from '../domain/systemFlow/rules';
import { systemShopBasis } from '../domain/systemFlow/shop';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { settleTurn } from '../domain/turnCommit';
import { projectTurn } from '../domain/turnProjection';
import { SaveRepository } from '../services/storage/saveRepository';
import { parsePartialVariables, parseVariableBatch } from '../services/validation/partialOutputs';
import { game, gameTime } from './fixtures/game';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { worldResult } from './fixtures/world';

const bound = (template: 'faction' | 'checkin' = 'faction') => Object.assign(game(), { system: initializeSystem(createSystemConfig(template)) });
const at = (hour: number) => `2026-10-18T${String(hour).padStart(2, '0')}:00:00+08:00`;
const task = { id: 'job', kind: 'normal' as const, goal: '签收样货', condition: '已签收', deadline: at(14),
  reward: { points: 7, deliveries: [{ kind: 'money' as const, amount: 500 }, { kind: 'item' as const, name: '凭条', quantity: 1 }] } };
const story = (state: GameState, scene = true) => rerollStory(createTurnDraft(state.saveId, state.revision, 'system-turn',
  'opening', '去车站', scene, false, false), { turnKind: 'opening', narrative: '主角提着样货走进站台又来到码头。', summary: '送货。', variableGuide: [] });
const wrap = (...lines: string[]) => explicitMoneyFixture(`<说明>本回合的实际变化。</说明><命令>\n${lines.join('\n')}\n</命令>`);
const set = (path: string, value: unknown) => `set ${path} = ${JSON.stringify(value)}`;
function candidate(draft: TurnDraft, result: NonNullable<TurnDraft['variables']>['result']) {
  return TurnDraftSchema.parse({ ...draft, stageStatus: { ...draft.stageStatus, variables: 'ready' }, variables: {
    storyRevision: draft.storyRevision, candidateRevision: 1, requestRevision: draft.stageRequestRevisions.variables, validation: 'validated', result,
  } });
}
it('系统操作只在已绑定的现场注册；实际编译与执行逐条隔离越权、无效调整及重复制发', async () => {
  const state = bound(), draft = story(state);
  for (const phase of ['entities', 'scene', 'offscreen'] as const) {
    const catalog = commandsForPhase(phase, 'opening', false, true);
    expect(catalog.filter(type => systemFlowCommandTypes.some(cmd => cmd === type))).toEqual(phase === 'scene' ? systemFlowCommandTypes : []);
  }
  expect(commandsForPhase('scene', 'opening').some(type => systemFlowCommandTypes.some(cmd => cmd === type))).toBe(false);
  const response = wrap(set('system.proposeTask', { task }), set('system.proposeTask', { task }),
    set('system.adjustStat', { statId: 'points', delta: 900, reason: '测试' }),
    set('system.adjustStat', { statId: 'influence', delta: 2, reason: '取得进展' }));
  const result = await parsePartialVariables(response, state, draft);
  expect(result.commands.map(c => c.type)).toEqual(['ProposeSystemTask', 'AdjustSystemStat']);
  expect(result.settlement?.skipped.map(row => row.commandIndex)).toEqual([1, 2]);
  const projected = projectTurn(state, candidate(draft, result));
  expect(projected.system?.tasks).toHaveLength(1);
  expect(projected.system?.stats.find(s => s.id === 'influence')?.value).toBe(2);
  expect(state.system.tasks).toEqual([]);
  const unbound = game();
  expect((await parsePartialVariables(response, unbound, story(unbound))).commands).toEqual([]);
  expect((await parseVariableBatch(response, state, draft, [])).commands).toEqual([]);
});
it('已采纳的中途签到、离开后错过的窗口、跨越的截止时间在场外投影与正式结算中一致', async () => {
  const state = bound('checkin'), draft = story(state);
  state.locations.station = { id: 'station', name: '站台' };
  state.locations.dock = { id: 'dock', name: '码头' };
  for (const [id, start, end] of [['arrived', 10, 11], ['missed', 12, 13]] as const)
    state.system.tasks.push({ ...task, id, kind: 'checkin', locationId: 'station', startsAt: at(start), deadline: at(end), status: 'active', issuedAt: gameTime });
  const result = await parsePartialVariables(wrap(set('worldClock', at(9)), set('protagonist.locationId', 'station'),
    set('worldClock', at(11)), set('protagonist.locationId', 'dock'), set('worldClock', at(15))), state, draft);
  expect(result.commands).toHaveLength(5);
  const complete = candidate(draft, result), projected = projectTurn(state, complete);
  const settled = settleTurn(state, complete, state.updatedAt);
  expect(settled.system).toEqual(projected.system);
  expect(settled.protagonist.locationId).toBe('dock');
  expect(settled.system?.tasks.map(t => t.status)).toEqual(['completed', 'failed']);
  expect(Object.values(settled.economy.incomes).map(i => i.amount)).toEqual([500]);
  const [rewardId] = Object.keys(projected.items);
  expect(() => projectTurn(state, complete, [{ type: 'CreateLocation', commandId: 'world-location',
    location: { id: rewardId, name: '冲突地点' }, evidence: '已用于系统奖励的 ID' }])).toThrow(/ID|已存在/u);
  expect(state.economy.incomes).toEqual({});
});
it('关闭现场且无模型命令时，当前位置的签到、到期惩罚与局部发货失败照常结算', () => {
  const state = bound('checkin'), draft = story(state, false);
  state.system.taskRules.penaltyEnabled = true;
  state.system.taskRules.penaltyPoints = 2;
  const checkin = { ...task, kind: 'checkin' as const, status: 'active' as const, locationId: 'chongqing', startsAt: gameTime, issuedAt: gameTime };
  // The valid task and penalty still commit when another reward has an invalid asset reference.
  state.system.tasks.push({ ...checkin, id: 'bad', reward: { points: 10, deliveries: [{ kind: 'asset', name: '无址仓库', assetKind: 'property', locationId: 'missing' }] } },
    { ...checkin, id: 'good' }, { ...task, id: 'expired', status: 'active', issuedAt: gameTime, deadline: gameTime });
  const settled = settleTurn(state, draft, state.updatedAt);
  expect(settled.system?.tasks.map(t => t.status)).toEqual(['completed', 'completed', 'failed']);
  expect(systemPoints(settled.system!).value).toBe(45);
  expect(settled.system?.records.filter(record => record.kind === 'reward_undelivered')).toMatchObject([{ taskId: 'bad', deliveryIndex: 0 }]);
  expect(settled.journal.at(-1)?.settlement?.systemTaskIssues).toBeUndefined();
  expect(Object.values(settled.economy.incomes)).toHaveLength(1);
  expect(settled.economy.properties).toEqual({});
});
it('重做正文、刷新恢复、重复提交及撤回不会重复发积分或写正式账本', async () => {
  const factory = new IDBFactory();
  let repo = await SaveRepository.open('system-settlement', factory);
  try {
    await repo.create(bound());
    const openingTime = await elapsedVariables(repo, '接下任务', 60);
    const opening = await completeDraft(repo, { variables: { ...openingTime, commands: [
      ...openingTime.commands,
      { type: 'ProposeSystemTask', commandId: 'issue', evidence: '任务发布', task },
    ] }, world: worldResult([]) });
    const issued = await repo.commitTurn(submission(opening, '送货'));
    const deliveryTime = await elapsedVariables(repo, '送达', 60);
    const finish = { ...deliveryTime, commands: [
      ...deliveryTime.commands,
      { type: 'ResolveSystemTask' as const, commandId: 'finish', evidence: '收货人签名', taskId: 'job', outcome: 'completed' as const },
    ] };
    const oldDraft = await completeDraft(repo, { variables: finish, world: worldResult([]) });
    expect(projectTurn(issued.state, oldDraft).system?.tasks[0].status).toBe('completed');
    const selected = await completeDraft(repo, { narrative: '改写的正文中收货人也签了名。', variables: finish, world: worldResult([]) });
    expect(selected.storyRevision).toBeGreaterThan(oldDraft.storyRevision);
    await expect(repo.commitTurn(submission(oldDraft, ''))).rejects.toThrow();
    expect((await repo.load('save-a')).system).toEqual(issued.state.system);
    repo.close();
    repo = await SaveRepository.open('system-settlement', factory);
    const input = submission((await repo.loadDraft('save-a'))!, '');
    const result = await repo.commitTurn(input);
    expect((await repo.commitTurn(input)).replayed).toBe(true);
    const current = await repo.loadGame('save-a');
    expect(current.state).toEqual(result.state);
    expect(systemPoints(current.state.system!).value).toBe(37);
    expect(Object.values(current.state.economy.incomes)).toHaveLength(1);
    expect(Object.values(current.state.items)).toHaveLength(1);
    expect(current.state.economy.balances.CNY.onlineBalance).toBe(20500);
    const undone = await repo.undoTurn({ saveId: 'save-a', expectedRevision: current.state.revision, expectedDraft: current.draft, operationId: 'undo-system' });
    expect(undone.state.system).toEqual(issued.state.system);
    expect(undone.state.economy).toEqual(issued.state.economy);
    expect(undone.state.items).toEqual(issued.state.items);
    await expect(repo.commitTurn(input)).rejects.toThrow();
  } finally { repo.close(); }
});

it('商城在候选就绪后手动进货，只替代旧自动进货；原始正文、原候选与同批发任务保留', async () => {
  const repository = await SaveRepository.open('manual-over-pending', new IDBFactory());
  try {
    await repository.create(bound());
    const clock = await elapsedVariables(repository, '经过一分钟', 60);
    const product = { id: 'auto', name: '图册', description: '街区图册', price: 8, delivery: { kind: 'item' as const, name: '图册', quantity: 1 } };
    const original = await completeDraft(repository, { variables: { ...clock, commands: [...clock.commands,
      { type: 'RestockSystemShop', commandId: 'text-v1:s1:c1', evidence: '自动进货', products: [product] },
      { type: 'ProposeSystemTask', commandId: 'text-v1:s1:c2', evidence: '系统发布任务', task },
    ] }, world: worldResult([]) });
    const live = await repository.loadGame('save-a');
    const saved = await repository.updateSystemShop(systemShopBasis(live), { kind: 'restock', products: [{ ...product, id: 'manual' }] }, 'manual-stock');
    expect(saved.draft?.variables).toEqual(original.variables);
    await expect(repository.commitTurn(submission(original))).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
    const pending = (await repository.loadDraft('save-a'))!;
    const preview = projectTurn(saved.state, pending);
    expect(preview.system?.shop.products[0].id).toBe('manual');
    const input = submission(pending, '');
    const finished = await repository.commitTurn(input);
    expect(finished.state.system).toEqual(preview.system);
    expect(finished.state.system?.tasks[0].id).toBe(task.id);
    expect(finished.state.system?.records.filter(row => row.kind === 'restocked')).toHaveLength(1);
    expect(finished.state.journal.at(-1)?.story).toEqual(original.story);
    expect(finished.state.journal.at(-1)?.settlement?.variables).toMatchObject({ accepted: 1,
      skipped: [{ group: 'variables', reason: 'manual_restock', commandIndex: 0 }] });
    expect((await repository.commitTurn(input)).replayed).toBe(true);
  } finally { repository.close(); }
});
it('停留时一次跳过整个签到窗口；旧正文暂停只在现场开启时授权，并在同一暂停时钟覆盖手工移动', () => {
  const state = bound('checkin');
  state.turnNumber = state.revision = 1;
  state.journal.push({ turnId: 'earlier', revision: 1, relatedActorRefs: [], story: { turnKind: 'opening', narrative: '进入城中。', summary: '抵达。', variableGuide: [] } });
  state.locations.station = { id: 'station', name: '站台' };
  const oldPause = (enabled: boolean) => rerollStory(createTurnDraft(state.saveId, state.revision, 'old-pause', 'regular', '等到下午', enabled, false, false),
    { turnKind: 'regular', narrative: '主角等到了下午。', summary: '留在原地。', variableGuide: [
      { group: 'time', subjectHint: 'time:pause', observedFact: at(15), textEvidence: '等到下午' },
    ] });
  const routeTask = { ...task, kind: 'checkin' as const, status: 'active' as const, locationId: 'chongqing',
    startsAt: at(10), deadline: at(11), issuedAt: gameTime };
  state.system.tasks.push(routeTask, { ...routeTask, id: 'at-stop', locationId: 'station', startsAt: at(14), deadline: at(16) });
  const still = candidate(oldPause(true), { commands: [], unresolved: [], rejectedSuggestions: [] });
  expect(settleTurn(state, still, state.updatedAt).system?.tasks.map(t => t.status)).toEqual(['completed', 'active']);
  const moved = candidate(oldPause(true), { commands: [{ type: 'UpdateProtagonist', commandId: 'move', protagonistId: state.protagonist.id, expectedRevision: state.revision,
    changes: { locationId: 'station' }, evidence: '到站' }], unresolved: [], rejectedSuggestions: [] });
  expect(settleTurn(state, moved, state.updatedAt).system?.tasks.map(t => t.status)).toEqual(['completed', 'completed']);
  const off = settleTurn(state, oldPause(false), state.updatedAt);
  expect(off.system?.tasks.map(t => t.status)).toEqual(['active', 'active']);
  expect(off.worldClock).toBe(gameTime);
});
it.each(['money', 'item'] as const)('候选就绪后兑换 %s 不阻断同批普通任务判定，商城与回合发货分别仅记一次', async kind => {
  const repository = await SaveRepository.open('redeem-pending', new IDBFactory());
  try {
    const state = bound();
    state.system.tasks.push({ ...task, status: 'active', issuedAt: gameTime });
    state.system.shop.products = [{ id: 'manual', name: '兑换奖品', description: '测试商品', price: 4, delivery: kind === 'money'
      ? { kind, amount: 100 } : { kind, name: '明信片', quantity: 1 } }];
    await repository.create(state);
    const clock = await elapsedVariables(repository, '交付样品', 60);
    await completeDraft(repository, { variables: { ...clock, commands: [...clock.commands,
      { type: 'ResolveSystemTask', commandId: 'resolve', evidence: '完成签收', taskId: task.id, outcome: 'completed' },
    ] }, world: worldResult([]) });
    const live = await repository.loadGame('save-a');
    const predicted = projectTurn(live.state, live.draft!);
    const saved = await repository.updateSystemShop(systemShopBasis(live), { kind: 'redeem', productId: 'manual' }, 'redeem-while-ready');
    const input = submission(saved.draft!, '');
    const committed = await repository.commitTurn(input);
    expect((await repository.commitTurn(input)).replayed).toBe(true);
    const actual = committed.state;
    expect(actual.system?.records.map(record => record.kind)).toEqual(['redeemed', 'completed']);
    expect(systemPoints(actual.system!).value).toBe(33);
    expect(actual.economy.balances.CNY.onlineBalance).toBe(kind === 'money' ? 20600 : 20500);
    expect(Object.values(actual.items)).toHaveLength(kind === 'item' ? 2 : 1);
    for (const [id, item] of Object.entries(predicted.items)) expect(actual.items[id]).toEqual(item);
    for (const [id, income] of Object.entries(predicted.economy.incomes)) expect(actual.economy.incomes[id]).toEqual(income);
  } finally { repository.close(); }
});

it('已绑定存档从现场文本修改和取消任务，跨过截止时间仍按取消结算', async () => {
  const state = bound(), draft = story(state);
  state.system.tasks.push({ ...task, status: 'active', issuedAt: gameTime });
  const text = '<thinking>核对任务情况。</thinking>' + wrap(set('worldClock', at(16)),
    set('system.updateTask', { taskId: task.id, changes: { goal: '核对新签收单' } }),
    set('system.resolveTask', { taskId: task.id, outcome: 'cancelled' }));
  const result = await parsePartialVariables(text, state, draft);
  expect(result.settlement).toBeUndefined();
  expect(result.commands.map(command => command.type)).toEqual(['SetWorldClock', 'UpdateSystemTask', 'ResolveSystemTask']);
  const selected = candidate(draft, result);
  const projected = projectTurn(state, selected);
  expect(projected.system?.tasks).toEqual([{ ...task, status: 'cancelled', goal: '核对新签收单', issuedAt: gameTime }]);
  expect(projected.system?.records.map(record => record.kind)).toEqual(['cancelled']);
  expect(projected.system?.stats).toEqual(state.system.stats);
  expect(projected.economy).toEqual(state.economy);
  expect(projected.items).toEqual(state.items);
  expect(state.system.tasks[0].status).toBe('active');
});
