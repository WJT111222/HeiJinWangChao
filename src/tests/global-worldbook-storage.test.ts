import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { confirmManualCity, type InternationalCity } from '../domain/cities/international';
import { officialCityIds } from '../domain/openingCity';
import { backupSummary, parseBackup, serializeBackup } from '../services/storage/backup';
import { SaveRepository } from '../services/storage/saveRepository';
import { buildCreationState, createProfileSave, CreationSchema, type Creation } from '../ui/creation/model';
import { defaultSettings } from '../ui/settings/model';
import { game } from './fixtures/game';
import { initialCompanionCreation } from './fixtures/initialCompanions';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';

const tokyo: InternationalCity = {
  id: 'geo-gn-1850147', name: 'Tokyo', region: 'Japan · Tokyo',
  geography: { source: 'geonames', dataVersion: '3.0.2', country: { code: 'JP', name: 'Japan' } },
};
const manual = confirmManualCity({ name: 'Lyon', country: { code: 'FR', name: 'France' } });
const form = (changes: Partial<Creation>) => CreationSchema.parse({ ...initialCompanionCreation(0), city: 'custom',
  cityConfirmed: true, customCity: tokyo, ...changes });

let factory: IDBFactory, repo: SaveRepository;
beforeEach(async () => {
  factory = new IDBFactory();
  repo = await SaveRepository.open('local', factory);
});
afterEach(() => repo.close());

it('八座官方城市与国内自选含港澳台延续 V2，默认建档不改原控制记录创建时机', async () => {
  expect(officialCityIds).toHaveLength(8);
  const forms = [
    ...officialCityIds.map(city => form({ saveId: city, city })),
    ...[['cn-320500', '苏州'], ['cn-810000', '香港'], ['cn-820000', '澳门'], ['cn-963000', '臺北市']]
      .map(([id, name]) => form({ saveId: id, customCity: { id, name, region: '国内' } })),
  ];
  for (const draft of forms) {
    const state = await createProfileSave(repo, draft, defaultSettings());
    expect(state.openingCityId).toBe(draft.saveId);
    expect(await repo.readOfficialEdition(state.saveId)).toBe('v2');
    expect((await repo.exportRaw(state.saveId)).records.saveControls).toEqual([]);
  }
});

it.each([tokyo, manual])('$name 默认 V3，创角显式选择优先，重试建档不覆盖后续切换', async customCity => {
  await repo.create(buildCreationState(form({ customCity }), defaultSettings()));
  const chosen = form({ saveId: 'save-b', customCity, officialEdition: 'v2' });
  await createProfileSave(repo, chosen, defaultSettings());
  await createProfileSave(repo, form({ saveId: 'save-c', city: 'shanghai', officialEdition: 'v3' }), defaultSettings());
  expect(await Promise.all(['save-a', 'save-b', 'save-c'].map(id => repo.readOfficialEdition(id)))).toEqual(['v3', 'v2', 'v3']);
  await repo.setOfficialEdition('save-b', null, 'v2', 'v3');
  await createProfileSave(repo, chosen, defaultSettings());
  repo.close();
  repo = await SaveRepository.open('local', factory);
  expect(await repo.readOfficialEdition('save-b')).toBe('v3');
  expect(await repo.load('save-b')).not.toHaveProperty('officialEdition');
});

it('两连接竞争修改仅接受当前偏好，其他存档与待提交草稿均不变', async () => {
  const tab = await SaveRepository.open('local', factory);
  try {
    await repo.create(game('save-b'));
    const { saveId } = await createProfileSave(repo, form({}), defaultSettings());
    const before = await repo.exportRaw(saveId);
    const outcomes = await Promise.allSettled([repo, tab].map(client => client.setOfficialEdition(saveId, null, 'v3', 'v2')));
    expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'DRAFT_CONFLICT' } });
    const after = await tab.exportRaw(saveId);
    expect(before.records.saveControls).toMatchObject([{ value: { officialEdition: 'v3' } }]);
    Object.assign(before.records.saveControls![0].value as object, { officialEdition: 'v2' });
    expect(after).toStrictEqual(before);
    await tab.setOfficialEdition(saveId, null, 'v2', 'v3');
    expect(await repo.readOfficialEdition('save-b')).toBe('v2');
    expect(await repo.readOfficialEdition(saveId)).toBe('v3');
  } finally { tab.close(); }
});

it('混合备份含所选版本但不携带本机控制记录，异库恢复后沿用备份，新旧存档互不影响', async () => {
  const target = await SaveRepository.open('target', factory);
  try {
    await createProfileSave(repo, form({}), defaultSettings());
    await repo.create(game('save-b'));
    await createProfileSave(repo, form({ saveId: 'save-c', officialEdition: 'v2' }), defaultSettings());
    const ids = ['save-a', 'save-b', 'save-c'];
    const text = await serializeBackup(await repo.exportBackup(ids), 'test');
    expect(JSON.parse(text).version).toBe(9);
    expect(text).not.toContain('storyOrigin');
    expect(text).not.toContain('epoch-owner');
    const { entries, checksum } = await parseBackup(text);
    expect(checksum).toBe('valid');
    expect(entries.map(entry => entry.ok && entry.officialEdition)).toEqual(['v3', undefined, 'v2']);
    for (const entry of entries) {
      if (!entry.ok) throw new Error(entry.error);
      expect(entry.state).not.toHaveProperty('officialEdition');
      await target.importBackup(entry, (await target.compareBackup(entry)).confirmation);
    }
    expect(await Promise.all(ids.map(id => target.readOfficialEdition(id)))).toEqual(['v3', 'v2', 'v2']);
    const { instance } = await target.loadGame('save-a');
    await target.setOfficialEdition('save-a', instance, 'v3', 'v2');
    expect(await repo.readOfficialEdition('save-a')).toBe('v3');
    expect(await target.readOfficialEdition('save-a')).toBe('v2');
  } finally { target.close(); }
});

it('无版本的旧国际档按 V2 恢复，偏好差异、导入凭据和同 ID 替换后的旧标签均可识别', async () => {
  const state = await repo.create(buildCreationState(form({}), defaultSettings()));
  const text = await serializeBackup([{ summary: backupSummary(state), state }], 'phase1');
  expect(JSON.parse(text).version).toBe(1);
  const [entry] = (await parseBackup(text)).entries;
  if (!entry.ok) throw new Error(entry.error);
  const difference = await repo.compareBackup(entry);
  expect(difference).toMatchObject({ kind: 'overwrite', differences: { state: false, draft: false, officialEdition: true } });
  await expect(repo.importBackup({ ...entry, officialEdition: 'v3' }, difference.confirmation, { overwrite: true }))
    .rejects.toMatchObject({ code: 'IMPORT_CONFIRMATION_INVALID' });
  const stale = await repo.compareBackup(entry);
  await repo.setOfficialEdition(state.saveId, null, 'v3', 'v2');
  await expect(repo.importBackup(entry, stale.confirmation, { overwrite: true })).rejects.toMatchObject({ code: 'IMPORT_CONFLICT' });
  expect((await repo.compareBackup(entry)).kind).toBe('same');
  await repo.setOfficialEdition(state.saveId, null, 'v2', 'v3');
  await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation, { overwrite: true });
  const { instance } = await repo.loadGame(state.saveId);
  expect(instance).toBeTruthy();
  expect(await repo.readOfficialEdition(state.saveId, instance)).toBe('v2');
  await expect(repo.setOfficialEdition(state.saveId, null, 'v2', 'v3')).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  await expect(repo.readOfficialEdition(state.saveId, null)).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  await repo.delete(state.saveId, state.revision, instance);
  await expect(repo.setOfficialEdition(state.saveId, instance, 'v2', 'v3')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await repo.create(state);
  expect(await repo.readOfficialEdition(state.saveId)).toBe('v3');
});

it.each(['manual', 'automatic'] as const)('%s 回溯保留当前选择，旧实例不能修改新时间线', async kind => {
  const { saveId } = await repo.create(game());
  const turn = async () => repo.commitTurn(submission(await completeDraft(repo, { variables: await elapsedVariables(repo, '等一分钟', 60) })));
  const first = await turn();
  const manual = await repo.history.create(saveId, '第一回');
  await turn();
  await repo.setOfficialEdition(saveId, null, 'v2', 'v3');
  const node = (await repo.history.list(saveId)).nodes.find(item => item.kind === kind && (kind === 'automatic' || item.id === manual.id))!;
  const preview = await repo.history.preview(saveId, node);
  expect(preview.state).toEqual(first.state);
  const restored = await repo.history.restore(preview.confirmation, '接着读', true, true);
  expect(restored.state.turnNumber).toBe(1);
  expect(await repo.readOfficialEdition(saveId, restored.instance)).toBe('v3');
  await expect(repo.setOfficialEdition(saveId, null, 'v3', 'v2')).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  expect((await repo.prepareWorldview(restored.draft, false, restored.instance)).worldview).toMatchObject({ edition: 'v3' });
});

it('首次生成前另一标签切版不让后宫档的变量修改过期，实际修改仍受时间线保护', async () => {
  const tab = await SaveRepository.open('local', factory);
  try {
    const { saveId } = await repo.create(game());
    expect((await repo.exportRaw(saveId)).records.saveControls).toEqual([]);
    const base = await repo.loadVariableSnapshot(saveId);
    const edited = structuredClone(base.state);
    edited.protagonist.profession = '翻译';
    await tab.setOfficialEdition(saveId, null, 'v2', 'v3');
    const saved = await repo.savePlayerVariables(base, edited);
    expect(saved.state.protagonist.profession).toBe('翻译');
    expect(await tab.readOfficialEdition(saveId)).toBe('v3');
    await expect(tab.savePlayerVariables(base, base.state)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
    expect((await tab.load(saveId)).protagonist.profession).toBe('翻译');
  } finally { tab.close(); }
});
