import { IDBDatabase as FakeDatabase, IDBFactory, IDBIndex, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { DataError } from '../domain/common';
import { changeManualPartner } from '../domain/pureLove/apply';
import { emptyPureLove } from '../domain/pureLove/schema';
import { request, transaction } from '../services/storage/idb';
import { SaveRepository, type TurnCommitResult } from '../services/storage/saveRepository';
import { withWorldbookLibrary } from '../services/worldbook/mainWorldview';
import { reserveStageSession } from '../workflows/stageGuard';
import { game, npc } from './fixtures/game';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { worldResult } from './fixtures/world';

const dbName = 'commit-atomicity', id = 'save-a';
const witness = () => withWorldbookLibrary(lib => lib.worldviewKeys(id, dbName));
const timeline = ['saves', 'drafts', 'turnReceipts', 'turnUndo', 'saveControls'];
const full = [...timeline, 'workflowInspection'];
const partner = { npcId: 'a', identityKey: 'identity-a' };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function seed(previous = 1, diary = false) {
  const factory = new IDBFactory();
  vi.stubGlobal('indexedDB', factory);
  const repo = await SaveRepository.open(dbName, factory);
  const db = await request(factory.open(dbName));
  onTestFinished(() => { repo.close(); db.close(); });
  const state = game();
  if (diary) {
    state.relationshipMode = 'pureLove';
    state.pureLove = emptyPureLove();
    state.haremGenderPreference = 'any';
    state.contactNpcIds = ['a'];
    state.npc.a = { ...npc('a'), age: 27, gender: 'female', appearedInStory: true };
    changeManualPartner(state, partner);
  }
  await repo.create(state);
  await repo.create(game('other'));
  async function ready(final: boolean) {
    const variables = await elapsedVariables(repo, '经过一分钟', 60);
    return submission(await completeDraft(repo, { variables, world: final ? {
      ...worldResult(),
      ...(diary ? { diaryRequest: { ...partner, segmentId: state.pureLove!.activeSegmentId!, reason: '记录今天的散步' } } : {}),
      settlement: { accepted: 0, skipped: [
        { commandIndex: 0, groupIndex: 0, group: 'worldCommands', reason: 'permission', category: 'person',
          detail: { action: 'edit', rule: 'actor_permission', partial: false } },
      ] },
    } : undefined }));
  }
  for (let i = 0; i < previous; i++) await repo.commitTurn(await ready(false));
  return { db, repo, input: await ready(true), next: () => ready(false) };
}

type Fixture = Awaited<ReturnType<typeof seed>>;
function snapshot(db: IDBDatabase) {
  const stores = Array.from(db.objectStoreNames);
  expect(stores).toHaveLength(17);
  return transaction(db, stores, 'readonly', tx => Promise.all(stores.map(async name => {
    const store = tx.objectStore(name);
    return { name, keys: await request(store.getAllKeys()), values: await request(store.getAll()) };
  })));
}

// 只为请求错误在 fake-indexeddb 队列中抛错。末笔中止始终等原请求触发 success。
function failedRequest(store: IDBObjectStore, error: DOMException) {
  const tx = store.transaction as IDBTransaction & {
    _execRequestAsync(input: { source: IDBObjectStore; operation: () => never }): IDBRequest;
  };
  return tx._execRequestAsync({ source: store, operation: () => { throw error; } });
}

type Fault = { at: string; kind: 'fail' | 'interrupt' | 'quota' | 'local' };
const quota: Fault = { at: 'drafts.put', kind: 'quota' };
const interrupt: Fault = { at: 'workflowInspection.put', kind: 'interrupt' };
async function observe({ repo, input }: Fixture, faults: Fault[] = [], abortAt?: number) {
  const events: string[] = [], requests: string[] = [];
  const pending = faults.slice();
  const failure = new DOMException('模拟请求失败', 'UnknownError');
  const space = new DOMException('模拟空间不足', 'QuotaExceededError');
  const lock = vi.fn(async (_name: string, _options: LockOptions, work: (lock: object) => Promise<unknown>) => {
    events.push('lock');
    try { return await work({}); }
    finally { events.push('release'); }
  });
  vi.stubGlobal('navigator', { locks: { request: lock } });
  const transactions = vi.spyOn(FakeDatabase.prototype, 'transaction');
  const seen = new WeakSet<IDBTransaction>();
  function track(tx: IDBTransaction, name: string, operation: IDBRequest) {
    const index = requests.push(name) - 1;
    if (!seen.has(tx)) {
      seen.add(tx);
      const kind = tx.db.name === dbName ? tx.mode : 'world';
      tx.addEventListener('abort', () => events.push(kind + ':abort'));
      tx.addEventListener('complete', () => events.push(kind + ':complete'));
    }
    operation.addEventListener('success', () => {
      events.push(name + ':success');
      if (index === abortAt) tx.abort();
    });
    operation.addEventListener('error', () => events.push(name + ':error'));
    return operation;
  }
  const keys = IDBIndex.prototype.getAllKeys;
  vi.spyOn(IDBIndex.prototype, 'getAllKeys').mockImplementation(function (this: IDBIndex, ...args) {
    const op = keys.apply(this, args);
    return this.objectStore.transaction.db.name === dbName
      ? track(this.objectStore.transaction, this.objectStore.name + '.indexKeys', op) : op;
  });
  for (const method of ['get', 'put', 'add', 'delete'] as const) {
    const original = IDBObjectStore.prototype[method] as (this: IDBObjectStore, ...args: unknown[]) => IDBRequest;
    vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (this: IDBObjectStore, ...args: unknown[]) {
      const tx = this.transaction;
      if (tx.db.name !== dbName && this.name !== 'turnWorldviews') return original.apply(this, args);
      const pre = tx.db.name === dbName && tx.mode === 'readonly';
      const name = (pre ? 'pre:' : '') + this.name + '.' + method;
      const fault = pending[0]?.at === name ? pending.shift() : undefined;
      if (fault?.kind === 'local') {
        events.push(name + ':throw');
        throw failure;
      }
      const op = fault && fault.kind !== 'interrupt'
        ? failedRequest(this, fault.kind === 'quota' ? space : failure) : original.apply(this, args);
      track(tx, name, op);
      if (fault?.kind === 'interrupt') tx.abort();
      return op;
    });
  }

  let result: TurnCommitResult | undefined, error: unknown;
  try { result = await repo.commitTurn(input, null); events.push('resolved'); }
  catch (caught) { error = caught; events.push('rejected'); }
  expect(pending).toEqual([]);
  expect(lock.mock.calls.map(([key, options]) => [key, options])).toEqual([['heijin.turn:' + id, { ifAvailable: true }]]);
  expect(events[0]).toBe('lock');
  expect(events.at(-2)).toBe('release');
  reserveStageSession(id).release();
  const main = transactions.mock.calls.filter((_, i) => {
    const db = transactions.mock.contexts[i];
    return db instanceof FakeDatabase && db.name === dbName;
  });
  expect(main[0]).toEqual([['turnReceipts', 'saveControls'], 'readonly']);
  const writes = main.slice(1);
  vi.restoreAllMocks();
  return { result, error, failure, requests, writes, events };
}

async function rollback(fixture: Fixture, faults: Fault[], abortAt?: number) {
  const before = await snapshot(fixture.db), keys = await witness();
  const observation = await observe(fixture, faults, abortAt);
  expect(observation.result).toBeUndefined();
  expect(observation.events.at(-1)).toBe('rejected');
  expect(observation.requests).not.toContain('turnWorldviews.delete');
  expect(await snapshot(fixture.db)).toStrictEqual(before);
  expect(await witness()).toStrictEqual(keys);
  return observation;
}

type Branch = { label: string; previous?: number; diary?: boolean; faults?: Fault[]; replay?: 'current' | 'historical' | 'legacy' };
const branches: Branch[] = [
  { label: '开局', previous: 0 },
  { label: '普通回合' },
  { label: '自动日记', diary: true },
  { label: '快照配额降级', diary: true, faults: [quota] },
  { label: '日记配额降级', diary: true, faults: [quota, quota] },
  { label: '诊断中断重做', faults: [interrupt] },
  { label: '当前回执重放', replay: 'current' },
  { label: '历史回执重放', replay: 'historical' },
  { label: '旧档兼容补写与重放', replay: 'legacy' },
];

async function prepare({ previous, diary, replay }: Branch) {
  const fixture = await seed(previous, diary);
  const { repo, db, input } = fixture;
  if (replay) {
    const { state } = await repo.commitTurn(input);
    if (replay === 'historical') await repo.commitTurn(await fixture.next());
    if (replay === 'legacy') {
      delete state.openingCityId;
      await transaction(db, ['saves'], 'readwrite', tx => request(tx.objectStore('saves').put(state)));
    }
  }
  return fixture;
}

it.each(branches)('commitTurn $label：实测末笔成功后中止，整笔回滚且不清理世界观', async branch => {
  const { faults = [], replay, diary } = branch;
  const control = await prepare(branch);
  const normal = await observe(control, faults);
  expect(normal.error).toBeUndefined();
  expect(normal.result?.replayed).toBe(Boolean(replay));
  const last = replay ? 'turnReceipts.get' : 'turnReceipts.add';
  expect(normal.events.slice(replay ? -4 : -6)).toEqual([
    last + ':success', 'readwrite:complete',
    ...(replay ? [] : ['turnWorldviews.delete:success', 'world:complete']), 'release', 'resolved',
  ]);
  expect(normal.requests.includes('turnWorldviews.get')).toBe(!replay);
  expect(normal.requests.includes('turnWorldviews.delete')).toBe(!replay);
  if (replay === 'legacy') expect(normal.requests).toContain('saves.put');
  expect(normal.writes).toEqual([
    [full, 'readwrite'], ...faults.map(f => [f.kind === 'interrupt' ? timeline : full, 'readwrite']),
  ]);
  if (diary) {
    const omit = faults.length === 2;
    expect(normal.result?.diarySkipped).toBe(omit || undefined);
    expect(await control.repo.diaries.list(id, null)).toHaveLength(omit ? 0 : 1);
    if (faults.length) expect(await control.repo.undoStatus(id)).toMatchObject({ available: 0, notice: 'quota' });
  }
  const index = normal.requests.lastIndexOf(last);
  const failed = await rollback(await prepare(branch), faults, index);
  expect(failed.error).toBeInstanceOf(DataError);
  expect(failed.error).toMatchObject({ code: 'TRANSACTION_ABORTED', message: '事务已回滚' });
  expect(failed.requests).toEqual(normal.requests.slice(0, index + 1));
  expect(failed.writes).toEqual(normal.writes);
  expect(failed.events.slice(-4)).toEqual([last + ':success', 'readwrite:abort', 'release', 'rejected']);
});

it.each(['pre:saveControls.get', 'pre:turnReceipts.get'])('预读 %s 失败，在恢复世界观及正式写事务之前拒绝', async at => {
  const { error, failure, requests, writes, events } = await rollback(await seed(), [{ at, kind: 'fail' }]);
  expect(error).toBe(failure);
  expect(writes).toEqual([]);
  expect(requests).not.toContain('turnWorldviews.get');
  expect(events.slice(-4)).toEqual([at + ':error', 'readonly:abort', 'release', 'rejected']);
});

it.each(['saves.get', 'drafts.get', 'saveControls.get', 'turnReceipts.get', 'turnUndo.add', 'turnUndo.delete',
  'saveControls.put', 'saves.put', 'drafts.put', 'turnReceipts.add'])('正式请求 %s 失败，不降级，不留部分写入', async at => {
  const fixture = await seed(at === 'turnUndo.delete' ? 6 : 1);
  const { error, failure, writes, events } = await rollback(fixture, [{ at, kind: 'fail' }]);
  expect(error).toBe(failure);
  expect(writes).toEqual([[full, 'readwrite']]);
  expect(events.slice(-4)).toEqual([at + ':error', 'readwrite:abort', 'release', 'rejected']);
});

it.each(['get', 'put'] as const)('可选诊断 %s 请求失败只丢失诊断，中断才去掉诊断仓重做', async method => {
  const at = 'workflowInspection.' + method;
  for (const kind of ['local', 'fail', 'interrupt'] as const) {
    const fixture = await seed();
    const before = (await fixture.repo.exportRaw(id)).records.workflowInspection;
    expect(before).toHaveLength(1);
    const { error, events, writes, result } = await observe(fixture, [{ at, kind }]);
    expect(error).toBeUndefined();
    expect(events).toContain(at + (kind === 'local' ? ':throw' : ':error'));
    expect(writes).toEqual([[full, 'readwrite'], ...(kind === 'interrupt' ? [[timeline, 'readwrite']] : [])]);
    expect(events.filter(e => e.startsWith('readwrite:'))).toEqual([
      ...(kind === 'interrupt' ? ['readwrite:abort'] : []), 'readwrite:complete',
    ]);
    expect(result?.state.turnNumber).toBe(2);
    const raw = (await fixture.repo.exportRaw(id)).records;
    expect(raw.turnReceipts).toHaveLength(2);
    expect(raw.turnUndo).toHaveLength(1);
    expect(raw.workflowInspection).toStrictEqual(before);
  }
});

it('诊断中断后无诊断事务仍遇配额错误，下一次配额降级重新带诊断仓且只结算一次', async () => {
  const fixture = await seed(1, true);
  const { error, writes, events, result } = await observe(fixture, [interrupt, quota]);
  expect(error).toBeUndefined();
  expect(writes).toEqual([[full, 'readwrite'], [timeline, 'readwrite'], [full, 'readwrite']]);
  expect(events.filter(e => e.startsWith('readwrite:'))).toEqual(['readwrite:abort', 'readwrite:abort', 'readwrite:complete']);
  expect(events.filter(e => e === 'turnWorldviews.delete:success')).toHaveLength(1);
  expect(result?.state.turnNumber).toBe(2);
  expect((await fixture.repo.exportRaw(id)).records.turnReceipts).toHaveLength(2);
  expect(await fixture.repo.diaries.list(id, null)).toHaveLength(1);
  expect(await fixture.repo.undoStatus(id)).toMatchObject({ available: 0, notice: 'quota' });
  expect((await fixture.repo.loadWorkflowInspection(id)).turns).toHaveLength(1);
});

it('世界观读取失败时尚未开始写事务，清理失败不推翻已提交结果且重放不再清理', async () => {
  const fixture = await seed();
  const read = await rollback(fixture, [{ at: 'turnWorldviews.get', kind: 'fail' }]);
  expect(read.error).toMatchObject({ code: 'storage', details: { fieldPath: 'worldbook.unavailable' } });
  expect(read.writes).toEqual([]);
  const commit = await observe(fixture, [{ at: 'turnWorldviews.delete', kind: 'fail' }]);
  expect(commit.error).toBeUndefined();
  expect(commit.events.slice(-5)).toEqual(['readwrite:complete', 'turnWorldviews.delete:error', 'world:abort', 'release', 'resolved']);
  expect(await witness()).toHaveLength(1);
  const replay = await observe(fixture);
  expect(replay.result).toStrictEqual({ ...commit.result, replayed: true });
  expect(replay.requests.some(e => e.startsWith('turnWorldviews.'))).toBe(false);
});
