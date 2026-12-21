import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { configureTurnStages } from '../domain/drafts';
import { confirmedClock } from '../domain/travelTime';
import { backupSummary, parseBackup, serializeBackup } from '../services/storage/backup';
import { SaveRepository } from '../services/storage/saveRepository';
import { game } from './fixtures/game';
import { historyState } from './fixtures/history';
import { chronicle, historyEntry } from './fixtures/historyV2';
import { worldDraft } from './fixtures/world';

const timeZone = 'America/Los_Angeles';
const worldClock = '2026-12-20T10:00:00-08:00';
const departure = '2026-12-20T14:00:00+08:00';

it('未使用新契约的节点仍可导出 V1 或 V9，独立的地点和章节时区使用 V10', async () => {
  const state = historyState(1);
  const entry = { state, summary: backupSummary(state) };
  expect(JSON.parse(await serializeBackup([entry], 'test')).version).toBe(1);
  expect(JSON.parse(await serializeBackup([{ ...entry, officialEdition: 'v3' }], 'test')).version).toBe(9);
  state.locations.la = { id: 'la', name: '洛杉矶', timeZone };
  expect(JSON.parse(await serializeBackup([entry], 'test')).version).toBe(10);
  delete state.locations.la.timeZone;
  state.journal[0].scene = { locationId: 'la', timeZone, worldClock };
  expect(JSON.parse(await serializeBackup([entry], 'test')).version).toBe(10);
});

it.each([true, false])('只有未提交抵达的旧档也用 V10 保护草稿，当前候选启用 %s', async active => {
  const state = game();
  state.worldClock = departure;
  state.locations.la = { id: 'la', name: '洛杉矶' };
  const pending = worldDraft();
  pending.variables!.result.commands = [{
    type: 'SetWorldClock', commandId: 'landed', evidence: '十二小时后已抵达洛杉矶', worldClock,
    arrival: { timeZone, locationId: 'la', elapsedSeconds: 43_200 },
  }];
  const draft = active ? pending : configureTurnStages(pending, { useVariableStage: false });
  const text = await serializeBackup([{ state, summary: backupSummary(state), draft }], 'test');
  expect(JSON.parse(text).version).toBe(10);
  const { entries: [entry] } = await parseBackup(text);
  if (!entry.ok) throw Error(entry.error);
  expect(entry.draft).toEqual(draft);
  expect(entry.state).toEqual(state);
  expect(entry.state).not.toHaveProperty('timeZone');
});

it('跨库导入和收藏回溯保留发生地偏移、地点、旧史料和世界书偏好，篡改时区使确认失效', async () => {
  const factory = new IDBFactory();
  const source = await SaveRepository.open('source', factory);
  let target = await SaveRepository.open('target', factory);
  try {
    const state = historyState(1);
    state.worldClock = worldClock;
    state.timeZone = timeZone;
    state.locations.la = { id: 'la', name: '洛杉矶', timeZone };
    state.protagonist.locationId = 'la';
    state.journal[0].scene = { locationId: 'chongqing', timeZone: 'Asia/Shanghai', worldClock: departure };
    state.timeline = [historyEntry('summer', chronicle('summer', { precision: 'season', season: 'summer', year: 1988 })),
      historyEntry('dst', chronicle('dst', { precision: 'instant', at: '1988-06-01T00:30:00+08:00' }))];
    const data = { state, officialEdition: 'v3' as const };
    await source.importBackup(data, (await source.compareBackup(data)).confirmation);
    const text = await serializeBackup(await source.exportBackup(['save-a']), 'test');
    expect(JSON.parse(text).version).toBe(10);
    const { entries: [entry], checksum } = await parseBackup(text);
    expect(checksum).toBe('valid');
    if (!entry.ok) throw Error(entry.error);
    expect(entry.state).toEqual(state);
    const { confirmation } = await target.compareBackup(entry);
    await expect(target.importBackup({ ...entry, state: { ...entry.state, timeZone: 'America/Vancouver' } }, confirmation))
      .rejects.toThrow(/当前地点与已确认的时区不一致/);
    expect(await target.list()).toEqual([]);
    const replacement = 'America/Vancouver';
    const locations = { ...entry.state.locations, la: { ...entry.state.locations.la, timeZone: replacement } };
    await expect(target.importBackup({ ...entry, state: { ...entry.state, locations, timeZone: replacement } }, confirmation))
      .rejects.toMatchObject({ code: 'IMPORT_CONFIRMATION_INVALID' });
    expect(await target.list()).toEqual([]);
    await target.importBackup(entry, (await target.compareBackup(entry)).confirmation);
    const node = await target.history.create('save-a', '抵达洛杉矶');
    const prior = { state: historyState(1), officialEdition: 'v2' as const };
    await target.importBackup(prior, (await target.compareBackup(prior)).confirmation, { overwrite: true });
    target.close();
    target = await SaveRepository.open('target', factory);
    const ref = { kind: 'manual' as const, id: node.id };
    const exported = await target.history.exportNode('save-a', ref, 'test');
    expect(JSON.parse(exported.text).version).toBe(10);
    const { entries: [archived] } = await parseBackup(exported.text);
    if (!archived.ok) throw Error(archived.error);
    expect(archived.state).toStrictEqual(entry.state);
    const preview = await target.history.preview('save-a', ref);
    expect(preview.state).toEqual(state);
    const result = await target.history.restore(preview.confirmation, '看看机场周围', true, true);
    expect(result.state).toEqual({ ...state, updatedAt: result.state.updatedAt, revision: result.state.revision });
    expect(await target.readOfficialEdition('save-a')).toBe('v2');
    expect(await target.load('save-a')).toEqual(result.state);
  } finally { source.close(); target.close(); }
});

it('本机不支持旧时区时保留已存钟面和偏移，继续推进时交还现有时区错误', async () => {
  const state = { ...game(), timeZone: 'Invalid/City', worldClock: '2026-12-20T10:00:00+05:45' };
  const text = await serializeBackup([{ state, summary: backupSummary(state) }], 'test');
  expect(JSON.parse(text).version).toBe(10);
  const { entries: [entry] } = await parseBackup(text);
  if (!entry.ok) throw Error(entry.error);
  expect(entry.state).toEqual(state);
  expect(() => confirmedClock(entry.state, '2026-12-20T11:00:00+05:45')).toThrow(
    expect.objectContaining({ code: 'TIME_ZONE' }));
  expect(entry.state).toEqual(state);
});
