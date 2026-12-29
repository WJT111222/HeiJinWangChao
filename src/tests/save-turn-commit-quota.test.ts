import { IDBDatabase as FakeDatabase, IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { changeManualPartner } from '../domain/pureLove/apply';
import { emptyPureLove } from '../domain/pureLove/schema';
import { request } from '../services/storage/idb';
import { replacedMessage } from '../services/storage/saveLifecycle';
import { SaveRepository } from '../services/storage/saveRepository';
import { newSaveControl } from '../services/storage/turnUndo';
import { reserveStageSession } from '../workflows/stageGuard';
import { game, npc } from './fixtures/game';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { worldResult, worldState } from './fixtures/world';

const name = 'commit-quota', id = 'save-a';
let repo: SaveRepository, other: IDBDatabase, factory: IDBFactory;

beforeEach(async () => {
  factory = new IDBFactory();
  vi.stubGlobal('indexedDB', factory);
  repo = await SaveRepository.open(name, factory);
  other = await request(factory.open(name));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  other.close();
  repo.close();
});

async function regular(diary = true) {
  const state = game();
  state.relationshipMode = 'pureLove';
  state.pureLove = emptyPureLove();
  state.haremGenderPreference = 'any';
  state.contactNpcIds = ['a'];
  state.npc.a = { ...npc('a'), age: 27, gender: 'female', appearedInStory: true };
  const partner = { npcId: 'a', identityKey: 'identity-a' };
  changeManualPartner(state, partner);
  await repo.create(state);
  await repo.commitTurn(submission(await completeDraft(repo)));
  const diaryRequest = { ...partner, segmentId: state.pureLove.activeSegmentId!, reason: '记下换工作后的感受。' };
  return submission(await completeDraft(repo, {
    variables: await elapsedVariables(repo, '经过一分钟', 60),
    world: diary ? { ...worldResult(), diaryRequest } : worldResult(),
  }));
}

// 在最后一笔回执写入上制造异步 request.error，让本次已成功的状态、日记及草稿写入随事务回滚。
function failReceipts(errors: DOMException[], interleave?: (tx: IDBTransaction) => void) {
  const events: string[] = [], nextIds: string[] = [];
  vi.stubGlobal('navigator', { locks: { request: async (key: string, _options: LockOptions, work: (lock: object) => Promise<unknown>) => {
    events.push(key);
    try { return await work({}); }
    finally { events.push('release'); }
  } } });
  const start = FakeDatabase.prototype.transaction;
  vi.spyOn(FakeDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
    const tx = start.apply(this, args);
    if (this.name !== name || this === other || tx.mode !== 'readwrite') return tx;
    events.push('start');
    tx.addEventListener('complete', () => events.push('complete'));
    tx.addEventListener('abort', () => {
      events.push('abort');
      // 在下一次尝试前排入另一连接的写事务，依靠 IDB 的同仓写入顺序，不使用计时器。
      if (interleave && nextIds.length === errors.length) {
        const concurrent = other.transaction(Array.from(tx.objectStoreNames), 'readwrite');
        concurrent.oncomplete = () => events.push('other');
        interleave(concurrent);
        interleave = undefined;
      }
    });
    return tx;
  });
  const add = IDBObjectStore.prototype.add;
  vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, value, key) {
    if (this.name !== 'turnReceipts' || this.transaction.db === other) return add.call(this, value, key);
    const error = errors[nextIds.length];
    nextIds.push(value.nextTurnId);
    if (!error) return add.call(this, value, key);
    const tx = this.transaction as IDBTransaction & {
      _execRequestAsync(input: { source: IDBObjectStore; operation: () => never }): IDBRequest;
    };
    return tx._execRequestAsync({ source: this, operation: () => { throw error; } });
  });
  return { events, nextIds };
}

const quota = () => new DOMException('模拟回执空间不足', 'QuotaExceededError');

it.each([1, 2])('回执超额 %i 次，完全回滚后沿用同一个下一回合 ID，日记最后放弃', async count => {
  const input = await regular();
  const { events, nextIds } = failReceipts(Array.from({ length: count }, quota));
  const puts = vi.spyOn(IDBObjectStore.prototype, 'put');
  const result = await repo.commitTurn(input);
  expect(events).toEqual([`heijin.turn:${id}`, ...Array(count).fill(['start', 'abort']).flat(), 'start', 'complete', 'release']);
  expect(nextIds).toEqual(Array(count + 1).fill(result.draft.turnId));
  const policies = puts.mock.calls.flatMap(([control], index) => (puts.mock.contexts[index] as IDBObjectStore).name === 'saveControls'
    ? [[control.records.length, control.diaryJobs?.length ?? 0]] : []);
  expect(policies).toEqual(count === 1 ? [[1, 1], [0, 1]] : [[1, 1], [0, 1], [0, 0]]);
  expect(result.replayed).toBe(false);
  expect(result.diarySkipped).toBe(count === 2 ? true : undefined);
  expect(result.state).toMatchObject({ revision: 2, turnNumber: 2 });
  expect(result.state.journal).toHaveLength(2);
  expect(await repo.undoStatus(id)).toMatchObject({ available: 0, notice: 'quota' });
  expect((await repo.exportRaw(id)).records.turnReceipts).toHaveLength(2);
  expect(await repo.diaries.list(id, null)).toMatchObject(count === 2 ? [] : [{ turnId: input.draft.turnId }]);
  reserveStageSession(id).release();
});

it.each([
  { diary: false, faults: [quota(), quota()] },
  { diary: true, faults: [quota(), quota(), quota()] },
  { diary: true, faults: [new DOMException('读写错误', 'UnknownError')] },
  { diary: true, faults: [quota(), new DOMException('写入失败', 'UnknownError')] },
])('日记请求 $diary，拒绝超出既有条件的配额降级 %#', async ({ diary, faults }) => {
  const input = await regular(diary);
  const before = await repo.exportRaw(id);
  const { events, nextIds } = failReceipts(faults);
  await expect(repo.commitTurn(input)).rejects.toBe(faults.at(-1));
  expect(events).toEqual([`heijin.turn:${id}`, ...faults.flatMap(() => ['start', 'abort']), 'release']);
  expect(nextIds).toEqual(faults.map(() => nextIds[0]));
  expect(await repo.exportRaw(id)).toStrictEqual(before);
  reserveStageSession(id).release();
});

it.each([
  ['saves', 'REVISION_CONFLICT', '正式版本已改变'],
  ['drafts', 'DRAFT_CONFLICT', '草稿已变化，请重新读取'],
  ['saveControls', 'DRAFT_CONFLICT', replacedMessage],
] as const)('第二次已中止，第三次仍须重验另一连接更改的 %s', async (store, code, message) => {
  const input = await regular();
  const expected = await repo.exportRaw(id);
  const row = expected.records[store]![0];
  row.value = store === 'saves' ? { ...await repo.load(id), revision: 2 } :
    store === 'drafts' ? { ...input.draft, draftRevision: input.draft.draftRevision + 1 } :
      { ...newSaveControl(id), instanceId: 'replacement' };
  const { events, nextIds } = failReceipts([quota(), quota()], tx => tx.objectStore(store).put(row.value));
  await expect(repo.commitTurn(input, null)).rejects.toMatchObject({ code, message });
  expect(events).toEqual([`heijin.turn:${id}`, 'start', 'abort', 'start', 'abort', 'start', 'other', 'abort', 'release']);
  expect(nextIds).toEqual([expect.any(String), nextIds[0]]);
  expect(await repo.exportRaw(id)).toStrictEqual(expected);
  reserveStageSession(id).release();
});

it('首次配额中止后另一连接已写入同请求回执，第二次返回胜者的正式档及草稿', async () => {
  const state = worldState();
  await repo.create(state);
  const input = submission(await completeDraft(repo));
  // 在隔离库用真实结算产生一份有效的获胜时间线，不模拟摘要或结算结果。
  const winner = await SaveRepository.open('winner', factory);
  try {
    await winner.create(state);
    expect(await completeDraft(winner)).toStrictEqual(input.draft);
    const result = await winner.commitTurn(input);
    const expected = await winner.exportRaw(id);
    const { events, nextIds } = failReceipts([quota()], tx => {
      for (const [store, records] of Object.entries(expected.records)) {
        for (const row of records) tx.objectStore(store).put(row.value, tx.objectStore(store).keyPath === null ? row.key : undefined);
      }
    });
    await expect(repo.commitTurn(input, null)).resolves.toStrictEqual({ ...result, replayed: true });
    expect(events).toEqual([`heijin.turn:${id}`, 'start', 'abort', 'start', 'other', 'complete', 'release']);
    expect(nextIds).toHaveLength(1);
    expect(nextIds[0]).not.toBe(result.draft.turnId);
    expect(await repo.exportRaw(id)).toStrictEqual(expected);
    reserveStageSession(id).release();
  } finally { winner.close(); }
});
