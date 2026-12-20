import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { savedConfig } from '../services/images/config';
import { request } from '../services/storage/idb';
import { SaveRepository, saveDatabaseVersion } from '../services/storage/saveRepository';
import { LibraryReader } from '../services/worldbook/libraryReader';
import { WORLDBOOK_LIBRARY_VERSION, WorldbookLibrary } from '../services/storage/worldbookLibrary';
import { installHistoricalDatabase, storageHistory, worldbookBaseline, type HistoricalDatabase } from './fixtures/storageHistory';
import pairedLibraryV21 from './fixtures/worldbook-v5-local-time.json' with { type: 'json' };
import { parseBackup, serializeBackup } from '../services/storage/backup';

const beforeLocalTime = pairedLibraryV21 as HistoricalDatabase;

it('covers every recorded historical structure version in the captured database history', () => {
  expect([...new Set(storageHistory.filter(item => item.kind === 'saves').map(item => item.version))])
    .toEqual(Array.from({ length: saveDatabaseVersion - 1 }, (_, i) => i + 1));
  expect(storageHistory.filter(item => item.kind === 'worldbook').map(item => item.version))
    .toEqual(Array.from({ length: WORLDBOOK_LIBRARY_VERSION - 1 }, (_, i) => i + 1));
});

it.each(storageHistory.filter(item => item.kind === 'saves'))('upgrades save storage $label and retains historical data', async fixture => {
  const factory = new IDBFactory();
  await installHistoricalDatabase(fixture, factory);
  const repo = await SaveRepository.open(fixture.name, factory);
  try {
    const db = await request(factory.open(fixture.name));
    try {
      expect(db.version).toBe(saveDatabaseVersion);
      expect(db.objectStoreNames.contains('workflowInspection')).toBe(true);
      const sources = fixture.stores;
      const tx = db.transaction(sources.map(store => store.name));
      if ([15, 16, 17, 18, 19, 20, 21].includes(fixture.version)) {
        expect([...db.objectStoreNames]).toEqual(sources.map(store => store.name));
        for (const source of sources) {
          const store = tx.objectStore(source.name);
          expect(store.keyPath).toEqual(source.keyPath);
          expect(store.autoIncrement).toBe(source.autoIncrement);
          expect([...store.indexNames].map(name => {
            const { keyPath, unique, multiEntry } = store.index(name);
            return { name, keyPath, unique, multiEntry };
          })).toEqual(source.indexes);
        }
      }
      await Promise.all(sources.flatMap(store => store.rows.map(async row => {
        const { value } = row;
        // The early Meowssiah preview kept oracleNote embedded. V12 moved it to its own store.
        const current = await request(tx.objectStore(store.name).get(row.key));
        if (store.name === 'saveControls' && typeof value === 'object' && value && 'oracleNote' in value) {
          const { oracleNote, ...control } = value;
          expect(current).toEqual(control);
          expect((await repo.readOracleNote('save-a')).note).toEqual(oracleNote);
        } else {
          expect(current).toEqual(value);
        }
      })));
      if (fixture.version === 6) {
        const version = await request(db.transaction('theaterVersions').objectStore('theaterVersions').get('save-a'));
        expect(version).toEqual(expect.any(String));
      }
    } finally { db.close(); }
    // Physical schema upgrade and save-document migration have separate contracts.
    const legacySave = fixture.stores.find(store => store.name === 'saves')!.rows[0].value as { schemaVersion: number };
    if (legacySave.schemaVersion < 10) {
      expect(await repo.list()).toMatchObject([{ status: 'unreadable', saveId: 'save-a' }]);
      await expect(repo.load('save-a')).rejects.toMatchObject({ code: 'UNSUPPORTED_VERSION' });
    } else {
      expect(await repo.load('save-a')).toMatchObject({ saveId: 'save-a', title: '测试存档' });
    }
  } finally { repo.close(); }
});

it.each([
  { version: 15, label: 'saves-8bd6bc19', expected: { protagonist: { talentId: 'golden_edict' } } },
  { version: 16, label: 'saves-82d204d4', expected: {
    protagonist: { customTalent: { name: '观微' } }, haremGenderPreference: 'any',
    harem: { members: { partner: { identityKey: 'identity-partner', changes: [{ from: null, to: 100 }] } } },
  } },
  { version: 17, label: 'saves-8f7c454d', expected: {
    relationshipMode: 'pureLove', haremGenderPreference: 'any',
    pureLove: { diaries: [{ id: 'initial-diary', npcId: 'partner', identityKey: 'identity-partner',
      turnId: 'initial-save-a', at: '2026-10-18T00:01:00.000Z', body: '  早晨的书店很安静。\n\n我捧着书，坐了一会儿。\n' }] },
  } },
  { version: 19, label: 'saves-a4ab99fa', expected: {
    openingCityId: 'cn-810000', openingCityProfile: { name: '香港', region: '特别行政区', intro: '在维港附近长大。' },
    protagonist: { locationId: 'chongqing' },
  } },
  { version: 20, label: 'saves-059a1564', expected: {
    openingCityId: 'geo-gn-1850147', openingCityProfile: { name: 'Tokyo', geography: { country: { code: 'JP' } } },
    protagonist: { locationId: 'chongqing' },
  } },
  { version: 21, label: 'saves-95190731', expected: {
    openingCityId: 'geo-gn-1850147', openingCityProfile: { name: 'Tokyo', geography: { timeZone: 'Asia/Tokyo' } },
    protagonist: { locationId: 'chongqing' },
    timeline: [
      { chronicle: { time: { precision: 'instant', at: '1988-06-01T00:30:00+08:00' } } },
      { chronicle: { time: { precision: 'season', year: 1988, season: 'summer' } } },
    ],
  } },
])('V$version 升级后旧连接不能再写或重连，开局资料、情感档案、待发送行动、历史与撤回仍可用', async ({ version, label, expected }) => {
  const fixture = storageHistory.find(item => item.label === label)!;
  const factory = new IDBFactory();
  await installHistoricalDatabase(fixture, factory);
  const legacy = await request(factory.open(fixture.name, version));
  const changes: (number | null)[] = [];
  legacy.onversionchange = event => { changes.push(event.newVersion); legacy.close(); };
  const repo = await SaveRepository.open(fixture.name, factory);
  try {
    expect(repo.upgradedFrom).toBe(version);
    expect(changes).toEqual([saveDatabaseVersion]);
    expect(() => legacy.transaction('saves', 'readwrite')).toThrow(expect.objectContaining({ name: 'InvalidStateError' }));
    await expect(request(factory.open(fixture.name, version))).rejects.toMatchObject({ name: 'VersionError' });

    const { state, draft } = await repo.loadGame('save-a');
    expect(state).toMatchObject({ schemaVersion: 17, turnNumber: 2, ...expected });
    expect(draft?.userInput).toBe('核对早间日程');
    const { nodes } = await repo.history.list('save-a');
    expect(nodes).toMatchObject([{ kind: 'automatic', turnNumber: 1 }]);
    const preview = await repo.history.preview('save-a', nodes[0]);
    expect(preview.state).toMatchObject(expected);
    repo.history.release(preview.confirmation);
    const restored = await repo.undoTurn({
      saveId: 'save-a', expectedRevision: state.revision, expectedDraft: draft, operationId: 'upgrade-undo',
    });
    expect(restored.input).toBe('翻阅档案');
    expect(restored.state).toMatchObject({ turnNumber: 1, ...expected });
    for (const saved of [state, preview.state, restored.state]) {
      expect(saved).not.toHaveProperty('timeZone');
      if (version === 17) {
        const love = saved.pureLove!;
        expect(saved).not.toHaveProperty('harem');
        expect(love).not.toHaveProperty('autoDiary');
        expect(love.activeSegmentId).toBe(love.diaries[0].segmentId);
        expect(love.segments[love.diaries[0].segmentId]).toMatchObject({
          origin: 'manual', status: 'unconfirmed', npcId: 'partner', identityKey: 'identity-partner',
        });
      } else {
        expect(saved).not.toHaveProperty('relationshipMode');
        expect(saved).not.toHaveProperty('pureLove');
      }
    }
  } finally { repo.close(); }
});

it.each([19, 20, 21])('V%i 原库结构异常时中止升级，物理版本、存档、草稿、回执和撤回链不变', async version => {
  const fixture = structuredClone(storageHistory.find(item => item.kind === 'saves' && item.version === version)!);
  const jobs = fixture.stores.find(store => store.name === 'imageJobs')!;
  jobs.indexes = jobs.indexes.filter(index => index.name !== 'subject');
  const factory = new IDBFactory();
  await installHistoricalDatabase(fixture, factory);
  await expect(SaveRepository.open(fixture.name, factory)).rejects.toMatchObject({ code: 'STORAGE_SCHEMA' });
  const db = await request(factory.open(fixture.name, fixture.version));
  try {
    expect(db.version).toBe(version);
    const tx = db.transaction(fixture.stores.map(store => store.name));
    await Promise.all(fixture.stores.map(async ({ name, rows }) => {
      expect(await request(tx.objectStore(name).getAll())).toEqual(rows.map(row => row.value));
    }));
  } finally { db.close(); }
});

it.each([...storageHistory.filter(item => item.kind === 'worldbook'), worldbookBaseline, beforeLocalTime])('opens worldbook storage $label and keeps its installed release', async fixture => {
  const factory = new IDBFactory();
  await installHistoricalDatabase(fixture, factory);
  const reader = new LibraryReader({ name: fixture.name, factory });
  const [bookId, versionId] = fixture.stores.find((store) => store.name === 'releases')!.rows[0].key as string[];
  const previous = await reader.read(bookId, versionId);
  expect(previous).toMatchObject({ ok: true, release: { bookId, versionId } });
  const opened = await WorldbookLibrary.open({ name: fixture.name, factory });
  expect(opened.ok).toBe(true);
  if (!opened.ok) return;
  try {
    expect(await reader.read(bookId, versionId)).toEqual(previous);
    reader.close();
    expect(await opened.library.listBooks()).toMatchObject({ ok: true, books: [{ title: '历史书库' }] });
    const db = await request(factory.open(fixture.name));
    try {
      expect(db.version).toBe(5);
      const tx = db.transaction(fixture.stores.map((store) => store.name));
      await Promise.all(
        fixture.stores.flatMap((store) =>
          store.rows.map(async (row) => {
            expect(await request(tx.objectStore(store.name).get(row.key))).toEqual(row.value);
          })
        )
      );
    } finally {
      db.close();
    }
  } finally {
    opened.library.close();
  }
});

it('V20 国际旧档沿用 V2，切版后 V5 玩家主书、当前停用槽和原 Story 的官方来源各自保留', async () => {
  const fixture = storageHistory.find(item => item.label === 'saves-059a1564')!;
  const factory = new IDBFactory();
  await installHistoricalDatabase(fixture, factory);
  await installHistoricalDatabase(worldbookBaseline, factory);
  const repo = await SaveRepository.open(fixture.name, factory);
  vi.stubGlobal('indexedDB', factory);
  try {
    const { draft, instance } = await repo.loadGame('save-a');
    expect(await repo.readOfficialEdition('save-a', instance)).toBe('v2');
    const frozen = await repo.prepareWorldview(draft!, true);
    const historical = worldbookBaseline.stores.find(store => store.name === 'turnWorldviews')!.rows[0];
    expect(frozen.worldview).toStrictEqual(historical.value);
    expect(frozen.worldviewHash).toBe('0ecf69cca91e3d06b4f561ce68c2ddd42d1b7ba199162ed91f46c1f9154fdf0d');
    const [book] = frozen.worldview.books;
    expect(frozen.worldview.slots).toEqual([book.bookId, true]);
    await repo.setOfficialEdition('save-a', instance, 'v2', 'v3');
    expect(await repo.prepareWorldview(draft!, true)).toEqual(frozen);
    const fresh = await repo.prepareWorldview(draft!, false);
    expect(fresh.worldview).toStrictEqual({
      edition: 'v3', books: [book], slots: [book.bookId, null],
      official: { 'worldbooks.heijin.worldview': false, 'worldbooks.heijin.modern_underworld': false },
    });
    expect(await repo.prepareWorldview(draft!, true)).toEqual(frozen);
  } finally { repo.close(); vi.unstubAllGlobals(); }
});

it('V21 的东京旧档保留原时钟、历史、待结算草稿、V3 冻结来源和 V2 偏好，仍导出 V9 备份', async () => {
  const fixture = storageHistory.find(item => item.label === 'saves-95190731')!;
  const factory = new IDBFactory();
  await installHistoricalDatabase(fixture, factory);
  await installHistoricalDatabase(beforeLocalTime, factory);
  vi.stubGlobal('indexedDB', factory);
  const repo = await SaveRepository.open(fixture.name, factory);
  try {
    const { state, draft, instance } = await repo.loadGame('save-a');
    expect(state).toEqual(fixture.stores.find(store => store.name === 'saves')!.rows[0].value);
    expect(draft).toEqual(fixture.stores.find(store => store.name === 'drafts')!.rows[0].value);
    expect(await repo.readOfficialEdition('save-a', instance)).toBe('v2');
    const frozen = await repo.prepareWorldview(draft!, true);
    expect(frozen.worldview).toStrictEqual(beforeLocalTime.stores.find(store => store.name === 'turnWorldviews')!.rows[0].value);
    expect(frozen.worldviewHash).toBe('b8f5c36c709b533eec35cb4e2e799e35662d032177e7c54834013852fb6f7c4c');
    const text = await serializeBackup(await repo.exportBackup(['save-a']), 'test');
    expect(JSON.parse(text).version).toBe(9);
    expect((await parseBackup(text)).entries).toMatchObject([{ ok: true, state, draft, officialEdition: 'v2' }]);
  } finally { repo.close(); vi.unstubAllGlobals(); }
});

it('reads preferences written by the original image preferences writer', async () => {
  const fixture = storageHistory.find(item => item.kind === 'images')!;
  const factory = new IDBFactory();
  await installHistoricalDatabase(fixture, factory);
  vi.stubGlobal('indexedDB', factory);
  try {
    const config = await savedConfig();
    expect(config.value.enabled).toBe(true);
  } finally { vi.unstubAllGlobals(); }
});
