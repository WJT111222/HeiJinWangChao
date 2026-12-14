import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import {
  createTalentId, CustomTalentFieldsSchema, CustomTalentSchema, selectedTalent, talentFieldLimits,
  type CustomTalent,
} from '../domain/protagonist/customTalent';
import { ProtagonistSchema } from '../domain/protagonist/schema';
import { talentDefinitions, TalentIdSchema } from '../domain/protagonist/talents';
import { GameStateSchema } from '../domain/state';
import { readDocument, writeDocument } from '../services/local/documents';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { request } from '../services/storage/idb';
import { migrateSave } from '../services/storage/migrations';
import { SaveRepository } from '../services/storage/saveRepository';
import {
  buildCreationState, createProfileSave, CreationDraftSchema, creationKey, CreationSchema, creationStep,
  newCreation, selectProfession,
} from '../ui/creation/model';
import { applyOpeningPack, OpeningPackSchema, OpeningPackStore, openingSettings } from '../ui/creation/openingPacks';
import { defaultSettings } from '../ui/settings/model';
import { gameTime } from './fixtures/game';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';

function definition(): CustomTalent {
  return {
    id: createTalentId(), name: '黄金律令', coreDomain: '金工修复',
    mechanismName: '光影刻痕', introduction: ' 第一行\n\n빛 · lumière\n見えない線 ',
    mechanism: '一束光足以看清表面凹痕。', longTermImpact: '从细小的刮痕还原旧物的历史。', boundary: '需要有光照。',
  };
}

function creation(customTalent = definition()) {
  const form = selectProfession(newCreation(), '教师');
  form.saveId = 'save-a';
  form.person = { name: '程桥', age: '35', gender: '女性', appearance: '', personality: '' };
  form.step = creationStep.profession;
  form.worldClock = gameTime;
  delete form.openingTimePending;
  return { ...form, customTalent };
}

it('身份与官方目录分离，即使同名也只使用自定义定义', () => {
  const a = definition();
  expect(a.id).not.toBe(createTalentId());
  expect(TalentIdSchema.safeParse(a.id).success).toBe(false);
  expect(selectedTalent({ customTalent: a })).toEqual(a);
  expect(selectedTalent({ talentId: 'golden_edict' })).toEqual(talentDefinitions[2]);
  expect(selectedTalent({})).toBeUndefined();
  for (const id of ['golden_edict', 'custom:golden_edict', 'custom:', crypto.randomUUID(), 'other:' + crypto.randomUUID()])
    expect(CustomTalentSchema.safeParse({ ...a, id }).success).toBe(false);
  expect(CustomTalentFieldsSchema.safeParse(a).success).toBe(false);
  expect(CustomTalentSchema.safeParse({ ...a, idea: '不属于正式定义' }).success).toBe(false);
});

it.each(Object.entries(talentFieldLimits))('字段 %s 有界且不可空，合法原文不被裁剪', (field, limit) => {
  const a = definition(), full = { ...a, [field]: '字'.repeat(limit) };
  expect(CustomTalentSchema.parse(full)).toEqual(full);
  for (const invalid of [undefined, null, 0, '  \n', '字'.repeat(limit + 1)])
    expect(CustomTalentSchema.safeParse({ ...a, [field]: invalid }).success).toBe(false);
});

it('从表单、草稿、开局包到正式存档各入口都拒绝并存的天赋与不完整快照', () => {
  const form = creation(), state = buildCreationState(form, defaultSettings());
  const pack = { id: crypto.randomUUID(), name: '开局', version: 1, settings: openingSettings(form) };
  for (const change of [{ talentId: 'golden_edict' as const }, { customTalent: { ...form.customTalent, boundary: '' } }]) {
    const invalid = { ...form, ...change };
    expect(CreationSchema.safeParse(invalid).success).toBe(false);
    expect(CreationDraftSchema.safeParse(invalid).success).toBe(false);
    expect(OpeningPackSchema.safeParse({ ...pack, settings: { ...pack.settings, ...change } }).success).toBe(false);
    expect(() => buildCreationState(invalid, defaultSettings())).toThrow();
    const protagonist = { ...state.protagonist, ...change };
    expect(ProtagonistSchema.safeParse(protagonist).success).toBe(false);
    expect(GameStateSchema.safeParse({ ...state, protagonist }).success).toBe(false);
    expect(() => migrateSave({ ...state, protagonist })).toThrow(expect.objectContaining({ code: 'CORRUPT_SAVE' }));
  }
});

it('创角草稿、开局包和应用后的副本彼此独立，旧包应用后不会残留自定义天赋', () => {
  const data = new Map<string, string>();
  const storage = {
    get length() { return data.size; },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
  const form = creation(), snapshot = { ...form.customTalent }, store = new OpeningPackStore(storage);
  const pack = store.save('旧物', form);
  writeDocument(storage, creationKey, CreationSchema, selectProfession(form, '程序员'));
  form.customTalent.name = '改过的名称';
  const saved = readDocument(storage, creationKey, CreationDraftSchema)!;
  expect(saved.customTalent).toEqual(snapshot);
  const applied = applyOpeningPack(pack);
  expect(applied.customTalent).toEqual(snapshot);
  expect(applied.saveId).not.toBe(form.saveId);
  applied.customTalent!.boundary = '改过的边界';
  expect(applyOpeningPack(store.list().packs[0]).customTalent).toEqual(snapshot);
  delete saved.customTalent;
  expect(applyOpeningPack(store.save('无天赋', saved))).not.toHaveProperty('customTalent');
  expect(CreationDraftSchema.parse({ ...saved, version: 1, step: 2 })).not.toHaveProperty('customTalent');
});

it('同一模板先后建档各自冻结，重开、跨设备导出导入及另一标签重试都不会改动', async () => {
  const factory = new IDBFactory(), source = await SaveRepository.open('custom-profiles', factory);
  const other = await SaveRepository.open('custom-profiles', factory);
  const device = await SaveRepository.open('empty-device', new IDBFactory());
  const form = creation(), original = { ...form.customTalent };
  try {
    const first = await createProfileSave(source, form, defaultSettings());
    form.customTalent.mechanism = '新版机制';
    expect(first.protagonist.customTalent).toEqual(original);
    await expect(createProfileSave(other, form, defaultSettings())).rejects.toMatchObject({ code: 'CREATION_CONFLICT' });
    await createProfileSave(other, { ...form, saveId: 'save-b' }, defaultSettings());
    source.close();
    const backup = await serializeBackup(await other.exportBackup(['save-a', 'save-b']), 'test');
    const parsed = await parseBackup(backup);
    expect(parsed.checksum).toBe('valid');
    expect(parsed.entries).toHaveLength(2);
    for (const entry of parsed.entries) {
      if (!entry.ok) throw Error('备份未能解码');
      await device.importBackup(entry, (await device.compareBackup(entry)).confirmation);
    }
    for (const repository of [other, device]) {
      const a = await repository.loadGame('save-a'), b = await repository.loadGame('save-b');
      expect(a.state.protagonist.customTalent).toEqual(original);
      expect(b.state.protagonist.customTalent).toEqual(form.customTalent);
      expect(a.state.protagonist).not.toHaveProperty('talentId');
      expect(b.state.protagonist).not.toHaveProperty('talentId');
    }
  } finally {
    source.close();
    other.close();
    device.close();
  }
});

it('同存档不能用同 ID 的改写版、另一份天赋或无天赋备份覆盖，确认后替换也被拒绝', async () => {
  const repository = await SaveRepository.open('bound-profile', new IDBFactory());
  try {
    const form = creation();
    await createProfileSave(repository, form, defaultSettings());
    const [entry] = await repository.exportBackup(['save-a']);
    const before = await repository.exportRaw('save-a');
    const { confirmation } = await repository.compareBackup(entry);
    for (const customTalent of [{ ...form.customTalent, boundary: '被替换' }, definition(), undefined]) {
      const protagonist = { ...entry.state.protagonist, customTalent };
      await expect(repository.compareBackup({ ...entry, state: { ...entry.state, protagonist } }))
        .rejects.toMatchObject({ code: 'TALENT_BINDING_CONFLICT' });
    }
    entry.state.protagonist.customTalent!.name = '试图在确认后替换';
    await expect(repository.importBackup(entry, confirmation, { overwrite: true }))
      .rejects.toMatchObject({ code: 'IMPORT_CONFIRMATION_INVALID' });
    expect(await repository.exportRaw('save-a')).toEqual(before);
  } finally { repository.close(); }
});

const noWorldChanges = { worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] };

async function turn(repository: SaveRepository) {
  const draft = await repository.loadDraft('save-a');
  if (draft?.turnKind === 'regular') await repository.bindTurnAction(draft, '继续', true, true);
  return repository.commitTurn(submission(await completeDraft(repository, {
    narrative: '一分钟后，整理好桌上的物件。', summary: '整理物件',
    variables: await elapsedVariables(repository, '经过一分钟', 60), world: noWorldChanges,
  }), ''));
}

it('正式历史收藏、重开、回溯及撤回只用建档定义，篡改自动恢复点不能换天赋', async () => {
  const factory = new IDBFactory(), form = creation();
  let repo = await SaveRepository.open('bound-history', factory);
  try {
    await createProfileSave(repo, form, defaultSettings());
    await turn(repo);
    const node = await repo.history.create('save-a', '收藏');
    const second = await turn(repo);
    const result = await repo.undoTurn({
      saveId: 'save-a', expectedRevision: second.state.revision, expectedDraft: second.draft, operationId: 'undo',
    });
    expect(result.state.protagonist.customTalent).toEqual(form.customTalent);
    await turn(repo);
    repo.close();
    repo = await SaveRepository.open('bound-history', factory);
    const preview = await repo.history.preview('save-a', { kind: 'manual', id: node.id });
    expect(preview.state.protagonist.customTalent).toEqual(form.customTalent);
    const restored = await repo.history.restore(preview.confirmation, '新行动', true, true);
    expect(restored.state.protagonist.customTalent).toEqual(form.customTalent);
    const next = await repo.commitTurn(submission(await completeDraft(repo, {
      variables: await elapsedVariables(repo, '经过一分钟', 60), world: noWorldChanges,
    }), ''));
    const db = await request(factory.open('bound-history'));
    try {
      const records = db.transaction('turnUndo', 'readwrite').objectStore('turnUndo');
      const [snapshot] = await request(records.getAll());
      const state = JSON.parse(snapshot.stateJSON);
      state.protagonist.customTalent.mechanism = '篡改的机制';
      await request(records.put({ ...snapshot, stateJSON: JSON.stringify(state) }));
    } finally { db.close(); }
    const before = await repo.exportRaw('save-a');
    await expect(repo.undoTurn({
      saveId: 'save-a', expectedRevision: next.state.revision, expectedDraft: next.draft, operationId: 'corrupted',
    })).rejects.toMatchObject({ code: 'TALENT_BINDING_CONFLICT' });
    expect(await repo.exportRaw('save-a')).toEqual(before);
  } finally { repo.close(); }
});
