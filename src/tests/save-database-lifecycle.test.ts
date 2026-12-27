import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { request } from '../services/storage/idb';
import { openSaveDatabaseConnection } from '../services/storage/saveDatabaseConnection';
import { SaveRepository, saveDatabaseVersion } from '../services/storage/saveRepository';
import { game } from './fixtures/game';
import { storageHistory } from './fixtures/storageHistory';

it('首次创建正式库保留 V21 全部结构，同版本重开不升级且原始记录不变', async () => {
  const factory = new IDBFactory();
  const open = factory.open.bind(factory);
  const upgrades: number[] = [];
  factory.open = (...args) => {
    const op = open(...args);
    op.addEventListener('upgradeneeded', event => upgrades.push(event.oldVersion));
    return op;
  };
  const first = await SaveRepository.open(undefined, factory);
  const state = await first.create(game());
  first.close();
  expect(first.upgradedFrom).toBeUndefined();
  expect(await factory.databases()).toEqual([{ name: 'heijinwangchao', version: 22 }]);

  const current = await SaveRepository.open(undefined, factory);
  const db = await request(open('heijinwangchao'));
  try {
    expect(current.upgradedFrom).toBeUndefined();
    expect(upgrades).toEqual([0]);
    const previous = storageHistory.find(item => item.kind === 'saves' && item.version === 21)!;
    const tx = db.transaction([...db.objectStoreNames]);
    expect([...db.objectStoreNames].map(name => {
      const store = tx.objectStore(name);
      const indexes = [...store.indexNames].map(key => {
        const { name, keyPath, unique, multiEntry } = store.index(key);
        return { name, keyPath, unique, multiEntry };
      });
      return { name, keyPath: store.keyPath, autoIncrement: store.autoIncrement, indexes };
    })).toEqual(previous.stores.map(({ name, keyPath, autoIncrement, indexes }) => ({ name, keyPath, autoIncrement, indexes })));
    expect(await request(tx.objectStore('saves').get(state.saveId))).toEqual(state);
    expect(await current.load(state.saveId)).toEqual(state);
  } finally {
    db.close();
    current.close();
  }
});

it('versionchange 先关闭仓库连接再通知一次，主动关闭的连接不再通知', async () => {
  const factory = new IDBFactory();
  const name = 'superseded';
  const closed = vi.fn();
  (await SaveRepository.open(name, factory, closed)).close();
  const open = vi.spyOn(factory, 'open');
  const superseded = vi.fn(() => {
    try { connection.transaction('saves'); } catch (error) { return error; }
  });
  const repo = await SaveRepository.open(name, factory, superseded);
  const connection: IDBDatabase = open.mock.results[0].value.result;
  const newer = await request(factory.open(name, saveDatabaseVersion + 1));
  newer.close();
  expect(closed).not.toHaveBeenCalled();
  expect(superseded).toHaveBeenCalledTimes(1);
  expect(superseded.mock.results[0].value).toMatchObject({ name: 'InvalidStateError' });
  await expect(repo.list()).rejects.toMatchObject({ name: 'InvalidStateError' });
});

it('同版本库在打开成功后发现图片结构异常，释放连接且不报告升级失败', async () => {
  const factory = new IDBFactory();
  const name = 'current-malformed';
  (await request(factory.open(name, saveDatabaseVersion))).close();
  const failed = vi.fn();
  const superseded = vi.fn();
  await expect(SaveRepository.open(name, factory, superseded, failed)).rejects.toMatchObject({ code: 'STORAGE_SCHEMA' });
  expect(failed).not.toHaveBeenCalled();
  (await request(factory.open(name, saveDatabaseVersion + 1))).close();
  expect(superseded).not.toHaveBeenCalled();
});

it('交付连接时构造失败，原样传播错误并关闭已打开的连接', async () => {
  const factory = new IDBFactory();
  const failure = new Error('constructor failed');
  let connection: IDBDatabase;
  await expect(openSaveDatabaseConnection('handoff', factory, db => {
    connection = db;
    throw failure;
  })).rejects.toBe(failure);
  expect(() => connection.transaction('saves')).toThrow(expect.objectContaining({ name: 'InvalidStateError' }));
});
