import { IDBDatabase as FakeDatabase, IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTurnDraft, rerollStory, type TurnDraft } from '../domain/drafts';
import { freezeChat } from '../domain/phoneChat';
import { request, transaction } from '../services/storage/idb';
import { SaveRepository } from '../services/storage/saveRepository';
import { reserveStageSession } from '../workflows/stageGuard';
import { game, story } from './fixtures/game';
import { completeDraft, submission } from './fixtures/turn';
import { worldState } from './fixtures/world';

const name = 'save-draft-contracts', id = 'save-a';
let repo: SaveRepository, other: SaveRepository, db: IDBDatabase;
beforeEach(async () => {
  const factory = new IDBFactory();
  repo = await SaveRepository.open(name, factory);
  other = await SaveRepository.open(name, factory);
  db = await request(factory.open(name));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  db.close();
  other.close();
  repo.close();
});

async function winner(attempts: Promise<TurnDraft>[], message: string) {
  const results = await Promise.allSettled(attempts);
  const successes = results.filter(row => row.status === 'fulfilled');
  expect(successes).toHaveLength(1);
  expect(results.find(row => row.status === 'rejected')?.reason).toMatchObject({ code: 'DRAFT_CONFLICT', message });
  const saved = successes[0].value;
  expect(await other.loadDraft(id)).toStrictEqual(saved);
  return saved;
}

it('两个连接竞争创建开局及更新同一版草稿，每轮只有赢家落盘', async () => {
  const state = await repo.create(game());
  const initial = createTurnDraft(id, 0, 'opening-a', 'opening', '');
  const invalid = '初始草稿已存在或版本不为零';
  await expect(repo.saveDraft({ ...initial, draftRevision: 1 }, null)).rejects.toMatchObject({
    code: 'DRAFT_CONFLICT', message: invalid,
  });
  expect(await other.loadDraft(id)).toBeUndefined();
  const base = await winner([
    repo.saveDraft(initial, null), other.saveDraft({ ...initial, turnId: 'opening-b' }, null),
  ], invalid);
  await expect(repo.saveDraft(base, null)).rejects.toMatchObject({ code: 'DRAFT_CONFLICT', message: invalid });
  const next = (narrative: string) => rerollStory(base, { ...story, turnKind: 'opening', narrative });
  const saved = await winner([
    repo.saveDraft(next('甲'), 0, undefined, base), other.saveDraft(next('乙'), 0, undefined, base),
  ], '草稿已被其他操作更新');
  expect(saved.draftRevision).toBe(1);
  expect(await repo.load(id)).toEqual(state);
});

it('损坏与错键草稿只读报错，保留两条原始记录', async () => {
  // 人工构造允许物理键与 saveId 不同的异常库，正式库的内联主键不允许写入这种数据。
  const factory = new IDBFactory(), open = factory.open(name, 1);
  const broken = { saveId: id, unknown: true };
  const wrong = createTurnDraft(id, 0, 'opening-a', 'opening', '');
  open.onupgradeneeded = () => {
    const store = open.result.createObjectStore('drafts');
    store.put(broken, id);
    store.put(wrong, 'save-b');
  };
  (await request(open)).close();
  const reader = await SaveRepository.open(name, factory);
  const raw = await request(factory.open(name));
  try {
    const tx = vi.spyOn(FakeDatabase.prototype, 'transaction');
    for (const key of [id, 'save-b']) {
      await expect(reader.loadDraft(key)).rejects.toMatchObject({
        code: 'CORRUPT_DRAFT', message: '草稿数据损坏，原始数据已保留',
      });
    }
    expect(tx.mock.calls).toEqual([[['drafts'], 'readonly'], [['drafts'], 'readonly']]);
    expect(await transaction(raw, ['drafts'], 'readonly', t => request(t.objectStore('drafts').getAll())))
      .toStrictEqual([broken, wrong]);
  } finally { reader.close(); raw.close(); }
});

it('草稿版本号相同但断点不同，提供旧指纹时拒绝保存和删除，省略 basedOn 时按原版本更新', async () => {
  await repo.create(game());
  const base = await repo.saveDraft(createTurnDraft(id, 0, 'turn-a', 'regular', '旧行动'), null);
  const changed = { ...base, storyPartial: { text: '未完成的正文', storyRevision: 0, continuations: 0 } };
  await transaction(db, ['drafts'], 'readwrite', tx => request(tx.objectStore('drafts').put(changed)));
  const next = rerollStory(base, story);
  await expect(repo.saveDraft(next, 0, undefined, base)).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  await expect(repo.deleteDraft(id, 0, base)).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  expect(await other.loadDraft(id)).toStrictEqual(changed);
  const saved = await repo.saveDraft(next, 0);
  expect(saved.story).toEqual(story);
  expect(await other.loadDraft(id)).toStrictEqual(saved);
});

it('绑定期间占有阶段会话，实例冲突、成功、停止后重绑及已有候选拒绝均释放锁和会话', async () => {
  await repo.create(worldState());
  const { state, draft } = await repo.commitTurn(submission(await completeDraft(repo), ''));
  const release = vi.fn();
  const lock = vi.fn(async (_name: string, _options: unknown, run: (scope: object) => Promise<unknown>) => {
    expect(() => reserveStageSession(id)).toThrow('此存档已有阶段请求');
    try { return await run({}); } finally { release(); }
  });
  vi.stubGlobal('navigator', { locks: { request: lock } });
  await expect(repo.bindTurnAction(draft, '行动', true, true, undefined, 'stale')).rejects.toMatchObject({
    code: 'DRAFT_CONFLICT',
  });
  const bound = await repo.bindTurnAction(draft, ' 行动 ', false, true);
  expect(bound).toMatchObject({ turnId: draft.turnId, userInput: '行动', draftRevision: draft.draftRevision + 1 });
  const rebound = await other.bindTurnAction(bound, '改写行动', true, true);
  expect(rebound).toMatchObject({ turnId: draft.turnId, userInput: '改写行动', draftRevision: bound.draftRevision + 1 });
  const selected = await repo.saveDraft(rerollStory(rebound, story), rebound.draftRevision, undefined, rebound);
  await expect(other.bindTurnAction(selected, '不能覆盖', true, true)).rejects.toMatchObject({
    code: 'DRAFT_CONFLICT', message: '只能为未生成的待输入回合绑定行动',
  });
  expect(lock).toHaveBeenCalledWith('heijin.turn:save-a', { ifAvailable: true }, expect.any(Function));
  expect(release).toHaveBeenCalledTimes(4);
  reserveStageSession(id).release();
  expect(await other.loadDraft(id)).toStrictEqual(selected);
  expect(await other.load(id)).toEqual(state);
});

it('无控制行时带 expected 的普通草稿重置，省略后物理删除，两次均不补控制行', async () => {
  await repo.create(game());
  const base = await repo.saveDraft(createTurnDraft(id, 0, 'turn-a', 'regular', '旧行动', false, true, true), null);
  await repo.deleteDraft(id, 0, base, null);
  const reset = (await other.loadDraft(id))!;
  expect(reset.turnId).not.toBe(base.turnId);
  expect(reset).toEqual({ ...createTurnDraft(id, 0, reset.turnId, 'regular', '', false, true, true), draftRevision: 1 });
  expect((await other.exportRaw(id)).records.saveControls).toEqual([]);
  await repo.deleteDraft(id, 1);
  expect(await other.loadDraft(id)).toBeUndefined();
  expect((await other.exportRaw(id)).records.saveControls).toEqual([]);
});

it('开局带 expected 仍物理删除，旧实例不能删除，有效删除轮换 epoch 且不影响另一档', async () => {
  await repo.create(game(), 'v3');
  await repo.create(game('save-b'));
  const draft = await repo.saveDraft(createTurnDraft(id, 0, 'opening', 'opening', ''), null);
  const unrelated = await other.saveDraft({ ...draft, saveId: 'save-b' }, null);
  const before = await repo.exportRaw(id);
  await expect(other.deleteDraft(id, 0, draft, 'stale')).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  expect(await repo.exportRaw(id)).toStrictEqual(before);
  await repo.deleteDraft(id, 0, draft, null);
  expect(await other.loadDraft(id)).toBeUndefined();
  const after = await other.exportRaw(id);
  const control = before.records.saveControls![0].value as { epoch: string };
  expect(after.records.saveControls![0].value).toEqual({ ...control, epoch: expect.any(String) });
  expect(after.records.saveControls).not.toEqual(before.records.saveControls);
  expect(after.records.saves).toStrictEqual(before.records.saves);
  expect(await repo.loadDraft('save-b')).toStrictEqual(unrelated);
});

it.each(['phone', 'moment'])('即使不传 expected，单独存在 %s 待处理项也须重置并保留', async kind => {
  const initial = worldState();
  initial.npc['npc-a'].phoneContact = { status: 'known' };
  await repo.create(initial);
  const { state, draft } = await repo.commitTurn(submission(await completeDraft(repo), ''));
  const pending = kind === 'phone'
    ? await repo.appendPhoneExchange(state, draft, null, {
      id: crypto.randomUUID(), text: '已出门', at: state.worldClock, baseTurnId: state.journal.at(-1)!.turnId,
      reply: { npcId: 'npc-a', status: 'unread' },
    }, new AbortController().signal)
    : (await repo.changeMoment(state, draft, null, { kind: 'publish', id: 'post-a', text: '出门散步' })).draft;
  const bound = await repo.bindTurnAction(pending, '散步', true, false, false);
  if (kind === 'phone') expect(bound.phoneFreeze).toEqual(freezeChat(pending.phonePending!));
  await repo.deleteDraft(id, bound.draftRevision);
  const reset = (await other.loadDraft(id))!;
  expect(reset.turnId).not.toBe(bound.turnId);
  expect(reset).toMatchObject({
    draftRevision: bound.draftRevision + 1, userInput: '', useEntityStage: false, useVariableStage: true, useWorldStage: false,
  });
  expect(reset.phonePending).toEqual(pending.phonePending);
  expect(reset.phoneFreeze).toBeUndefined();
  expect(reset.momentPending).toEqual(pending.momentPending);
  expect(await repo.load(id)).toEqual(state);
});

it('旧档城市补写成功后草稿冲突，回滚整个事务，随后正常保存同时提交两项', async () => {
  const old = game();
  old.title = '旧档 · 重庆';
  delete old.openingCityId;
  const base = createTurnDraft(id, 0, 'opening', 'opening', '');
  await transaction(db, ['saves', 'drafts'], 'readwrite', async tx => {
    await request(tx.objectStore('saves').put(old));
    await request(tx.objectStore('drafts').put(base));
  });
  const before = await other.exportRaw(id);
  const events: string[] = [];
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    const write = put.apply(this, args);
    if (this.name === 'saves') {
      write.addEventListener('success', () => events.push('put'));
      this.transaction.addEventListener('abort', () => events.push('abort'));
      this.transaction.addEventListener('complete', () => events.push('complete'));
    }
    return write;
  });
  await expect(repo.saveDraft(base, null)).rejects.toMatchObject({
    code: 'DRAFT_CONFLICT', message: '初始草稿已存在或版本不为零',
  });
  expect(events).toEqual(['put', 'abort']);
  expect(await other.exportRaw(id)).toStrictEqual(before);
  const next = rerollStory(base, { ...story, turnKind: 'opening' });
  const saved = await repo.saveDraft(next, 0, undefined, base);
  expect(events).toEqual(['put', 'abort', 'put', 'complete']);
  expect((await other.exportRaw(id)).records.saves[0].value).toMatchObject({ openingCityId: 'chongqing', revision: 0 });
  expect(await other.loadDraft(id)).toStrictEqual(saved);
});
