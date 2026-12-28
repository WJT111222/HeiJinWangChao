import { checkImageStores } from '../services/images/library';
import * as images from '../services/images/library';
import * as theaters from '../services/storage/theaters';
import { request, transaction } from '../services/storage/idb';
import { IDBDatabase as FakeDatabase, IDBFactory, IDBObjectStore, IDBTransaction as FakeTransaction } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTheaterStores, createTheaterVersionStore } from '../services/storage/theaters';
import { SaveRepository, saveDatabaseVersion } from '../services/storage/saveRepository';
import { legacyMoneyFixture } from './fixtures/legacyMoney';
import { game } from './fixtures/game';
import { saveKeyText, serializeRawSave } from '../services/storage/saveManagement';
import * as migrations from '../services/storage/migrations';

let factory: IDBFactory, repository: SaveRepository, database: IDBDatabase;
beforeEach(async () => {
  factory = new IDBFactory(); repository = await SaveRepository.open('unreadable', factory);
  database = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = factory.open('unreadable'); open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error);
  });
});
afterEach(() => { vi.restoreAllMocks(); database.close(); repository.close(); });
async function put(store: string, value: unknown, key?: IDBValidKey) {
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction(store, 'readwrite');
    tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error); tx.objectStore(store).put(value, key);
  });
}
async function all() {
  const result: Record<string, unknown[]> = {};
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction(['saves', 'drafts', 'turnReceipts'], 'readonly');
    tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error);
    for (const name of ['saves', 'drafts', 'turnReceipts']) {
      const read = tx.objectStore(name).getAll(); read.onsuccess = () => { result[name] = read.result; };
    }
  });
  return result;
}

describe('unreadable saves stay individually manageable', () => {
  it('distinct compound keys cannot share a display/React identity through punctuation in strings', () => {
    expect(saveKeyText(['a', 'b'])).not.toBe(saveKeyText(['a, string:b']));
    expect(saveKeyText([42])).not.toBe(saveKeyText(['42']));
    expect(saveKeyText([['nested', 'key']])).not.toBe(saveKeyText(['nested', 'key']));
  });
  it('lists two readable records and one unsupported record without mutating any data', async () => {
    await repository.create(game('save-a')); await repository.create(game('save-b'));
    await put('saves', { saveId: 'broken', title: '未支持版本', schemaVersion: 99, privateData: '原样保留' });
    const before = await all(), list = await repository.list();
    expect(list).toHaveLength(3);
    expect(list).toContainEqual(expect.objectContaining({ status: 'unreadable', storageKey: 'broken', title: '未支持版本' }));
    expect(list.filter(item => item.status === 'readable')).toHaveLength(2);
    expect(await repository.loadGame('save-a')).toMatchObject({ state: { saveId: 'save-a' } });
    expect(await repository.loadGame('save-b')).toMatchObject({ state: { saveId: 'save-b' } });
    expect(await all()).toEqual(before);
  });
  it('同一只读视图按物理键列出新旧及损坏档，按需投影控制行和附属版本', async () => {
    const current = game('current'), old = game('legacy');
    current.npcManagementRevision = 0;
    current.phone.momentEditVersion = 'moment-a';
    old.title = '旧档 · 重庆';
    delete old.openingCityId;
    const legacy = legacyMoneyFixture({ ...old, schemaVersion: 14 });
    await put('saves', legacy);
    await put('saves', broken);
    await put('saves', current);
    await put('saveControls', { saveId: 'current', instanceId: 'new', officialEdition: 'v3', undo: 'damaged' });
    await put('saveControls', { saveId: 'broken', instanceId: 'other', officialEdition: 'invalid' });
    await put('imageVersions', 'picture', 'current');
    await put('imageVersions', 1, 'legacy');
    await put('theaterVersions', 'stage', 'legacy');

    const transactions = vi.spyOn(FakeDatabase.prototype, 'transaction');
    const stores = vi.spyOn(FakeTransaction.prototype, 'objectStore');
    expect(await repository.list()).toStrictEqual([
      { status: 'unreadable', storageKey: 'broken', saveId: 'broken', title: broken.title },
      { status: 'readable', storageKey: 'current', saveId: 'current', title: current.title, revision: 0, turnNumber: 0,
        schemaVersion: 17, updatedAt: current.updatedAt, openingCityId: null, npcManagementRevision: 0,
        momentEditVersion: 'moment-a', instance: 'new', officialEdition: 'v3', imageVersion: 'picture' },
      { status: 'readable', storageKey: 'legacy', saveId: 'legacy', title: old.title, revision: 0, turnNumber: 0,
        schemaVersion: 17, updatedAt: old.updatedAt, openingCityId: 'chongqing', theaterVersion: 'stage' },
    ]);
    expect(transactions.mock.calls).toEqual([[['saves', 'saveControls', 'theaterVersions', 'imageVersions'], 'readonly']]);
    expect(stores.mock.calls.flat()).toEqual(['saves', 'saveControls', 'imageVersions', 'theaterVersions']);
    expect((await repository.exportRaw('legacy')).records.saves).toStrictEqual([{ key: 'legacy', value: legacy }]);
  });
  it('uses a generic title for malformed metadata, without hiding the physical key', async () => {
    await put('saves', { saveId: 42, title: { invalid: true }, updatedAt: 'not-a-date' });
    expect(await repository.list()).toEqual([expect.objectContaining({ status: 'unreadable', storageKey: 42, title: '未命名存档' })]);
  });
  it('database read errors remain errors, never empty or unreadable save cards', async () => {
    vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
    await expect(repository.list()).rejects.toThrow();
  });
  it('a damaged GameState keeps safe metadata and cannot be loaded or mutated normally', async () => {
    const raw = { ...game('broken'), economy: { cash: -50 }, title: '旧人生' };
    await put('saves', raw);
    expect(await repository.list()).toEqual([expect.objectContaining({ status: 'unreadable', saveId: 'broken', title: '旧人生' })]);
    await expect(repository.load('broken')).rejects.toThrow();
    await expect(repository.delete('broken', 0)).rejects.toThrow();
    expect((await all()).saves).toEqual([raw]);
  });
  it('listing unsupported test data marks its card unreadable without migration', async () => {
    const legacy = { ...game(), schemaVersion: 4 }; Reflect.deleteProperty(legacy, 'retiredEvents');
    await put('saves', legacy);
    expect(await repository.list()).toEqual([expect.objectContaining({ status: 'unreadable', saveId: 'save-a' })]);
    expect((await all()).saves).toEqual([legacy]);
  });
  it('unavailable database rejects instead of returning an empty list', async () => {
    repository.close(); await expect(repository.list()).rejects.toThrow();
    await expect(SaveRepository.open('denied', {} as IDBFactory)).rejects.toThrow();
  });
  it('a record-level parser exception is isolated, while new saves can still be created and played', async () => {
    await put('saves', broken); await repository.create(game());
    const original = migrations.migrateSave;
    vi.spyOn(migrations, 'migrateSave').mockImplementation(raw => {
      if ((raw as { saveId: string }).saveId === 'broken') throw new RangeError('damaged record');
      return original(raw);
    });
    expect((await repository.list()).map(item => item.status).sort()).toEqual(['readable', 'unreadable']);
    expect((await repository.loadGame('save-a')).state.saveId).toBe('save-a');
  });
});

const broken = { saveId: 'broken', title: '旧数据', schemaVersion: 99, original: { unknownField: [null, '原文\n下一行', 2] } };
const rawDraft = { saveId: 'broken', unexpected: true, turnId: '原始回合', story: { narrative: '【旁白】未验证的草稿' } };
const rawReceipts = [{ saveId: 'broken', turnId: 'turn-a', hash: 'old-hash' }, { saveId: 'broken', turnId: 'turn-b', newField: 42 }];
async function seedRaw() {
  await repository.create(game('save-a')); await repository.create(game('save-b'));
  await put('saves', broken); await put('drafts', rawDraft);
  for (const receipt of rawReceipts) await put('turnReceipts', receipt);
  await put('drafts', { saveId: 'save-b', protected: true });
  await put('turnReceipts', { saveId: 'save-b', turnId: 'turn-a', protected: true });
}

describe('raw export never validates or rewrites game data', () => {
  it('exports exact save, draft and all own receipts including unknown fields and versions', async () => {
    await seedRaw(); const before = await all();
    const migrate = vi.spyOn(migrations, 'migrateSave').mockImplementation(() => { throw Error('must not validate'); });
    const raw = await repository.exportRaw('broken'), json = JSON.parse(serializeRawSave(raw));
    expect(migrate).not.toHaveBeenCalled();
    expect(json).toEqual({ format: 'heijin-raw-save', version: 1, records: {
      saves: [{ key: 'broken', value: broken }], drafts: [{ key: 'broken', value: rawDraft }],
      turnReceipts: rawReceipts.map(value => ({ key: ['broken', value.turnId], value })),
      turnUndo: [], saveControls: [],
    } });
    expect(await all()).toEqual(before);
    raw.records.saves[0].value = null; expect(await all()).toEqual(before);
  });
  it('原始导出按物理键隔离撤回、控制和诊断记录，保留结构化键值', async () => {
    const date = new Date('2026-01-01'), other = date.toISOString();
    for (const saveId of [other, date]) {
      await put('saves', { ...broken, saveId });
      await put('turnUndo', { saveId, turnId: 'same', data: new Uint8Array([1, 2]) });
      await put('saveControls', { saveId, payload: undefined });
      await put('workflowInspection', { saveId }, saveId);
    }
    expect((await repository.list()).map(row => row.storageKey)).toStrictEqual([date, other]);
    const raw = await repository.exportRaw(date);
    expect(raw.records).toStrictEqual({
      saves: [{ key: date, value: { ...broken, saveId: date } }], drafts: [], turnReceipts: [],
      workflowInspection: [{ key: date, value: { saveId: date } }],
      turnUndo: [{ key: [date, 'same'], value: { saveId: date, turnId: 'same', data: new Uint8Array([1, 2]) } }],
      saveControls: [{ key: date, value: { saveId: date, payload: undefined } }],
    });
    expect(() => serializeRawSave(raw)).toThrow(expect.objectContaining({ code: 'RAW_EXPORT_FORMAT' }));
  });

  it.each(['list', 'exportRaw'] as const)('%s 最后一个请求成功后事务中止仍拒绝，不返回部分结果或重读', async method => {
    await seedRaw();
    const transactions = vi.spyOn(FakeDatabase.prototype, 'transaction');
    const original = IDBObjectStore.prototype.getAll;
    vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(function (this: IDBObjectStore, ...args) {
      const result = original.apply(this, args);
      if (this.name === (method === 'list' ? 'theaterVersions' : 'saveControls'))
        result.addEventListener('success', () => this.transaction.abort());
      return result;
    });
    await expect(method === 'list' ? repository.list() : repository.exportRaw('broken'))
      .rejects.toMatchObject({ code: 'TRANSACTION_ABORTED' });
    expect(transactions).toHaveBeenCalledTimes(1);
  });

  it('absent related records remain absent; a missing save fails explicitly', async () => {
    await put('saves', broken);
    expect((await repository.exportRaw('broken')).records).toMatchObject({ drafts: [], turnReceipts: [] });
    await expect(repository.exportRaw('missing')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(repository.exportRaw(undefined as unknown as IDBValidKey)).rejects.toMatchObject({ code: 'INVALID_KEY' });
  });
  it.each([new Date('2020-01-01'), new Map([['x', 1]]), Infinity, BigInt(12)])('cannot silently convert or discard non-JSON values (%s)', async value => {
    await put('saves', { ...broken, original: value }); const before = await all();
    const data = await repository.exportRaw('broken');
    expect(() => serializeRawSave(data)).toThrow('JSON 无法原样保存');
    expect(await all()).toEqual(before);
  });
  it('preserves existing draft undefined properties in explicit export metadata, without inventing null values', async () => {
    await put('saves', broken); await put('drafts', { ...rawDraft, variables: undefined, world: undefined });
    const before = await all(), data = JSON.parse(serializeRawSave(await repository.exportRaw('broken')));
    expect(data.records.drafts[0].value).toEqual(rawDraft);
    expect(data.undefinedFields).toEqual([
      ['records', 'drafts', 0, 'value', 'variables'], ['records', 'drafts', 0, 'value', 'world'],
    ]);
    expect(await all()).toEqual(before);
  });
  it('cyclic corruption explicitly fails JSON export, but still permits targeted deletion', async () => {
    const cyclic: Record<string, unknown> = { ...broken }; cyclic.self = cyclic;
    await put('saves', cyclic);
    const data = await repository.exportRaw('broken');
    expect(() => serializeRawSave(data)).toThrow('JSON 无法原样保存');
    await repository.deleteUnreadable('broken'); expect(await repository.list()).toEqual([]);
  });
  it('a failed read of any associated store fails the entire export without writes', async () => {
    await seedRaw(); const before = await all(), original = IDBObjectStore.prototype.getAll;
    vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === 'drafts') throw new DOMException('denied', 'SecurityError');
      return original.apply(this, args);
    });
    await expect(repository.exportRaw('broken')).rejects.toThrow(); vi.restoreAllMocks(); expect(await all()).toEqual(before);
  });
});

describe('targeted unreadable deletion stays atomic', () => {
  it('deletes only the chosen record and related draft/receipts, surviving database reopen', async () => {
    await seedRaw(); const before = await all(); await repository.deleteUnreadable('broken');
    const after = await all();
    for (const store of Object.keys(before)) expect(after[store]).toEqual(before[store].filter(value => (value as { saveId: string }).saveId !== 'broken'));
    repository.close(); repository = await SaveRepository.open('unreadable', factory);
    expect(await repository.list()).toHaveLength(2);
    await expect(repository.deleteUnreadable('broken')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it.each([42, ['invalid', 7], 'not a valid / GameState ID'])('uses the physical key even when not a domain ID (%s)', async key => {
    await repository.create(game()); await put('saves', { saveId: key }); await put('drafts', { saveId: key, original: true });
    await put('turnReceipts', { saveId: key, turnId: 'turn-z' });
    expect((await repository.exportRaw(key)).records.saves[0].key).toEqual(key);
    await repository.deleteUnreadable(key);
    expect(await all()).toEqual({ saves: [await repository.load('save-a')], drafts: [], turnReceipts: [] });
  });
  it('refuses deletion if a selected unreadable record has become readable before confirmation', async () => {
    await seedRaw(); await repository.list(); await put('saves', game('broken')); const before = await all();
    await expect(repository.deleteUnreadable('broken')).rejects.toMatchObject({ code: 'SAVE_READABLE' });
    expect(await all()).toEqual(before);
  });
  it.each(['drafts', 'turnReceipts', 'saves'])('failure at %s rolls back every delete', async name => {
    await seedRaw(); const before = await all(), original = IDBObjectStore.prototype.delete;
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
      const result = original.call(this, key); if (this.name === name) this.transaction.abort(); return result;
    });
    await expect(repository.deleteUnreadable('broken')).rejects.toThrow(); vi.restoreAllMocks(); expect(await all()).toEqual(before);
  });
  it('不可读删除末笔请求成功后中止，全部原始键值回滚且不发成功通知', async () => {
    await seedRaw();
    const saveId = broken.saveId;
    await put('turnUndo', { saveId, turnId: 'turn-a' });
    await put('saveControls', { saveId, epoch: 'old' });
    await put('workflowInspection', { original: true }, saveId);
    await put('oracleNotes', { saveId, note: '保留' });
    await put('phoneBookPosts', { text: '保留' }, [saveId, 'post']);
    await put('imageJobs', { saveId, id: 'job' });
    await put('imageVersions', 'picture', saveId);
    await put('theaterVersions', 'stage', saveId);
    const stores = Array.from(database.objectStoreNames);
    const snapshot = () => transaction(database, stores, 'readonly', tx =>
      Promise.all(stores.map(name => {
        const store = tx.objectStore(name);
        return Promise.all([request(store.getAllKeys()), request(store.getAll())]);
      })));
    const before = await snapshot();
    const theater = vi.spyOn(theaters, 'notifyTheaterChange');
    const image = vi.spyOn(images, 'notifyImages');
    const transactions = vi.spyOn(FakeDatabase.prototype, 'transaction');
    const remove = IDBObjectStore.prototype.delete;
    const events: string[] = [];
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
      const pending = remove.call(this, key);
      if (this.name === 'saves' && key === saveId) {
        this.transaction.addEventListener('abort', () => events.push('abort'));
        pending.addEventListener('success', () => {
          events.push('success');
          this.transaction.abort();
        });
      }
      return pending;
    });
    await expect(repository.deleteUnreadable(saveId)).rejects.toMatchObject({ code: 'TRANSACTION_ABORTED' });
    expect(events).toEqual(['success', 'abort']);
    expect(transactions).toHaveBeenCalledTimes(1);
    expect(theater).not.toHaveBeenCalled();
    expect(image).not.toHaveBeenCalled();
    expect(await snapshot()).toStrictEqual(before);
  });
  it('normal deletion retains its existing revision guard and also removes receipts', async () => {
    await repository.create(game()); await put('turnReceipts', { saveId: 'save-a', turnId: 'turn-a' });
    await expect(repository.delete('save-a', 1)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    expect((await all()).turnReceipts).toHaveLength(1); await repository.delete('save-a', 0);
    expect(await all()).toEqual({ saves: [], drafts: [], turnReceipts: [] });
  });
  it('never uses a misleading payload saveId instead of the actual IndexedDB primary key', async () => {
    // Damaged/foreign DB layout with out-of-line saves, using the same version: key identity
    // must remain authoritative even when an unreadable payload names a different save.
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = factory.open('out-of-line', saveDatabaseVersion);
      open.onupgradeneeded = () => {
        open.result.createObjectStore('saves'); open.result.createObjectStore('drafts', { keyPath: 'saveId' });
        open.result.createObjectStore('turnReceipts', { keyPath: ['saveId', 'turnId'] }).createIndex('saveId', 'saveId');
        open.result.createObjectStore('turnUndo', { keyPath: ['saveId', 'turnId'] }).createIndex('saveId', 'saveId');
        open.result.createObjectStore('saveControls', { keyPath: 'saveId' });
        open.result.createObjectStore('phoneBookPosts');
        open.result.createObjectStore('workflowInspection');
        open.result.createObjectStore('oracleNotes', { keyPath: 'saveId' });
        for (const name of ['historyMetadata', 'historyPayloads'])
          open.result.createObjectStore(name, { keyPath: ['saveId', 'id'] }).createIndex('saveId', 'saveId');
        checkImageStores(open.result, open.transaction!);
        createTheaterStores(open.result);
        createTheaterVersionStore(open.transaction!, false);
      };
      open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error);
    });
    const repo = await SaveRepository.open('out-of-line', factory);
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['saves', 'drafts', 'turnReceipts', 'historyMetadata', 'historyPayloads'], 'readwrite');
        tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error);
        tx.objectStore('saves').put(game('save-b'), 'bad-key'); tx.objectStore('saves').put(game('save-b'), 'save-b');
        for (const saveId of ['bad-key', 'save-b']) {
          tx.objectStore('drafts').put({ saveId }); tx.objectStore('turnReceipts').put({ saveId, turnId: 'turn-a' });
          // This damaged record has no collections; another save's collections must not block it.
          if (saveId === 'save-b') for (const name of ['historyMetadata', 'historyPayloads']) tx.objectStore(name).put({ saveId, id: 'history-a' });
        }
      });
      expect(await repo.list()).toContainEqual(expect.objectContaining({ status: 'unreadable', storageKey: 'bad-key', saveId: 'save-b' }));
      const protectedData = await repo.exportRaw('save-b'), data = await repo.exportRaw('bad-key');
      expect(data.records.drafts[0].key).toBe('bad-key');
      expect(data.records.turnReceipts[0].key).toEqual(['bad-key', 'turn-a']);
      // A collection tied to the actual bad key blocks deletion even when the payload names save-b.
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('historyPayloads', 'readwrite');
        tx.objectStore('historyPayloads').put({ saveId: 'bad-key', id: 'orphan', payload: new Uint8Array([31, 139]).buffer });
        tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error);
      });
      await expect(repo.deleteUnreadable('bad-key')).rejects.toMatchObject({ code: 'HISTORY_RECOVERY_REQUIRED' });
      expect(await repo.exportRaw('bad-key')).toEqual(data); expect(await repo.exportRaw('save-b')).toEqual(protectedData);
      // Remove only the test-injected orphan to exercise the existing no-collection deletion path.
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('historyPayloads', 'readwrite'); tx.objectStore('historyPayloads').delete(['bad-key', 'orphan']);
        tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error);
      });
      await repo.deleteUnreadable('bad-key'); expect(await repo.exportRaw('save-b')).toEqual(protectedData);
      for (const name of ['historyMetadata', 'historyPayloads']) {
        const retained = await new Promise<unknown[]>(resolve => {
          const read = db.transaction(name).objectStore(name).getAll(); read.onsuccess = () => resolve(read.result);
        });
        expect(retained).toEqual([{ saveId: 'save-b', id: 'history-a' }]);
      }
      expect(await repo.list()).toHaveLength(1);
    } finally { repo.close(); db.close(); }
  });
});
