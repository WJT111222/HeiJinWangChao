import { creationEdition } from '../ui/creation/useCreationCompletion';
import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { confirmManualCity, type InternationalCity } from '../domain/cities/international';
import { openingCityIdentity } from '../domain/openingCity';
import { GameStateSchema } from '../domain/state';
import { writeDocument } from '../services/local/documents';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { SaveRepository } from '../services/storage/saveRepository';
import { copyLegacyDraft, legacyCreationKey, readCreationDraft } from '../ui/creation/draftStorage';
import { buildCreationState, createProfileSave, creationCityChoice, creationKey, CreationSchema, creationStep } from '../ui/creation/model';
import { applyOpeningPack, OpeningPackStore } from '../ui/creation/openingPacks';
import { defaultSettings } from '../ui/settings/model';
import { initialCompanionCreation } from './fixtures/initialCompanions';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';

const tokyo: InternationalCity = {
  id: 'geo-gn-1850147', name: 'Tokyo', region: 'Japan · Tokyo',
  geography: {
    country: { code: 'JP', name: 'Japan' }, admin1: { code: '40', name: 'Tokyo' },
    source: 'geonames', dataVersion: '3.0.2', timeZone: 'Asia/Tokyo',
    coordinates: { latitude: 35.6895, longitude: 139.69171 },
  },
};
const manual = confirmManualCity({
  name: 'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch',
  country: { code: 'GB', name: 'United Kingdom of Great Britain and Northern Ireland' },
});
const intro = '🌇'.repeat(400);
function form(customCity = tokyo) {
  return CreationSchema.parse({ ...initialCompanionCreation(0), step: creationStep.confirm, city: 'custom',
    cityConfirmed: true, customCity, cityIntro: intro, openingPreference: '从街角的咖啡馆开始。' });
}
function documents() {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  };
}

it('旧版国内自选草稿和开局包继续按区划码还原，不补写国际字段', () => {
  const storage = documents();
  const original = { ...initialCompanionCreation(0), step: 3, version: 1, city: 'custom',
    customCity: { id: 'cn-320500', name: '旧名', region: '旧地区' }, cityIntro: '水巷' };
  storage.setItem(legacyCreationKey, JSON.stringify(original));
  const legacy = readCreationDraft(storage)!;
  expect(legacy).toMatchObject({ legacy: true, form: { version: 2, step: creationStep.city } });
  copyLegacyDraft(storage, legacy.form);
  expect(storage.getItem(legacyCreationKey)).toBe(JSON.stringify(original));
  const store = new OpeningPackStore(storage);
  store.save('苏州', readCreationDraft(storage)!.form);
  const restored = applyOpeningPack(store.list().packs[0]);
  expect(creationEdition(restored)).toBe('v2');
  expect(creationCityChoice(restored)).toEqual({
    id: 'cn-320500', name: '苏州', profile: { name: '苏州', region: '江苏', intro: '水巷' },
  });
});

it.each([tokyo, manual])('$name 的草稿、开局包和建档重试保留同一身份，未指定字段不补造', async city => {
  const storage = documents(), store = new OpeningPackStore(storage);
  const original = form(city);
  writeDocument(storage, creationKey, CreationSchema, original);
  const draft = readCreationDraft(storage)!.form;
  expect(draft).toEqual(original);
  store.save('出发', draft);
  const applied = applyOpeningPack(store.list().packs[0]);
  expect(applied).toMatchObject({ customCity: city, cityIntro: intro, openingTimePending: true });
  expect(applied.saveId).not.toBe(original.saveId);
  expect(creationCityChoice(applied)).toEqual(creationCityChoice(original));
  expect(creationEdition(applied)).toBe('v3');
  expect(buildCreationState(applied, defaultSettings())).not.toHaveProperty('openingCityProfile.geography.currencySuggestion');
  expect(() => buildCreationState({ ...applied, cityIntro: intro + '字' }, defaultSettings())).toThrow('400');
  const factory = new IDBFactory(), repo = await SaveRepository.open('creation', factory);
  try {
    const state = await createProfileSave(repo, draft, defaultSettings());
    const { id, name, region, geography } = city;
    const countryId = 'geo-country-' + geography.country.code;
    expect(state).toMatchObject({
      schemaVersion: 17, worldClock: draft.worldClock, openingCityId: id, protagonist: { locationId: id },
      openingCityProfile: { name, region, intro, geography },
    });
    expect(state.locations).toEqual({
      [countryId]: { id: countryId, name: geography.country.name },
      [id]: { id, name, parentId: countryId },
    });
    expect(state.openingCityProfile).toHaveProperty('geography.currencySuggestion.id', geography.country.code === 'JP' ? 'JPY' : 'GBP');
    expect(draft).toEqual(original);
    if (geography.source === 'manual') {
      const profile = state.openingCityProfile!;
      for (const field of ['admin1', 'timeZone', 'coordinates']) expect(profile).not.toHaveProperty('geography.' + field);
    }
    expect(await createProfileSave(repo, draft, defaultSettings())).toEqual(state);
    const before = await repo.exportRaw(draft.saveId);
    const renamed = { ...city, name: '改名后的城市', geography: { ...geography, dataVersion: 'later' } };
    await expect(createProfileSave(repo, form(renamed), defaultSettings())).rejects.toMatchObject({ code: 'CREATION_CONFLICT' });
    expect(await repo.exportRaw(draft.saveId)).toEqual(before);
    expect(await repo.list()).toMatchObject([{ status: 'readable', openingCityId: id, openingCityProfile: state.openingCityProfile }]);
  } finally { repo.close(); }
});

// Synthetic ID absent from the current catalogue, with its original spelling.
const removed = { ...tokyo, id: 'geo-gn-9999999999', name: 'Tōkyō', geography: { ...tokyo.geography, dataVersion: 'archived' } };
it.each([tokyo, manual, removed])('$name 的存档跨库恢复时保留历史快照及待发送行动，比较后篡改快照不能导入', async city => {
  const factory = new IDBFactory();
  const source = await SaveRepository.open('source', factory);
  const original = form(city);
  const state = await createProfileSave(source, original, defaultSettings());
  expect(state.openingCityProfile).toMatchObject({ name: city.name, region: city.region, geography: city.geography });
  const draft = await source.loadDraft(state.saveId);
  source.close();
  const reopened = await SaveRepository.open('source', factory);
  const target = await SaveRepository.open('target', factory);
  try {
    expect(await reopened.loadGame(state.saveId)).toMatchObject({ state, draft });
    const backup = await parseBackup(await serializeBackup(await reopened.exportBackup([state.saveId]), 'test'));
    expect(backup.checksum).toBe('valid');
    const [entry] = backup.entries;
    if (!entry.ok) throw new Error(entry.error);
    expect(entry.state).toEqual(state);
    expect(entry.draft).toEqual(draft);
    const comparison = await target.compareBackup(entry);
    expect(comparison.kind).toBe('new');
    const changed = structuredClone(entry);
    changed.state.openingCityProfile!.name = '新目录名称';
    await expect(target.importBackup(changed, comparison.confirmation)).rejects.toMatchObject({ code: 'IMPORT_CONFIRMATION_INVALID' });
    expect(await target.list()).toEqual([]);
    await target.importBackup(entry, (await target.compareBackup(entry)).confirmation);
    const imported = await target.loadGame(state.saveId);
    expect(imported.state).toEqual(state);
    expect(imported.draft).toEqual({ ...draft, draftRevision: draft!.draftRevision + 1 });
    expect(openingCityIdentity(imported.state)).toEqual(openingCityIdentity(state));
  } finally { reopened.close(); target.close(); }
});

it('国际开局的移动、重复结算、撤回和历史恢复保持原有开局快照和时钟', async () => {
  const repo = await SaveRepository.open('turn', new IDBFactory());
  try {
    const state = await createProfileSave(repo, form(), defaultSettings());
    const first = await repo.commitTurn(submission(await completeDraft(repo, {
      variables: await elapsedVariables(repo, '等了一分钟', 60),
    }), '去街口'));
    const elapsed = await elapsedVariables(repo, '步行一分钟', 60);
    const draft = await completeDraft(repo, { narrative: '步行一分钟，到了街口。', variables: { ...elapsed, commands: [
      ...elapsed.commands,
      { type: 'CreateLocation', commandId: 'street', evidence: '到了街口', location: { id: 'street', name: '街口', parentId: tokyo.id } },
      { type: 'UpdateProtagonist', commandId: 'move', evidence: '到了街口', protagonistId: state.protagonist.id,
        expectedRevision: first.state.revision, changes: { locationId: 'street' } },
    ] } });
    const second = await repo.commitTurn(submission(draft, ''));
    expect(second.state).toMatchObject({ openingCityId: tokyo.id, openingCityProfile: state.openingCityProfile,
      protagonist: { locationId: 'street' }, worldClock: '2026-10-18T00:02:00.000Z' });
    expect((await repo.commitTurn(submission(draft, ''))).replayed).toBe(true);
    const node = await repo.history.create(state.saveId, '街口');
    const undone = await repo.undoTurn({
      saveId: state.saveId, expectedRevision: second.state.revision, expectedDraft: second.draft, operationId: 'undo-geo',
    });
    expect(undone.state).toEqual({ ...first.state, revision: second.state.revision + 1, updatedAt: undone.state.updatedAt });
    const preview = await repo.history.preview(state.saveId, { kind: 'manual', id: node.id });
    expect(preview.state).toEqual(second.state);
    const restored = await repo.history.restore(preview.confirmation, '从街口继续', true, true);
    expect(restored.state).toEqual({ ...second.state, revision: undone.state.revision + 1, updatedAt: restored.state.updatedAt });
    expect(await repo.load(state.saveId)).toEqual(restored.state);
  } finally { repo.close(); }
});

it('国内外快照不能换用 ID，未知地理字段仅隔离对应备份条目', async () => {
  const state = buildCreationState(form(), defaultSettings());
  expect(GameStateSchema.safeParse({ ...state, openingCityId: 'cn-320500' }).success).toBe(false);
  expect(GameStateSchema.safeParse({ ...state, openingCityId: manual.id }).success).toBe(false);
  expect(GameStateSchema.safeParse({ ...state, openingCityProfile: { name: '苏州', region: '江苏' } }).success).toBe(false);
  const repo = await SaveRepository.open('corrupt', new IDBFactory());
  try {
    await repo.create(state);
    const domestic = buildCreationState({ ...form(), saveId: 'save-b', city: 'shanghai' }, defaultSettings());
    await repo.create(domestic);
    const text = await serializeBackup(await repo.exportBackup([state.saveId, domestic.saveId]), 'test');
    const file = JSON.parse(text);
    file.saves[0].state.openingCityProfile.geography.futureReference = 1;
    const parsed = await parseBackup(JSON.stringify(file));
    expect(parsed.checksum).toBe('mismatch');
    expect(parsed.entries).toMatchObject([{ ok: false, code: 'CORRUPT_SAVE' }, { ok: true }]);
    const second = parsed.entries[1];
    if (!second.ok) throw new Error(second.error);
    expect(second.state).toStrictEqual(JSON.parse(JSON.stringify(domestic)));
    expect(await repo.load(state.saveId)).toEqual(state);
  } finally { repo.close(); }
});

it('创角补全、草稿和开局包遵循手动版本，换城市也只更新未指定版本的推荐值', () => {
  const storage = documents(), store = new OpeningPackStore(storage);
  for (const city of [tokyo, manual]) {
    const initial = form(city);
    expect(creationEdition({ ...initial, city: 'shanghai' })).toBe('v2');
    const selected = { ...initial, officialEdition: 'v2' as const };
    writeDocument(storage, creationKey, CreationSchema, selected);
    const draft = readCreationDraft(storage)!.form;
    expect(creationEdition(draft)).toBe('v2');
    store.save(city.id, draft);
    const applied = applyOpeningPack(store.list().packs.find(pack => pack.name === city.id)!);
    expect(applied.officialEdition).toBe('v2');
    expect(creationEdition({ ...applied, customCity: manual })).toBe('v2');
    expect(creationEdition({ ...applied, city: 'shanghai', officialEdition: 'v3' })).toBe('v3');
  }
});
