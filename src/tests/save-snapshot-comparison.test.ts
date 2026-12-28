import { deepStrictEqual } from 'node:assert/strict';
import { IDBDatabase as FakeDatabase, IDBFactory, IDBObjectStore as FakeObjectStore, IDBTransaction as FakeTransaction } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTurnDraft } from '../domain/drafts';
import { imageTimelineChange } from '../services/images/library';
import { targetFor } from '../services/images/model';
import { request, transaction } from '../services/storage/idb';
import { SaveRepository } from '../services/storage/saveRepository';
import type { BackupImportConfirmation } from '../services/storage/saveRepository';
import { theaterChangeKey } from '../services/storage/theaters';
import { reserveStageSession } from '../workflows/stageGuard';
import { game } from './fixtures/game';

const databaseName = 'backup-snapshot-comparison';
const saveId = 'save-a';
const timeline = ['saves', 'drafts', 'turnReceipts', 'turnUndo', 'saveControls', 'workflowInspection'] as const;
const pictureStores = ['imageCollections', 'imageFiles', 'imageJobs', 'imageVersions'] as const;

let repository: SaveRepository;
let writer: IDBDatabase;

beforeEach(async () => {
  const factory = new IDBFactory();
  repository = await SaveRepository.open(databaseName, factory);
  writer = await request(factory.open(databaseName));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  writer.close();
  repository.close();
});

function put(store: string, value: unknown, key?: IDBValidKey) {
  return transaction(writer, [store], 'readwrite', tx => request(tx.objectStore(store).put(value, key)));
}

async function allRecords() {
  const names = Array.from(writer.objectStoreNames);
  return transaction(writer, names, 'readonly', async tx => {
    const entries = await Promise.all(names.map(async name => {
      const store = tx.objectStore(name);
      const [keys, values] = await Promise.all([request(store.getAllKeys()), request(store.getAll())]);
      return [name, keys.map((key, i) => ({ key, value: values[i] }))] as const;
    }));
    return Object.fromEntries(entries);
  });
}

function recordsFor(payload: string) {
  return {
    saves: { saveId, schemaVersion: 99, payload },
    drafts: { saveId, payload },
    turnReceipts: { saveId, turnId: 'turn-a', payload },
    turnUndo: { saveId, turnId: 'turn-a', payload },
    saveControls: { saveId, payload },
    oracleNotes: { saveId, payload },
    imageVersions: payload,
    theaterIndex: { saveId, id: 'theater-a', payload },
  };
}

async function seedSnapshot(saves?: unknown, drafts?: unknown) {
  const rows = { ...recordsFor('before'), ...(saves ? { saves } : {}), ...(drafts ? { drafts } : {}) };
  await transaction(writer, Object.keys(rows), 'readwrite', async tx => {
    for (const [name, value] of Object.entries(rows))
      await request(tx.objectStore(name).put(value, name === 'imageVersions' ? saveId : undefined));
  });
  await put('theaterBodies', { saveId, id: 'theater-a', body: '原始小剧场正文' });
  await put('saves', game('save-b'));
  await put('turnReceipts', { saveId: 'save-b', turnId: 'turn-a', payload: '其他存档' });
}

function incoming() {
  return { state: game(saveId) };
}

async function expectUnchangedConflict(entry: ReturnType<typeof incoming>, confirmation: BackupImportConfirmation) {
  const before = await allRecords();
  await expect(repository.importBackup(entry, confirmation, { overwrite: true })).rejects.toMatchObject({ code: 'IMPORT_CONFLICT' });
  deepStrictEqual(await allRecords(), before);
}

it('八类记录原样时同一备份准许覆盖，正式内容相同并递增草稿版本', async () => {
  const state = await repository.create(game(saveId));
  const draft = await repository.saveDraft(createTurnDraft(saveId, 0, 'turn-a', 'regular', '去银行'), null);
  await seedSnapshot(state, draft);
  const entry = { state, draft };
  const before = await allRecords();
  const comparison = await repository.compareBackup(entry);
  expect(comparison.kind).toBe('same');
  deepStrictEqual(await allRecords(), before);
  expect(await repository.importBackup(entry, comparison.confirmation, { overwrite: true })).toStrictEqual(state);
  expect(await repository.loadDraft(saveId)).toStrictEqual({ ...draft, draftRevision: draft.draftRevision + 1 });
  const after = await allRecords();
  expect(after.turnReceipts).toStrictEqual(before.turnReceipts.filter(row => (row.key as IDBValidKey[])[0] === 'save-b'));
  expect(after.turnUndo).toStrictEqual([]);
  expect(after.oracleNotes).toStrictEqual([]);
  expect(after.saves[1]).toStrictEqual(before.saves[1]);
  expect(after.saveControls).toEqual([{ key: saveId, value: expect.objectContaining({ instanceId: expect.stringMatching(/^instance-/) }) }]);
  expect(after.theaterIndex).toStrictEqual(before.theaterIndex);
  expect(after.theaterBodies).toStrictEqual(before.theaterBodies);
  expect(after.imageVersions).toStrictEqual(before.imageVersions);
});

it.each(Object.keys(recordsFor('before')) as (keyof ReturnType<typeof recordsFor>)[])(
  '另一连接只改 %s 的记录内容，旧确认拒绝且整库原样保留',
  async store => {
    await seedSnapshot();
    const entry = incoming();
    const comparison = await repository.compareBackup(entry);
    expect(comparison.kind).toBe('overwrite-unreadable');
    await put(store, recordsFor('after')[store], store === 'imageVersions' ? saveId : undefined);
    await expectUnchangedConflict(entry, comparison.confirmation);
  },
);

it.each(Object.keys(recordsFor('before')) as (keyof ReturnType<typeof recordsFor>)[])(
  '确认后另一连接单独新增、删除或重建 %s，写入前均重新比较',
  async store => {
    const entry = incoming();
    const empty = await repository.compareBackup(entry);
    expect(empty.kind).toBe('new');
    const explicitKey = store === 'imageVersions' ? saveId : undefined;
    const key = await put(store, recordsFor('before')[store], explicitKey);
    await expectUnchangedConflict(entry, empty.confirmation);

    const present = await repository.compareBackup(entry);
    if (store !== 'saves') {
      expect(present).toStrictEqual({
        kind: 'overwrite-orphaned', confirmation: present.confirmation,
        records: { drafts: Number(store === 'drafts'), turnReceipts: Number(store === 'turnReceipts'),
          turnUndo: Number(store === 'turnUndo'), saveControls: Number(store === 'saveControls') },
      });
    }
    const replacement = await repository.compareBackup(entry);
    await transaction(writer, [store], 'readwrite', tx => request(tx.objectStore(store).delete(key)));
    await expectUnchangedConflict(entry, present.confirmation);
    await put(store, recordsFor('after')[store], explicitKey);
    await expectUnchangedConflict(entry, replacement.confirmation);
  },
);

it('导入在首次异步等待前即申请浏览器锁，锁不可用也不返还凭据', async () => {
  const entry = incoming();
  const { confirmation } = await repository.compareBackup(entry);
  const lock = vi.fn((_name: string, _options: object, enter: (lock: null) => void) => enter(null));
  vi.stubGlobal('navigator', { locks: { request: lock } });
  const importing = repository.importBackupWithVersion(entry, confirmation);
  expect(lock).toHaveBeenCalledTimes(1);
  await expect(importing).rejects.toMatchObject({ code: 'STORY_BUSY' });
  await expect(repository.importBackup(entry, confirmation)).rejects.toMatchObject({ code: 'IMPORT_CONFIRMATION_INVALID' });
  expect(lock).toHaveBeenCalledTimes(1);
  expect(await repository.list()).toStrictEqual([]);
});

it('进入 Web Lock 后才开写事务，另一连接在锁回调前的修改被拒绝', async () => {
  await seedSnapshot();
  const entry = incoming();
  const transactions = vi.spyOn(FakeDatabase.prototype, 'transaction');
  const stores = vi.spyOn(FakeTransaction.prototype, 'objectStore');
  const putRequest = vi.spyOn(FakeObjectStore.prototype, 'put');
  const addRequest = vi.spyOn(FakeObjectStore.prototype, 'add');
  const deleteRequest = vi.spyOn(FakeObjectStore.prototype, 'delete');
  const lock = vi.fn(async (_name: string, _options: { ifAvailable: boolean }, enter: (lock: object) => Promise<unknown>) => {
    await put('drafts', { saveId, payload: '在另一连接写入' });
    return enter({});
  });
  vi.stubGlobal('navigator', { locks: { request: lock } });
  const comparison = await repository.compareBackup(entry);
  expect(lock).not.toHaveBeenCalled();
  const before = await allRecords();
  await expect(repository.importBackup(entry, comparison.confirmation, { overwrite: true })).rejects.toMatchObject({ code: 'IMPORT_CONFLICT' });
  const after = await allRecords();
  deepStrictEqual(after, { ...before, drafts: [{ key: saveId, value: { saveId, payload: '在另一连接写入' } }] });

  const subjectCalls = transactions.mock.calls.flatMap((args, i) =>
    transactions.mock.contexts[i] === writer ? [] : [{ args, order: transactions.mock.invocationCallOrder[i], tx: transactions.mock.results[i].value }]);
  expect(subjectCalls.map(call => call.args)).toStrictEqual([
    [[...timeline, 'oracleNotes', 'theaterIndex', 'theaterBodies', ...pictureStores], 'readonly'],
    [[...timeline, 'oracleNotes', 'phoneBookPosts', 'theaterIndex', 'theaterBodies', 'theaterVersions', ...pictureStores], 'readwrite'],
  ]);
  for (const { tx } of subjectCalls) {
    expect(stores.mock.calls.filter((_, i) => stores.mock.contexts[i] === tx).flat()).toStrictEqual([
      ...timeline.filter(store => store !== 'workflowInspection'), 'oracleNotes', 'imageVersions', 'theaterIndex',
    ]);
  }
  expect(lock).toHaveBeenCalledExactlyOnceWith('heijin.turn:save-a', { ifAvailable: true }, expect.any(Function));
  expect(lock.mock.invocationCallOrder[0]).toBeLessThan(subjectCalls[1].order);
  expect(putRequest).toHaveBeenCalledExactlyOnceWith({ saveId, payload: '在另一连接写入' }, undefined);
  expect(putRequest.mock.invocationCallOrder[0]).toBeLessThan(subjectCalls[1].order);
  expect(addRequest).not.toHaveBeenCalled();
  expect(deleteRequest).not.toHaveBeenCalled();
});

it.each(['abort', 'complete'] as const)('覆盖到最后一次写请求成功后，按事务 %s 结果回滚或解锁通知，最后释放会话', async outcome => {
  const { state } = incoming();
  const draft = createTurnDraft(saveId, 0, 'turn-a', 'regular', '去银行');
  const entry = { state, draft, theaters: [], images: { saveId, createdAt: state.createdAt, pictures: [], anchors: [], files: [] } };
  // 损坏的主档和仅剩索引的小剧场，连同清理范围内不参与八类快照的记录。
  for (const [name, value] of Object.entries(recordsFor('旧数据')))
    await put(name, value, name === 'imageVersions' ? saveId : undefined);
  await put('drafts', { ...draft, draftRevision: 12 });
  await put('saveControls', { saveId, instanceId: 'old', epoch: 'old' });
  await put('theaterVersions', 'old', saveId);
  await put('phoneBookPosts', '旧缓存', [saveId, 'post']);
  await put('workflowInspection', '旧诊断', saveId);
  await put('imageCollections', { pictures: [], anchors: [] }, saveId);
  await put('imageFiles', { saveId, id: 'old', data: '旧图片' });
  await put('imageJobs', { saveId, id: 'old' });
  await put('saves', game('save-b'));
  const before = await allRecords();
  const { confirmation } = await repository.compareBackup(entry);

  const events: string[] = [];
  const storage = { setItem: (key: string) => events.push('storage:' + key) };
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', { localStorage: storage, dispatchEvent(event: Event) {
    expect(() => reserveStageSession(saveId)).toThrow(expect.objectContaining({ code: 'STORY_BUSY' }));
    events.push('event:' + event.type);
  } });
  vi.stubGlobal('navigator', { locks: { async request(_name: string, _options: object, enter: (lock: object) => Promise<unknown>) {
    try { return await enter({}); }
    finally { events.push('unlock'); }
  } } });
  const original = FakeObjectStore.prototype.put;
  vi.spyOn(FakeObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
    const operation = original.apply(this, args);
    if (this.name === 'theaterVersions') {
      this.transaction.addEventListener(outcome, () => events.push(outcome));
      operation.addEventListener('success', () => {
        events.push('put');
        if (outcome === 'abort') this.transaction.abort();
      });
    }
    return operation;
  });
  const importing = repository.importBackupWithVersion(entry, confirmation, { overwrite: true });
  if (outcome === 'abort') {
    await expect(importing).rejects.toMatchObject({ code: 'TRANSACTION_ABORTED' });
    deepStrictEqual(await allRecords(), before);
    expect(events).toStrictEqual(['put', 'abort', 'unlock']);
  } else {
    const result = await importing;
    expect(events).toStrictEqual(['put', 'complete', 'unlock',
      'storage:' + theaterChangeKey, 'event:' + imageTimelineChange, 'storage:' + imageTimelineChange]);
    const after = await allRecords();
    expect(result).toStrictEqual({ state, imageVersion: after.imageVersions[0].value, theaterVersion: after.theaterVersions[0].value });
    expect(after.saveControls[0].value).toMatchObject({ instanceId: expect.stringMatching(/^instance-/), epoch: expect.stringMatching(/^epoch-/) });
    expect(after.drafts[0].value).toStrictEqual({ ...draft, draftRevision: 13 });
    expect(after.saves[1]).toStrictEqual(before.saves[1]);
    for (const name of ['turnReceipts', 'turnUndo', 'oracleNotes', 'theaterIndex', 'workflowInspection', 'phoneBookPosts', 'imageFiles', 'imageJobs'])
      expect(after[name], name).toStrictEqual([]);
  }
  reserveStageSession(saveId).release();
  await expect(repository.importBackup(entry, confirmation, { overwrite: true })).rejects.toMatchObject({ code: 'IMPORT_CONFIRMATION_INVALID' });
});

it.each(['add', 'remove', 'replace-key'] as const)('确认后回执数量或主键变化（%s）被拒绝', async change => {
  await seedSnapshot();
  const entry = incoming();
  const { confirmation } = await repository.compareBackup(entry);
  await transaction(writer, ['turnReceipts'], 'readwrite', async tx => {
    const store = tx.objectStore('turnReceipts');
    if (change !== 'add') await request(store.delete([saveId, 'turn-a']));
    if (change !== 'remove') await request(store.put({ saveId, turnId: 'turn-b', payload: 'before' }));
  });
  await expectUnchangedConflict(entry, confirmation);
});

it('同一批回执逆序重建后主键读取顺序仍相同，确认可用', async () => {
  const entry = incoming();
  await put('saves', entry.state);
  const first = { saveId, turnId: 'turn-a', payload: '甲' };
  const last = { saveId, turnId: 'turn-z', payload: '乙' };
  await put('turnReceipts', first);
  await put('turnReceipts', last);
  const { confirmation } = await repository.compareBackup(entry);
  await transaction(writer, ['turnReceipts'], 'readwrite', async tx => {
    const store = tx.objectStore('turnReceipts');
    await request(store.clear());
    await request(store.put(last));
    await request(store.put(first));
  });
  expect((await allRecords()).turnReceipts.map(row => row.key)).toStrictEqual([[saveId, 'turn-a'], [saveId, 'turn-z']]);
  await expect(repository.importBackup(entry, confirmation, { overwrite: true })).resolves.toStrictEqual(entry.state);
});

function sparse() {
  const array = Array<unknown>(2);
  array[1] = '尾项';
  return array;
}

const equalPayload = () => ({
  nested: { nil: null, absentValue: undefined, number: NaN, zero: -0 },
  array: sparse(),
  date: new Date(123),
  buffer: new Uint8Array([1, 2]).buffer,
  typed: new Uint8Array([9, 1, 2, 8]).subarray(1, 3),
  view: new DataView(new Uint8Array([9, 2, 1, 8]).buffer, 1, 2),
});

it.each([6, 99])('不可读的 V%i 原始结构化数据内容相同，比较只读且准许显式覆盖', async schemaVersion => {
  await put('saves', { saveId, schemaVersion, payload: equalPayload() });
  const entry = incoming();
  const before = await allRecords();
  const comparison = await repository.compareBackup(entry);
  expect(comparison.kind).toBe('overwrite-unreadable');
  expect((await repository.exportRaw(saveId)).records.saves[0]).toStrictEqual(before.saves[0]);
  await put('saves', { saveId, schemaVersion, payload: equalPayload() });
  deepStrictEqual(await allRecords(), before);
  await expect(repository.importBackup(entry, comparison.confirmation, { overwrite: true })).resolves.toStrictEqual(entry.state);
});

const payloadCases = [
  { label: '正负零不同', before: 0, after: -0 },
  { label: 'null 与 undefined 不同', before: null, after: undefined },
  { label: '自有 undefined 属性消失', before: { nested: { field: undefined } }, after: { nested: {} } },
  { label: '新增自有 undefined 属性', before: { nested: {} }, after: { nested: { field: undefined } } },
  { label: '属性数量相同但缺原键', before: { field: undefined }, after: { other: undefined } },
  { label: '对象键插入顺序不影响相等', before: { a: 1, b: 2 }, after: { b: 2, a: 1 }, equal: true },
  { label: '数组长度变化', before: ['甲'], after: ['甲', '乙'] },
  { label: '数组元素顺序变化', before: ['甲', '乙'], after: ['乙', '甲'] },
  { label: 'Date 时间变化', before: new Date(123), after: new Date(124) },
  { label: '同样无效的 Date 仍视为不同', before: new Date(NaN), after: new Date(NaN) },
  { label: 'ArrayBuffer 字节变化', before: new Uint8Array([1, 2]).buffer, after: new Uint8Array([1, 3]).buffer },
  { label: 'ArrayBuffer 和同字节 TypedArray 原型不同', before: new Uint8Array([1, 2]).buffer, after: new Uint8Array([1, 2]) },
  { label: '不同类型的 TypedArray 即使字节相同也不同', before: new Int8Array([1, 2]), after: new Uint8Array([1, 2]) },
  { label: 'TypedArray 偏移改变且可见字节不同', before: new Uint8Array([1, 2, 3]).subarray(0, 2), after: new Uint8Array([1, 2, 3]).subarray(1, 3) },
  { label: 'TypedArray 偏移不同但可见字节相同', before: new Uint8Array([9, 1, 2]).subarray(1), after: new Uint8Array([1, 2, 8]).subarray(0, 2), equal: true },
  { label: 'DataView 有效范围长度变化', before: new DataView(new Uint8Array([1, 2]).buffer), after: new DataView(new Uint8Array([1, 2]).buffer, 0, 1) },
  { label: 'DataView 比较偏移后的可见字节', before: new DataView(new Uint8Array([9, 1, 2]).buffer, 1), after: new DataView(new Uint8Array([1, 2, 8]).buffer, 0, 2), equal: true },
  { label: 'DataView 和同字节 TypedArray 原型不同', before: new DataView(new Uint8Array([1, 2]).buffer), after: new Uint8Array([1, 2]) },
  { label: '同内容的独立 Map 仍保守拒绝', before: new Map([['原始值', 1]]), after: new Map([['原始值', 1]]) },
];

it.each(payloadCases)('$label', async ({ before, after, equal }) => {
  const entry = incoming();
  await put('saves', { saveId, schemaVersion: 99, payload: before });
  const { confirmation } = await repository.compareBackup(entry);
  await put('saves', { saveId, schemaVersion: 99, payload: after });
  if (equal) await expect(repository.importBackup(entry, confirmation, { overwrite: true })).resolves.toStrictEqual(entry.state);
  else await expectUnchangedConflict(entry, confirmation);
});

// Issue #345 原始触发条件：同一真实主键，数组长度不变，第二连接只改变第一个索引。
it.each([
  { direction: '实值变为空槽', before: ['旧实值', '尾项'], after: sparse() },
  { direction: '空槽变为实值', before: sparse(), after: ['新实值', '尾项'] },
])('确认后另一连接将 $direction，旧凭据冲突且整库原样保留', async ({ before, after }) => {
  const entry = incoming();
  const raw = { saveId, schemaVersion: 99, createdAt: entry.state.createdAt };
  await seedSnapshot({ ...raw, payload: before });
  const comparison = await repository.compareBackup(entry);
  expect(comparison.kind).toBe('overwrite-unreadable');
  await put('saves', { ...raw, payload: after });
  await expectUnchangedConflict(entry, comparison.confirmation);
});

it('不可读存档的原始循环引用返回 IMPORT_CONFLICT，凭据失效且整库保留', async () => {
  const payload: { self?: unknown } = {};
  payload.self = payload; // 两次读取独立克隆，父提交在此路径抛出 RangeError。
  await seedSnapshot({ saveId, schemaVersion: 99, payload });
  const entry = incoming();
  const comparison = await repository.compareBackup(entry);
  expect(comparison.kind).toBe('overwrite-unreadable');
  const { confirmation } = comparison;
  const before = await allRecords();
  await expectUnchangedConflict(entry, confirmation);
  await expect(repository.importBackup(entry, confirmation, { overwrite: true }))
    .rejects.toMatchObject({ code: 'IMPORT_CONFIRMATION_INVALID' });
  deepStrictEqual(await allRecords(), before);
});

it('图片参数与确认时不同在事务外拒绝，同值副本可完成导入', async () => {
  const { state } = incoming();
  const entry = { state, images: { saveId, createdAt: state.createdAt, pictures: [], anchors: [], files: [] } };
  const { confirmation } = await repository.compareBackup(entry);
  const transactions = vi.spyOn(FakeDatabase.prototype, 'transaction');
  await expect(repository.importBackup({ state }, confirmation)).rejects.toMatchObject({ code: 'IMPORT_CONFIRMATION_INVALID' });
  await expect(repository.importBackup(entry, confirmation)).rejects.toMatchObject({ code: 'IMPORT_CONFIRMATION_INVALID' });
  expect(transactions).not.toHaveBeenCalled();

  const fresh = await repository.compareBackup(entry);
  await expect(repository.importBackupWithVersion(structuredClone(entry), fresh.confirmation)).resolves.toMatchObject({
    state, imageVersion: expect.any(String),
  });
  expect((await allRecords()).imageVersions).toEqual([{ key: saveId, value: expect.any(String) }]);
});

it('图片版本未变时仍比较文件数量和实际内容，备份副本可原样恢复', async () => {
  const state = await repository.create(game(saveId));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAJUlEQVR4nGMwd/GHo40TwuAIlzjDINRAjCJk8cGoYRAG60iMBwCD3jCQMEj40QAAAABJRU5ErkJggg==', 'base64');
  await repository.images.save(state, targetFor(state, 'player', state.protagonist.id)!, 'avatar', png);
  const [entry] = await repository.exportBackup([saveId]);
  const [file] = entry.images!.files;
  expect((await repository.compareBackup(entry)).kind).toBe('same');
  const different = { kind: 'overwrite', differences: { images: true, state: false, draft: false } };
  await put('imageFiles', { saveId, ...file, data: '本机文件已变' });
  expect(await repository.compareBackup(entry)).toMatchObject(different);
  await put('imageFiles', { saveId, ...file });
  await put('imageFiles', { saveId, ...file, id: 'extra' });
  const comparison = await repository.compareBackup(entry);
  expect(comparison).toMatchObject(different);
  await repository.importBackup(structuredClone(entry), comparison.confirmation, { overwrite: true });
  expect((await repository.exportBackup([saveId]))[0].images).toStrictEqual(entry.images);
});
