import { IDBDatabase as FakeDatabase, IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as images from '../services/images/library';
import { request, transaction } from '../services/storage/idb';
import { readStoredState } from '../services/storage/saveLifecycle';
import { SaveRepository } from '../services/storage/saveRepository';
import * as theaters from '../services/storage/theaters';
import { WorldbookLibrary } from '../services/storage/worldbookLibrary';
import { game } from './fixtures/game';

const name = 'save-lifecycle';
let factory: IDBFactory;
let repo: SaveRepository;
let db: IDBDatabase;
beforeEach(async () => {
  factory = new IDBFactory();
  vi.stubGlobal('indexedDB', factory);
  repo = await SaveRepository.open(name, factory);
  db = await request(factory.open(name));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  db.close();
  repo.close();
});

it('两个连接并发创建同键，只提交获胜存档及其世界书选择', async () => {
  const other = await SaveRepository.open(name, factory);
  try {
    await expect(repo.create({ ...game(), revision: 1 })).rejects.toMatchObject({ code: 'INITIAL_VERSION' });
    const outcomes = await Promise.allSettled([
      repo.create({ ...game(), title: '默认' }),
      other.create({ ...game(), title: '指定' }, 'v3'),
    ]);
    expect(outcomes.filter(o => o.status === 'rejected')).toMatchObject([{ reason: { code: 'DUPLICATE_SAVE' } }]);
    const winner = await other.load('save-a');
    expect(outcomes.filter(o => o.status === 'fulfilled')).toEqual([{ status: 'fulfilled', value: winner }]);
    const { records } = await repo.exportRaw('save-a');
    if (winner.title === '默认') expect(records.saveControls).toEqual([]);
    else expect(records.saveControls).toMatchObject([{ value: { officialEdition: 'v3' } }]);
  } finally { other.close(); }
});

it('显式版控制记录写请求成功后中止，正式记录与控制记录一起回滚', async () => {
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    const pending = put.apply(this, args);
    if (this.name === 'saveControls') pending.addEventListener('success', () => this.transaction.abort());
    return pending;
  });
  await expect(repo.create(game(), 'v3')).rejects.toMatchObject({ code: 'TRANSACTION_ABORTED' });
  for (const store of ['saves', 'saveControls'])
    expect(await transaction(db, [store], 'readonly', tx => request(tx.objectStore(store).count()))).toBe(0);
});

it.each(['load', 'loadGame'] as const)('%s 只开一笔只读事务，最后一个请求成功仍等待提交', async method => {
  await repo.create(game());
  const stores = method === 'load' ? ['saves'] : ['saves', 'drafts', 'saveControls'];
  const transactions = vi.spyOn(FakeDatabase.prototype, 'transaction');
  const get = IDBObjectStore.prototype.get;
  vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (this: IDBObjectStore, ...args) {
    const pending = get.apply(this, args);
    if (this.name === stores.at(-1)) pending.addEventListener('success', () => this.transaction.abort());
    return pending;
  });
  await expect(repo[method]('save-a')).rejects.toMatchObject({ code: 'TRANSACTION_ABORTED' });
  expect(transactions.mock.calls).toEqual([[stores, 'readonly']]);
});

it.each(['theaterIndex', 'theaterBodies', 'imageFiles', 'imageCollections'])(
  '原始导出后仍保护不可读档的孤立 %s', async store => {
    const orphan = { saveId: 'broken', id: 'orphan' };
    await transaction(db, ['saves', store], 'readwrite', async tx => {
      await request(tx.objectStore('saves').put({ saveId: 'broken', schemaVersion: 999 }));
      await request(tx.objectStore(store).put(orphan, store === 'imageCollections' ? 'broken' : undefined));
    });
    const before = await repo.exportRaw('broken');
    await expect(repo.deleteUnreadable('broken')).rejects.toMatchObject({
      code: store.startsWith('theater') ? 'THEATER_RECOVERY_REQUIRED' : 'IMAGE_RECOVERY_REQUIRED',
    });
    expect(await repo.exportRaw('broken')).toStrictEqual(before);
    expect(await transaction(db, [store], 'readonly', tx => request(tx.objectStore(store).getAll()))).toEqual([orphan]);
  });

it('删除末笔请求成功后取消，全部关联记录回滚且不通知，随后只清理目标档', async () => {
  const names = Array.from(db.objectStoreNames);
  const dump = () => transaction(db, names, 'readonly', tx =>
    Promise.all(names.map(store => request(tx.objectStore(store).getAll()))));
  for (const saveId of ['save-a', 'save-b']) {
    await repo.create(game(saveId), 'v3');
    await transaction(db, names, 'readwrite', async tx => {
      for (const store of names) {
        if (store === 'saves' || store === 'saveControls') continue;
        const target = tx.objectStore(store);
        const key = store === 'phoneBookPosts' ? [saveId, 'post'] : saveId;
        await request(target.put({ saveId, id: 'same', turnId: 'same' }, target.keyPath ? undefined : key));
      }
    });
  }
  const before = await dump();
  const theater = vi.spyOn(theaters, 'notifyTheaterChange');
  const image = vi.spyOn(images, 'notifyImages');
  vi.spyOn(WorldbookLibrary.prototype, 'worldviewKeys').mockResolvedValue([['save-a', name, 'old']]);
  const cleanup = vi.spyOn(WorldbookLibrary.prototype, 'forgetWorldviewKeys').mockResolvedValue(undefined);
  const cancel = new AbortController();
  const remove = IDBObjectStore.prototype.delete;
  const fault = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
    const pending = remove.call(this, key);
    if (this.name === 'saves') pending.addEventListener('success', () => cancel.abort());
    return pending;
  });
  await expect(repo.delete('save-a', 0, null, 0, cancel.signal)).rejects.toMatchObject({ code: 'TRANSACTION_ABORTED' });
  fault.mockRestore();
  expect(await dump()).toStrictEqual(before);
  expect(theater).not.toHaveBeenCalled();
  expect(image).not.toHaveBeenCalled();
  expect(cleanup).not.toHaveBeenCalled();
  await repo.delete('save-a', 0);
  expect(await dump()).toStrictEqual(before.map(rows => rows.filter(row => row.saveId === 'save-b')));
  expect(theater).toHaveBeenCalledTimes(1);
  expect(image).toHaveBeenCalledExactlyOnceWith(images.imageTimelineChange);
});

it('主库提交后依序通知；延迟的世界观清理只使用删除前观察到的键', async () => {
  await repo.create(game());
  const order: string[] = [];
  const old = ['save-a', name, 'old'];
  const fresh = ['save-a', name, 'new'];
  const keys = vi.spyOn(WorldbookLibrary.prototype, 'worldviewKeys').mockImplementationOnce(async () => {
    order.push('keys');
    return [old];
  }).mockResolvedValue([fresh]);
  const remove = IDBObjectStore.prototype.delete;
  vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
    if (this.name === 'saves') {
      order.push('delete');
      this.transaction.addEventListener('complete', () => order.push('commit'));
    }
    return remove.call(this, key);
  });
  vi.spyOn(theaters, 'notifyTheaterChange').mockImplementation(() => { order.push('theater'); });
  vi.spyOn(images, 'notifyImages').mockImplementation(() => { order.push('images'); });
  const cleanup = vi.spyOn(WorldbookLibrary.prototype, 'forgetWorldviewKeys').mockImplementation(async () => {
    await repo.create({ ...game(), title: '同键新档' });
    order.push('cleanup');
    throw new Error('附属库清理失败');
  });
  await repo.delete('save-a', 0);
  expect(keys).toHaveBeenCalledExactlyOnceWith('save-a', name);
  expect(cleanup).toHaveBeenCalledExactlyOnceWith([old]);
  expect(order).toEqual(['keys', 'delete', 'commit', 'theater', 'images', 'cleanup']);
  expect((await repo.loadGame('save-a')).state.title).toBe('同键新档');
});

it('readStoredState 沿用传入事务，旧档投影的回写随调用方一起回滚', async () => {
  const old = game();
  old.title = '旧档 · 重庆';
  delete old.openingCityId;
  await transaction(db, ['saves'], 'readwrite', tx => request(tx.objectStore('saves').put(old)));
  const projected = await repo.load(old.saveId);
  expect(projected.openingCityId).toBe('chongqing');
  const raw = () => transaction(db, ['saves'], 'readonly', tx => request(tx.objectStore('saves').get(old.saveId)));
  expect(await raw()).toStrictEqual(old);
  const failed = new Error('后续写入失败');
  await expect(transaction(db, ['saves'], 'readwrite', async tx => {
    expect(await readStoredState(tx, old.saveId)).toEqual(projected);
    expect(await request(tx.objectStore('saves').get(old.saveId))).toEqual(projected);
    throw failed;
  })).rejects.toBe(failed);
  expect(await raw()).toStrictEqual(old);
});
