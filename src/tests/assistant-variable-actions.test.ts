import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { ActionContext } from '../assistant/actions';
import { variableActions } from '../assistant/actions/variables';
import { saveTools } from '../assistant/saveTools';
import { builtInCurrencies } from '../domain/economy/money';
import { editAtPath } from '../domain/playerVariables';
import { SaveRepository } from '../services/storage/saveRepository';
import { defaultSettings } from '../ui/settings/model';
import { reserveStageSession } from '../workflows/stageGuard';
import { partnerAlbum } from './fixtures/partnerAlbum';
import { installHistoricalDatabase, storageHistory } from './fixtures/storageHistory';
import { completeDraft, submission } from './fixtures/turn';
import { worldState } from './fixtures/world';

const cash = '/economy/balances/CNY/cash';
const increase = { path: cash, op: 'add', unit: 'major', value: '500.25' };
const rename = { path: '/npc/scene/name', op: 'set', value: '江衡' };
const id = 'save-a';

async function open(factory = new IDBFactory(), name = 'assistant-vars') {
  const repo = await SaveRepository.open(name, factory);
  onTestFinished(() => repo.close());
  return repo;
}

async function task(repository: SaveRepository, saveId = id) {
  const basis = await repository.loadGame(saveId);
  const scope = { saveId, createdAt: basis.state.createdAt, instance: basis.instance };
  const onVariablesSaved = vi.fn();
  const ctx: ActionContext = {
    scope, repository, game: async () => basis, settings: defaultSettings, question: '请修订存档',
    secrets: [], allowDiary: false, allowRequestContent: false, onVariablesSaved, saveSettings: vi.fn(),
  };
  const controller = new AbortController();
  const [tool] = variableActions(ctx);
  const run = async (...changes: unknown[]) => (await tool.run({ changes }, controller.signal)).evidence.operation!;
  return { run, ctx, basis, controller, onVariablesSaved };
}

it('正式工具先查 NPC，再在一次事务中修改姓名、双向称呼与不同精度货币，回执保留原始最小单位', async () => {
  const repo = await open(), state = worldState();
  for (const code of ['JPY', 'KWD']) {
    state.economy.currencies[code] = builtInCurrencies[code];
    state.economy.balances[code] = { cash: 12345, onlineBalance: 0 };
  }
  state.economy.currencies.TAEL = { id: 'TAEL', name: '银两', symbol: '两', precision: 7 };
  state.economy.balances.TAEL = { cash: null, onlineBalance: 0 };
  await repo.create(state);
  const { run, ctx, controller, onVariablesSaved } = await task(repo);
  const read = await saveTools(ctx)[0].run({ path: rename.path }, controller.signal);
  expect(read.data).toMatchObject({ value: '现场人物' });
  const result = await run(
    { ...rename, expected: '现场人物' },
    { path: '/npc/scene/addressing/playerToNpc', op: 'set', value: '江老师' },
    { path: '/npc/scene/addressing/npcToPlayer', op: 'set', value: '老板' },
    { ...increase, expected: 10000 },
    { path: '/economy/balances/JPY/cash', op: 'add', unit: 'major', value: 105 },
    { path: '/economy/balances/KWD/cash', op: 'add', unit: 'major', value: '-0.005' },
    { path: '/economy/balances/TAEL/cash', op: 'set', unit: 'major', value: '1.0010001', expected: null },
    { path: '/economy/balances/TAEL/cash', op: 'add', unit: 'minor', value: -1, expected: 10010001 },
  );
  expect(result).toMatchObject({ status: 'applied', detail: expect.stringContaining('100.00 元 → 600.25 元') });
  expect(result.changes).toContainEqual({ path: cash, before: 10000, after: 60025 });
  expect(result.changes).toContainEqual({ path: rename.path, before: '现场人物', after: '江衡' });
  const saved = await repo.load(id);
  expect(saved.npc.scene).toMatchObject({ name: '江衡', addressing: { playerToNpc: '江老师', npcToPlayer: '老板' } });
  expect(saved.economy.balances).toMatchObject({
    CNY: { cash: 60025, onlineBalance: 20000 }, JPY: { cash: 12450 }, KWD: { cash: 12340 }, TAEL: { cash: 10010000 },
  });
  expect(saved.npcManagementRevision).toBe(1);
  expect(saved.journal).toEqual(state.journal);
  expect(saved.turnNumber).toBe(state.turnNumber);
  expect(onVariablesSaved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ state: saved }));
  expect((await run(increase)).status).toBe('failed');
  expect(await repo.load(id)).toEqual(saved);
});

it('任一字段失败整批不落盘，无变化不启动写入，保留变量管理原有权限、金额精度与引用校验', async () => {
  const repo = await open();
  await repo.create(worldState());
  const { run, basis, onVariablesSaved, ctx } = await task(repo);
  expect(variableActions({ ...ctx, scope: null })).toEqual([]);
  const openEditor = vi.spyOn(repo, 'loadVariableSnapshot');
  for (const invalid of [
    { ...increase, value: '0.001' }, { ...increase, value: '-100.01' }, { ...increase, expected: 100 },
    { op: 'delete', path: '/protagonist/id' }, { op: 'push', path: '/contactNpcIds', value: 'unknown' },
    { op: 'set', path: '/npc/scene/name' }, { op: 'set', path: '/revision', value: 5 },
  ]) expect(await run(rename, invalid)).toMatchObject({ status: 'failed', changes: [] });
  expect((await run({ ...rename, value: '现场人物' })).status).toBe('unchanged');
  expect(openEditor).not.toHaveBeenCalled();
  expect(await repo.loadGame(id)).toEqual(basis);
  expect(onVariablesSaved).not.toHaveBeenCalled();
});

it('后宫、任务、联系人联动与资产增删通过变量管理统一结算，报告实际衍生差异', async () => {
  const repo = await open(), state = worldState();
  state.npc.scene.age = 55;
  await repo.create(state);
  const { run } = await task(repo);
  const now = state.worldClock;
  const result = await run(
    { op: 'set', path: '/npc/scene/gender', value: 'female' },
    { op: 'push', path: '/contactNpcIds', value: 'scene' },
    { op: 'set', path: '/harem', value: {
      members: { scene: { changes: [{ from: null, to: 100, at: now, reason: '玩家设定' }] } }, pairs: [], children: [],
    } },
    { op: 'set', path: '/events/market', value: {
      title: '周末市集', status: 'active', startAt: now, actorRefs: [], linkedTaskIds: [],
      prerequisites: [], blockers: [], visibility: 'known', impact: 'minor',
    } },
    { op: 'set', path: '/tasks/setup', value: {
      actorRef: { kind: 'npc', id: 'scene' }, goal: '布置市集', startAt: now,
      linkedEventId: 'market', status: 'active', prerequisites: [], blockers: [],
    } },
    { op: 'set', path: '/economy/otherAssets/plot', value: {
      currencyId: 'CNY', kind: 'other', name: '摊位', ownerRef: { kind: 'npc', id: 'scene' },
      estimatedValue: 3000, source: '玩家设定', statusText: '使用中', category: '经营', details: '',
    } },
    { op: 'add', path: '/economy/otherAssets/plot/estimatedValue', unit: 'major', value: '12.29' },
  );
  expect(result).toMatchObject({ status: 'applied' });
  expect(result.changes).toContainEqual(expect.objectContaining({
    path: '/events/market', after: expect.objectContaining({ linkedTaskIds: ['setup'] }),
  }));
  const saved = await repo.load(id);
  expect(saved.npc.scene.phoneContact).toEqual({ status: 'known' });
  expect(saved.harem?.members.scene.changes[0]).toMatchObject({ turnId: 'player-edit', to: 100 });
  expect(saved.economy.otherAssets.plot.estimatedValue).toBe(4229);
  const removed = await (await task(repo)).run({ op: 'delete', path: '/economy/otherAssets/plot' });
  expect(removed.status).toBe('applied');
  expect((await repo.load(id)).economy.otherAssets.plot).toBeUndefined();
});

it('纯爱修订使用伴侣公开视图，保留记录来源、隐藏字段和归档日记', async () => {
  const repo = await open(), state = partnerAlbum();
  await repo.importBackup({ state }, (await repo.compareBackup({ state })).confirmation);
  const { run } = await task(repo, state.saveId);
  expect((await run({ path: '/pureLove/diaries/0/body', op: 'set', value: '伪造' })).status).toBe('failed');
  const root = '/pureLove/segments/reunion/timeline';
  const result = await run({ op: 'set', path: root + '/0/text', value: '在图书馆相识。' },
    { op: 'push', path: root, value: { text: '一起补了一张地图。', occurredAt: null } });
  expect(result).toMatchObject({ status: 'applied' });
  expect(JSON.stringify(result)).not.toContain('今天把一条河接了回去');
  const love = (await repo.load(state.saveId)).pureLove!;
  expect(love.diaries).toEqual(state.pureLove!.diaries);
  expect(love.segments.reunion.timeline[0]).toMatchObject({ id: 'book', text: '在图书馆相识。' });
  expect(love.segments.reunion.timeline.at(-1)).toMatchObject({
    text: '一起补了一张地图。', turnId: state.journal.at(-1)!.turnId, reason: '玩家修正档案',
  });
});

it('真实旧 V16 纯爱存档通过原仓库迁移后可以按元修订，非货币档案保持不变', async () => {
  const fixture = storageHistory.find(db => db.label === 'saves-v1.4.5')!;
  const factory = new IDBFactory();
  await installHistoricalDatabase(fixture, factory);
  const repo = await open(factory, fixture.name);
  const saveId = String(fixture.stores.find(store => store.name === 'saves')!.rows[0].key);
  const { run, basis } = await task(repo, saveId);
  expect(await run(increase)).toMatchObject({ status: 'applied' });
  const saved = await repo.load(saveId);
  expect(saved.economy.balances.CNY.cash).toBe(basis.state.economy.balances.CNY.cash! + 50025);
  expect(saved.pureLove).toEqual(basis.state.pureLove);
});

it('其他标签页在工具取快照后抢先写入时，由原事务拒绝覆盖；同内容覆盖导入也拒绝旧实例', async () => {
  const factory = new IDBFactory();
  const repo = await open(factory), other = await open(factory);
  await repo.create(worldState());
  const { run } = await task(repo);
  const save = repo.savePlayerVariables.bind(repo);
  vi.spyOn(repo, 'savePlayerVariables').mockImplementationOnce(async (snapshot, work) => {
    await other.savePlayerVariables(snapshot, editAtPath(snapshot.state, cash, 10100));
    return save(snapshot, work);
  });
  expect(await run(increase)).toMatchObject({ status: 'failed', detail: expect.stringContaining('REVISION_CONFLICT') });
  const replacement = await task(repo);
  const entry = { state: replacement.basis.state };
  await other.importBackup(entry, (await other.compareBackup(entry)).confirmation, { overwrite: true });
  expect((await replacement.run(rename)).status).toBe('failed');
  expect((await repo.load(id)).economy.balances.CNY.cash).toBe(10100);
  expect((await repo.load(id)).npc.scene.name).toBe('现场人物');
});

it('生成中沿用阶段锁，主动修订后保留输入、作废原候选，并与正式回合撤回隔离', async () => {
  const repo = await open();
  await repo.create(worldState());
  await repo.commitTurn(submission(await completeDraft(repo), '去市场'));
  const ready = await completeDraft(repo);
  const { run } = await task(repo);
  const session = reserveStageSession(id);
  try { expect(await run(increase)).toMatchObject({ status: 'failed', detail: expect.stringContaining('STORY_BUSY') }); }
  finally { session.release(); }
  expect(await run(increase)).toMatchObject({ status: 'applied', detail: expect.stringContaining('清除原生成候选') });
  const current = await repo.loadGame(id);
  expect(current.draft?.userInput).toBe('去市场');
  expect(current.draft?.story).toBeUndefined();
  await expect(repo.commitTurn(submission(ready))).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  const stale = await task(repo);
  const committed = await repo.commitTurn(submission(await completeDraft(repo), ''));
  expect((await stale.run(rename)).status).toBe('failed');
  const afterTurn = await task(repo);
  await repo.undoTurn({ saveId: id, expectedRevision: committed.state.revision, expectedDraft: committed.draft, operationId: 'undo' });
  expect((await afterTurn.run(rename)).status).toBe('failed');
  expect((await repo.load(id)).economy.balances).toEqual(current.state.economy.balances);
});

it('快照返回后中止则不写入，已提交后才中止仍报告真实结果', async () => {
  const repo = await open();
  await repo.create(worldState());
  const first = await task(repo);
  const load = repo.loadVariableSnapshot.bind(repo);
  vi.spyOn(repo, 'loadVariableSnapshot').mockImplementationOnce(async saveId => {
    const snapshot = await load(saveId);
    first.controller.abort();
    return snapshot;
  });
  expect(await first.run(increase)).toMatchObject({ status: 'failed', detail: expect.stringContaining('操作已中止') });
  expect(await repo.loadGame(id)).toEqual(first.basis);
  const second = await task(repo);
  const save = repo.savePlayerVariables.bind(repo);
  vi.spyOn(repo, 'savePlayerVariables').mockImplementationOnce(async (snapshot, work) => {
    const result = await save(snapshot, work);
    second.controller.abort();
    return result;
  });
  expect((await second.run(increase)).status).toBe('applied');
  expect((await repo.load(id)).economy.balances.CNY.cash).toBe(60025);
  expect(second.onVariablesSaved).toHaveBeenCalledTimes(1);
});

it('写入存档后、原子事务提交前中止，正式存档、草稿与控制记录一起回滚', async () => {
  const repo = await open();
  await repo.create(worldState());
  await completeDraft(repo);
  const before = await repo.loadVariableSnapshot(id);
  const { run, controller, onVariablesSaved } = await task(repo);
  const put = IDBObjectStore.prototype.put;
  const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: InstanceType<typeof IDBObjectStore>, ...args: Parameters<typeof put>
  ) {
    const request = put.apply(this, args);
    if (this.name === 'saveControls') controller.abort();
    return request;
  });
  try {
    expect(await run(rename, increase)).toMatchObject({ status: 'failed', detail: expect.stringContaining('操作已中止') });
  } finally { spy.mockRestore(); }
  expect(onVariablesSaved).not.toHaveBeenCalled();
  expect(await repo.loadVariableSnapshot(id)).toEqual(before);
});

it('事务已成功而界面同步失败时回执明确区分，不能误导调用方重复加款', async () => {
  const repo = await open();
  await repo.create(worldState());
  const { run, onVariablesSaved } = await task(repo);
  onVariablesSaved.mockImplementationOnce(() => { throw new Error('模拟视图已销毁'); });
  expect(await run(increase)).toMatchObject({
    status: 'partial', detail: expect.stringContaining('已保存'),
    changes: [{ path: cash, before: 10000, after: 60025 }],
  });
  expect((await repo.load(id)).economy.balances.CNY.cash).toBe(60025);
});

it('纯爱子女记录按正式索引定位，内部记录不可改且不因公开记录新增被意外披露', async () => {
  const repo = await open(), state = partnerAlbum();
  const [hidden] = state.pureLove!.children.reverse();
  await repo.importBackup({ state }, (await repo.compareBackup({ state })).confirmation);
  const { run } = await task(repo, state.saveId);
  expect((await run({ path: '/pureLove/children/0/kinship', op: 'set', value: 'step' })).status).toBe('failed');
  const result = await run({ path: '/pureLove/children/1/kinship', op: 'set', value: 'step' },
    { path: '/pureLove/children', op: 'push', value: { segment: 'reunion', child: 'xu', kinship: 'other' } });
  expect(result).toMatchObject({ status: 'applied' });
  expect(result.changes).toContainEqual({ path: '/pureLove/children/1/kinship', before: 'adoptive', after: 'step' });
  expect(result.changes).toContainEqual(expect.objectContaining({
    path: '/pureLove/children/2', after: expect.objectContaining({ child: 'xu', segment: 'reunion', kinship: 'other' }),
  }));
  expect(JSON.stringify(result)).not.toContain(hidden.reason);
  const children = (await repo.load(state.saveId)).pureLove!.children;
  expect(children[0]).toEqual(hidden);
  expect(children[1].kinship).toBe('step');
  expect(children[2].childNpcId).toBe('xu');
});
