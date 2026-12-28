import { IDBDatabase as FakeDatabase, IDBFactory, IDBIndex, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DataError } from '../domain/common';
import * as images from '../services/images/library';
import { request, transaction } from '../services/storage/idb';
import { SaveRepository } from '../services/storage/saveRepository';
import * as theaters from '../services/storage/theaters';
import { reserveStageSession } from '../workflows/stageGuard';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { worldResult, worldState } from './fixtures/world';

const saveId = 'save-a';
const undoStores = ['saves', 'drafts', 'turnReceipts', 'turnUndo', 'saveControls', 'workflowInspection'];
const media = ['theaterIndex', 'theaterBodies', 'theaterVersions', 'imageCollections', 'imageFiles', 'imageJobs', 'imageVersions'];
const removal = [...undoStores, 'oracleNotes', 'phoneBookPosts', 'historyMetadata', 'historyPayloads', ...media];
const stores = {
  history: ['saves', 'saveControls', 'turnUndo'],
  comparison: ['saves', 'drafts', 'saveControls', 'turnUndo'],
  input: ['saves', 'drafts', 'saveControls'],
  undo: undoStores, replay: undoStores,
  restore: [...undoStores, 'oracleNotes', 'historyMetadata', 'historyPayloads'],
  backup: [...undoStores, 'oracleNotes', 'phoneBookPosts', ...media],
  delete: removal, unreadable: removal,
};
type Scope = keyof typeof stores;
type Run = () => Promise<unknown>;
let repo: SaveRepository, control: SaveRepository, db: IDBDatabase, copy: IDBDatabase;

beforeEach(async () => {
  const factory = new IDBFactory();
  vi.stubGlobal('indexedDB', factory);
  repo = await SaveRepository.open('abort', factory);
  control = await SaveRepository.open('success', factory);
  db = await request(factory.open('abort'));
  copy = await request(factory.open('success'));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  db.close();
  copy.close();
  repo.close();
  control.close();
});

async function seed(inspection: 'none' | 'retain' | 'clear' = 'none') {
  await repo.create(worldState());
  await repo.create({ ...worldState(), saveId: 'save-b' });
  for (const action of ['', '前一行动', '当前行动']) {
    const draft = await repo.loadDraft(saveId);
    if (draft) await repo.bindTurnAction(draft, action, true, true);
    const detail = inspection === 'retain' || (inspection === 'clear' && action === '当前行动');
    const next = await completeDraft(repo, {
      variables: await elapsedVariables(repo, '继续日常生活', 60),
      world: detail ? { ...worldResult(), settlement: { accepted: 0, skipped: [
        { commandIndex: 0, groupIndex: 0, group: 'worldCommands', reason: 'permission', category: 'person',
          detail: { action: 'edit', rule: 'actor_permission', partial: false } },
      ] } } : undefined,
    });
    await repo.commitTurn(submission(next, ''));
  }
  const { state, draft } = await repo.loadGame(saveId);
  await transaction(db, ['turnReceipts'], 'readwrite', async tx => {
    const receipts = tx.objectStore('turnReceipts');
    const rows = await request(receipts.getAll());
    expect(rows).toHaveLength(3);
    await request(receipts.add({ ...rows[0], saveId: 'save-b' }));
  });
  return { state, input: { saveId, expectedRevision: state.revision, expectedDraft: draft, operationId: 'undo-once' } };
}

function snapshot(database: IDBDatabase) {
  const names = Array.from(database.objectStoreNames);
  return transaction(database, names, 'readonly', tx => Promise.all(names.map(async name => {
    const store = tx.objectStore(name);
    return { name, keys: await request(store.getAllKeys()), values: await request(store.getAll()) };
  })));
}

type Fault = 'last' | 'middle' | 'formal';

// 仅两项请求错误使用 fake-indexeddb 的队列故障注入。末笔中止始终等待原请求真实 success。
function failedRequest(store: IDBObjectStore, error: DOMException) {
  const tx = store.transaction as IDBTransaction & {
    _execRequestAsync(input: { source: IDBObjectStore; operation: () => never }): IDBRequest;
  };
  return tx._execRequestAsync({ source: store, operation: () => { throw error; } });
}

async function observe(run: Run, scope: Scope, expected: string[], fault?: Fault) {
  const events: string[] = [], requests: string[] = [];
  const locked = ['undo', 'replay', 'backup', 'restore'].includes(scope);
  const mode = ['history', 'comparison'].includes(scope) ? 'readonly' : 'readwrite';
  const lock = vi.fn(async (_name: string, _options: LockOptions, work: (lock: object) => Promise<unknown>) => {
    events.push('lock');
    try { return await work({}); }
    finally { events.push('release'); }
  });
  vi.stubGlobal('navigator', { locks: { request: lock } });
  const transactions = vi.spyOn(FakeDatabase.prototype, 'transaction');
  const changed = vi.spyOn(images, 'notifyImages').mockImplementation(() => { events.push('notify'); });
  const theater = vi.spyOn(theaters, 'notifyTheaterChange').mockImplementation(() => { events.push('theater'); });
  const failure = new DOMException('模拟存储请求失败', 'UnknownError');
  const failAt = fault === 'middle' ? expected.indexOf('turnReceipts.delete') + 1
    : fault === 'formal' ? expected.indexOf('saves.put') : -1;

  function track<R>(tx: IDBTransaction, id: string, operation: IDBRequest<R>) {
    if (tx.db.name !== db.name && tx.db.name !== copy.name) return operation;
    const index = requests.push(id) - 1;
    if (index === 0) {
      tx.addEventListener('abort', () => events.push('abort'));
      tx.addEventListener('complete', () => events.push('complete'));
    }
    operation.addEventListener('error', () => events.push(id + ':error'));
    operation.addEventListener('success', () => {
      events.push(id + ':success');
      if (fault === 'last' && index === expected.length - 1) tx.abort();
    });
    return operation;
  }
  for (const method of ['getAllKeys', 'getAll', 'count'] as const) {
    const original = IDBIndex.prototype[method] as (this: IDBIndex, ...args: unknown[]) => IDBRequest;
    vi.spyOn(IDBIndex.prototype, method).mockImplementation(function (this: IDBIndex, ...args: unknown[]) {
      return track(this.objectStore.transaction, [this.objectStore.name, this.name, method].join('.'), original.apply(this, args));
    });
  }
  for (const method of ['get', 'getAll', 'getAllKeys', 'getKey', 'add', 'put', 'delete'] as const) {
    const original = IDBObjectStore.prototype[method] as (this: IDBObjectStore, ...args: unknown[]) => IDBRequest;
    vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (this: IDBObjectStore, ...args: unknown[]) {
      const operation = requests.length === failAt ? failedRequest(this, failure) : original.apply(this, args);
      return track(this.transaction, this.name + '.' + method, operation);
    });
  }

  const promise = run().then(value => { events.push('resolved'); return value; }, error => {
    events.push('rejected');
    throw error;
  });
  if (fault === 'last') {
    await expect(promise).rejects.toBeInstanceOf(DataError);
    await expect(promise).rejects.toMatchObject({ code: 'TRANSACTION_ABORTED', message: '事务已回滚' });
  } else if (fault) await expect(promise).rejects.toBe(failure);
  else await promise;

  const notify = !fault && ['undo', 'restore', 'delete', 'unreadable', 'backup'].includes(scope);
  const notifyTheater = !fault && ['delete', 'unreadable', 'backup'].includes(scope);
  expect(requests).toEqual(failAt < 0 ? expected : expected.slice(0, failAt + 1));
  expect(events).toEqual([
    ...(locked ? ['lock'] : []),
    ...requests.map((id, index) => id + (index === failAt ? ':error' : ':success')),
    fault ? 'abort' : 'complete',
    ...(locked ? ['release'] : []),
    ...(notifyTheater ? ['theater'] : []),
    ...(notify ? ['notify'] : []),
    fault ? 'rejected' : 'resolved',
  ]);
  expect(transactions.mock.calls).toEqual([
    ...(scope === 'delete' ? [[['turnWorldviews'], 'readonly']] : []),
    [stores[scope], mode],
    ...(scope === 'backup' && !fault ? [[['turnWorldviews', 'mainSettings', 'releases'], 'readwrite']] : []),
  ]);
  expect(lock.mock.calls.map(([key, options]) => [key, options])).toEqual(locked ? [['heijin.turn:save-a', { ifAvailable: true }]] : []);
  expect(changed.mock.calls).toEqual(notify ? [[images.imageTimelineChange]] : []);
  expect(theater).toHaveBeenCalledTimes(notifyTheater ? 1 : 0);
  reserveStageSession(saveId).release();
  vi.restoreAllMocks();
  return requests;
}

// 先在相同原始键值的副本跑完正常路径。按实测序号中止，避免在同名的较早请求上误注入。
async function compare(prepare: (saves: SaveRepository) => Run | Promise<Run>, scope: Scope, expected: string[], fault: Fault = 'last') {
  const before = await snapshot(db);
  expect(before).toHaveLength(17);
  await transaction(copy, before.map(row => row.name), 'readwrite', async tx => {
    for (const { name, keys, values } of before) {
      const store = tx.objectStore(name);
      for (const [i, value] of values.entries())
        await request(store.keyPath === null ? store.add(value, keys[i]) : store.add(value));
    }
  });
  expect(await snapshot(copy)).toStrictEqual(before);
  const normal = await prepare(control), target = await prepare(repo);
  const sequence = await observe(normal, scope, expected);
  if (scope === 'comparison' || scope === 'history' || scope === 'replay')
    expect(await snapshot(copy)).toStrictEqual(before);
  await observe(target, scope, sequence, fault);
  expect(await snapshot(db)).toStrictEqual(before);
  expect(await control.exportRaw('save-b')).toStrictEqual(await repo.exportRaw('save-b'));
  return target;
}

const readStateControl = ['saves.get', 'saveControls.get'];
const indices = 'turnUndo.saveId.getAllKeys';
const comparison = [...readStateControl, 'saveControls.get', indices, 'turnUndo.get'];
const readCurrent = ['saves.get', 'drafts.get', 'saveControls.get'];
const receipts = ['turnReceipts.saveId.getAllKeys', 'turnReceipts.delete', 'turnReceipts.delete', 'turnReceipts.delete'];
const restore = [...readCurrent, 'saveControls.get', indices, 'turnUndo.get', 'turnUndo.delete', ...receipts,
  'saveControls.put', 'saves.put', 'drafts.put', 'workflowInspection.get'];

it('undoStatus 末笔索引读取成功后中止，不交付撤回状态', async () => {
  await seed();
  await compare(saves => () => saves.undoStatus(saveId), 'history', [...readStateControl, indices]);
});

it('recentStoryActions 末笔恢复点读取成功后中止，不交付历史输入', async () => {
  const { state } = await seed();
  await compare(saves => () => saves.recentStoryActions(state, 5), 'history', [...readStateControl, 'turnUndo.get', 'turnUndo.get']);
});

it.each([false, true])('turnComparison 末笔读取成功后中止，不交付比较结果（已撤回 %s）', async undone => {
  const { state, input } = await seed();
  const current = undone ? (await repo.undoTurn(input)).state : state;
  await compare(saves => () => saves.turnComparison(current), 'comparison', undone ? [...comparison, 'drafts.get'] : comparison);
});

it('saveUndoInput 末笔控制行写入成功后中止，兼容补写和编辑一起回滚', async () => {
  const { state, draft } = await repo.undoTurn((await seed()).input);
  await transaction(db, ['saves'], 'readwrite', tx => request(tx.objectStore('saves').put({ ...state, openingCityId: undefined })));
  const text = '  编辑后的行动\n ';
  await compare(saves => () => saves.saveUndoInput(draft, text), 'input',
    ['saves.get', 'saves.put', 'drafts.get', 'saveControls.get', 'saveControls.put']);
  expect((await control.undoStatus(saveId)).input).toBe(text);
  expect((await repo.undoStatus(saveId)).input).toBe('当前行动');
});

it('undoTurn 重放末笔读取成功后中止，不报告成功、不重复消费或通知', async () => {
  const { input } = await seed();
  await repo.undoTurn(input);
  await compare(saves => () => saves.undoTurn(input), 'replay', readCurrent);
});

it.each(['none', 'retain', 'clear'] as const)('undoTurn 末笔诊断请求成功后中止，回执、快照和时间线完整回滚（%s）', async mode => {
  const { input } = await seed(mode);
  expect((await repo.loadWorkflowInspection(saveId)).turns).toHaveLength(mode === 'none' ? 0 : mode === 'clear' ? 1 : 3);
  const reads = mode === 'none' ? [] : ['saveControls.get'];
  const writes = mode === 'retain' ? ['saveControls.get', 'workflowInspection.put'] : ['workflowInspection.delete'];
  await compare(saves => () => saves.undoTurn(input), 'undo', [...restore, ...reads, ...writes]);
  expect((await control.loadWorkflowInspection(saveId)).turns).toHaveLength(mode === 'retain' ? 2 : 0);
  expect((await control.undoStatus(saveId)).available).toBe(1);
  expect((await repo.undoStatus(saveId)).available).toBe(2);
  expect((await control.exportRaw(saveId)).records.turnReceipts).toHaveLength(0);
  expect((await repo.exportRaw(saveId)).records.turnReceipts).toHaveLength(3);
});

it.each(['middle', 'formal'] as const)('undoTurn 第二条回执删除或清理后的正式档写入失败，整笔回滚（%s）', async fault => {
  const { input } = await seed();
  await compare(saves => () => saves.undoTurn(input), 'undo', [...restore, 'workflowInspection.delete'], fault);
});

const clearUndo = [indices, 'turnUndo.delete', 'turnUndo.delete'];
const clearRecords = ['drafts.delete', 'workflowInspection.delete', ...receipts, ...clearUndo,
  'oracleNotes.delete', 'phoneBookPosts.delete', 'saveControls.delete', 'saves.delete'];
const clearImages = ['imageCollections.delete', 'imageVersions.delete', 'imageFiles.saveId.getAllKeys', 'imageJobs.saveId.getAllKeys'];

it.each(['manual', 'automatic'] as const)('历史恢复末笔中止，收藏、回执和恢复点不变，确认已消费（%s）', async kind => {
  await seed();
  const { id } = await repo.history.create(saveId, '保留收藏');
  const selected = (await repo.history.list(saveId)).nodes.find(node => node.kind === kind)!;
  const reads = kind === 'manual' ? ['historyMetadata.get', 'historyPayloads.get'] : ['turnUndo.get'];
  const repeat = await compare(async saves => {
    const { confirmation } = await saves.history.preview(saveId, selected);
    return () => saves.history.restore(confirmation, '另一个选择', true, true);
  }, 'restore', ['oracleNotes.get', ...readCurrent, ...reads,
    'workflowInspection.get', 'saveControls.get', 'oracleNotes.delete', ...clearUndo, ...receipts,
    'saves.put', 'drafts.put', 'saveControls.put', 'workflowInspection.delete']);
  await expect(repeat()).rejects.toMatchObject({ code: 'HISTORY_CONFIRMATION_INVALID' });
  expect((await control.history.list(saveId)).nodes).toMatchObject([{ kind: 'manual', id }]);
  expect((await control.exportRaw(saveId)).records.turnReceipts).toHaveLength(0);
});

it('普通删除末笔中止，旧回执、自动恢复点及手动收藏完整保留', async () => {
  const { state } = await seed();
  await repo.history.create(saveId, '同档收藏');
  await compare(saves => () => saves.delete(saveId, state.revision), 'delete', [
    ...readStateControl, ...clearImages, 'historyMetadata.saveId.getAllKeys', 'historyMetadata.delete',
    'historyPayloads.saveId.getAllKeys', 'historyPayloads.delete', 'theaterIndex.saveId.getAllKeys',
    'theaterBodies.saveId.getAllKeys', 'theaterVersions.delete', ...clearRecords,
  ]);
  await expect(control.exportRaw(saveId)).rejects.toMatchObject({ code: 'NOT_FOUND' });
});

it('不可读删除末笔中止，异常原值及旧回执均保留', async () => {
  await seed();
  await transaction(db, ['saves'], 'readwrite', tx => request(tx.objectStore('saves').put({ saveId, schemaVersion: 999 })));
  await compare(saves => () => saves.deleteUnreadable(saveId), 'unreadable', [
    'saves.getAllKeys', 'saves.getAll', 'historyMetadata.saveId.count', 'historyPayloads.saveId.count',
    'theaterIndex.saveId.count', 'theaterBodies.saveId.count', 'imageFiles.saveId.count', 'imageCollections.getKey',
    ...clearImages, 'theaterVersions.delete', ...clearRecords,
  ]);
  await expect(control.exportRaw(saveId)).rejects.toMatchObject({ code: 'NOT_FOUND' });
});

it('备份覆盖末笔中止，原回执、恢复点与实例一起回滚，确认已消费', async () => {
  await seed();
  const entry = { state: worldState() };
  const reads = ['saves', 'drafts', 'turnReceipts.saveId', 'turnUndo.saveId', 'saveControls',
    'oracleNotes', 'imageVersions', 'theaterIndex.saveId'].flatMap(name => [name + '.getAllKeys', name + '.getAll']);
  const repeat = await compare(async saves => {
    const { confirmation } = await saves.compareBackup(entry);
    return () => saves.importBackup(entry, confirmation, { overwrite: true });
  }, 'backup', [...reads, ...clearRecords, 'saves.add', 'saveControls.put']);
  await expect(repeat()).rejects.toMatchObject({ code: 'IMPORT_CONFIRMATION_INVALID' });
  expect((await control.exportRaw(saveId)).records.turnReceipts).toHaveLength(0);
});
