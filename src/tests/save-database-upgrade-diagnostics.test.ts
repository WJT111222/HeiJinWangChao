import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { request, transaction } from '../services/storage/idb';
import { SaveRepository, saveDatabaseVersion } from '../services/storage/saveRepository';
import { readControl, writeControl } from '../services/storage/turnUndo';
import { installHistoricalDatabase, storageHistory } from './fixtures/storageHistory';

it('captures a synchronous schema exception separately from the resulting open AbortError', async () => {
  const factory = new IDBFactory();
  const progress = vi.fn();
  const createIndex = IDBObjectStore.prototype.createIndex;
  const injected = vi.spyOn(IDBObjectStore.prototype, 'createIndex').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'imageJobs' && args[0] === 'subject') throw new TypeError('test index creation failed');
    return createIndex.apply(this, args);
  });
  try {
    await expect(SaveRepository.open('sync-error', factory, undefined, progress)).rejects.toMatchObject({ name: 'AbortError' });
    expect(progress).toHaveBeenCalledWith(expect.objectContaining({
      oldVersion: 0, newVersion: saveDatabaseVersion, lastStep: 'imageJobs.subject · 检查或创建索引',
      transactionError: null, exception: { name: 'TypeError', message: 'test index creation failed' },
      openError: expect.objectContaining({ name: 'AbortError' }),
    }));
  } finally { injected.mockRestore(); }
});

it('captures the error from an upgrade transaction whose asynchronous request failed', async () => {
  const factory = new IDBFactory();
  const name = 'tx-error';
  const old = factory.open(name, 1);
  old.onupgradeneeded = () => {
    old.result.createObjectStore('saves', { keyPath: 'saveId' }).add({ saveId: 'duplicate' });
  };
  (await request(old)).close();
  const open = factory.open.bind(factory);
  factory.open = (...args) => {
    const operation = open(...args);
    operation.addEventListener('upgradeneeded', () => operation.transaction!.objectStore('saves').add({ saveId: 'duplicate' }));
    return operation;
  };
  const progress = vi.fn();
  await expect(SaveRepository.open(name, factory, undefined, progress)).rejects.toMatchObject({ name: 'AbortError' });
  expect(progress).toHaveBeenCalledWith(expect.objectContaining({
    oldVersion: 1, newVersion: saveDatabaseVersion,
    transactionError: expect.objectContaining({ name: 'ConstraintError', message: expect.any(String) }),
    requestError: expect.objectContaining({ name: 'ConstraintError', message: expect.any(String) }),
    openError: expect.objectContaining({ name: 'AbortError' }),
  }));
  const db = await request(factory.open(name));
  expect(db.version).toBe(1);
  db.close();
});

it('keeps an unknown embedded legacy note without preventing the database upgrade', async () => {
  const fixture = structuredClone(storageHistory.find(item => item.label === 'saves-234641d2')!);
  const { rows } = fixture.stores.find(store => store.name === 'saveControls')!;
  const control = rows[0].value as Record<string, unknown>;
  const validNote = control.oracleNote;
  control.oracleNote = { format: 'unknown', text: '仍可从旧记录恢复' };
  rows.push(
    { key: 'save-b', value: { ...control, saveId: 'save-b', oracleNote: validNote } },
    { key: 7, value: { ...control, saveId: 7, oracleNote: validNote } },
  );
  const factory = new IDBFactory();
  await installHistoricalDatabase(fixture, factory);
  const repo = await SaveRepository.open(fixture.name, factory);
  try {
    expect(await repo.load('save-a')).toMatchObject({ saveId: 'save-a', title: '测试存档' });
    expect((await repo.readOracleNote('save-a')).note).toBeNull();
    const db = await request(factory.open(fixture.name));
    try {
      expect(await request(db.transaction('oracleNotes').objectStore('oracleNotes').get('save-b'))).toMatchObject({ note: validNote });
      expect(await request(db.transaction('saveControls').objectStore('saveControls').get('save-a'))).toEqual(control);
      expect(await request(db.transaction('saveControls').objectStore('saveControls').get(7))).toEqual(rows[2].value);
      await transaction(db, ['saveControls'], 'readwrite', async tx => {
        const current = await readControl(tx, 'save-a');
        await writeControl(tx, { ...current!, input: '正常写入' });
      });
      expect(await request(db.transaction('saveControls').objectStore('saveControls').get('save-a')))
        .toEqual({ ...control, input: '正常写入' });
    } finally { db.close(); }
  } finally { repo.close(); }
});
