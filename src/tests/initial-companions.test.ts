import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { createTurnDraft } from '../domain/drafts';
import { isImportantContact } from '../domain/npc/contacts';
import { initialCompanionIds } from '../domain/npc/initialCompanions';
import { npcRemovalReason } from '../domain/npc/removal';
import { worldNpcAllowed } from '../domain/npc/worldAccess';
import { openingPopulation } from '../domain/openingScale';
import { builtInPresets, type AssistantSelection } from '../presets/library';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { runStageRequest } from '../services/ai/runtime';
import { companionProfileKey, companionProfiles, loadCompanionProfile } from '../services/local/companionProfile';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { SaveRepository } from '../services/storage/saveRepository';
import {
  buildCreationState, CreationDraftSchema, creationCompanions, creationStep, createProfileSave,
} from '../ui/creation/model';
import { applyOpeningPack, openingSettings, OpeningPackSchema } from '../ui/creation/openingPacks';
import { creationCompletionInput } from '../ui/creation/useCreationCompletion';
import { playerView } from '../ui/panels/playerView';
import { defaultSettings } from '../ui/settings/model';
import { authoredCompanions as authored, initialCompanionCreation as formFor, legacySingleCompanionCreation } from './fixtures/initialCompanions';
import { isOracleId } from '../presets/meowssiah/versions';
import { recoveryNarrative, recoverySummary } from './fixtures/storyRecovery';

function memoryStorage(): Storage {
  const entries = new Map<string, string>();
  return { length: 0, getItem: key => entries.get(key) ?? null, setItem: (key, value) => { entries.set(key, value); },
    removeItem: key => { entries.delete(key); }, clear: () => entries.clear(), key: () => null };
}

it.each([0, 1, 2, 3])('创角 %i 人经过草稿、开局包、正式建档、备份和历史节点仍分别绑定', async count => {
  const form = formFor(count), settings = defaultSettings();
  const draft = CreationDraftSchema.parse(JSON.parse(JSON.stringify(form)));
  expect(creationCompanions(draft)).toEqual(form.companions);
  const pack = OpeningPackSchema.parse({ version: 1, id: crypto.randomUUID(), name: '多人物开局', settings: openingSettings(form) });
  expect(pack.settings.companions).toEqual(form.companions.map(({ fields, brief }) => ({ fields, brief })));
  expect(creationCompanions(applyOpeningPack(pack)).map(row => row.fields)).toEqual(form.companions.map(row => row.fields));
  for (const row of form.companions) {
    expect(creationCompletionInput('companion', draft, row.id)).toMatchObject({ brief: row.brief, companion: row.fields });
  }
  const repository = await SaveRepository.open('initial-companions', new IDBFactory());
  const restored = await SaveRepository.open('initial-companions', new IDBFactory());
  try {
    const original = await createProfileSave(repository, draft, settings);
    const ids = initialCompanionIds(original);
    expect(ids).toEqual(form.companions.map(row => row.id));
    expect(original.contactNpcIds).toEqual(ids);
    expect(original.harem).toBeUndefined();
    expect(openingPopulation(original).coreNpc).toBe(0);
    expect(new Set(ids.map(id => original.npc[id].identityKey)).size).toBe(count);
    ids.forEach((id, index) => {
      const fields = form.companions[index].fields, npc = original.npc[id];
      expect(npc).toMatchObject({ name: fields.name, background: fields.background, kind: 'special',
        relationshipText: fields.relationship, identity: fields.identity, phoneContact: { status: 'known' },
        affinity: 0, memories: [], onScene: false });
      expect(npc.birthDate).toBeDefined();
      expect(isImportantContact(original, id)).toBe(true);
      expect(npcRemovalReason(original, id)).toBe('创角同伴不可删除。');
      expect(worldNpcAllowed(original, createTurnDraft(original.saveId, 0, 'opening', 'opening', ''), id)).toBe(false);
    });
    const [entry] = (await parseBackup(await serializeBackup(await repository.exportBackup([original.saveId]), 'test'))).entries;
    if (!entry.ok) throw new Error(entry.code);
    await restored.importBackup(entry, (await restored.compareBackup(entry)).confirmation);
    const copied = await restored.loadGame(original.saveId);
    expect(copied.state).toEqual(original);
    expect(copied.draft?.turnKind).toBe('opening');
    expect(playerView(copied.state).npc.map(person => [person.id, person.affinity, person.authoredProfile?.name]))
      .toEqual(ids.map((id, index) => [id, null, authored[index].fields.name]));

    // A later snapshot contains independent live changes, while its authored dossiers stay fixed.
    const later = structuredClone(copied.state);
    later.revision = later.turnNumber = 1;
    later.journal = [{ turnId: 'settled-opening', revision: 1, relatedActorRefs: [], playerAction: '翻阅记录',
      story: { turnKind: 'opening', narrative: recoveryNarrative, summary: recoverySummary, variableGuide: [] } }];
    delete later.openingInitializationPending;
    for (const id of ids) later.npc[id].background = '当前内部记述';
    await repository.importBackup({ state: later }, (await repository.compareBackup({ state: later })).confirmation, { overwrite: true });
    const node = await repository.history.create(later.saveId, '开局历史');
    const basis = await repository.loadVariableSnapshot(later.saveId);
    const edit = structuredClone(basis.state);
    edit.protagonist.healthText = '已编辑状态';
    for (const id of ids) {
      await expect(repository.removeListEntry(basis, { kind: 'npc', id })).rejects.toMatchObject({ code: 'NPC_REMOVAL' });
      await expect(repository.removeListEntry(basis, { kind: 'contact', id })).rejects.toMatchObject({ code: 'IMPORTANT_CONTACT' });
    }
    if (ids.length) {
      const tampered = structuredClone(basis.state);
      tampered.initialCompanionProfiles![ids[0]].name = '与别人的姓名互换';
      await expect(repository.savePlayerVariables(basis, tampered)).rejects.toThrow('只读或由专用事务维护的字段');
      delete edit.npc[ids[0]];
    }
    const edited = await repository.savePlayerVariables(basis, edit);
    expect(edited.state.protagonist.healthText).toBe('已编辑状态');
    expect(Object.keys(edited.state.npc)).toEqual(ids.slice(1));
    expect(edited.state.contactNpcIds).toEqual(ids.slice(1));
    expect(companionProfiles(edited.state)).toEqual(companionProfiles(original).slice(1));
    const historical = await repository.history.preview(later.saveId, { kind: 'manual', id: node.id });
    const recovered = await repository.history.restore(historical.confirmation, '从节点继续', true, true);
    expect(companionProfiles(recovered.state)).toEqual(companionProfiles(original));
    expect(playerView(recovered.state).npc.map(person => person.authoredProfile?.profile.background))
      .toEqual(authored.slice(0, count).map(row => row.fields.background));
  } finally {
    repository.close();
    restored.close();
  }
});

it.each(['旧单人草稿', '旧单人开局包', '新版多同伴开局包'])('%s 直接建档，换一份数据库仍可恢复原始创角资料', async source => {
  const legacy = legacySingleCompanionCreation();
  const { companion: fields, companionBrief: brief } = legacy;
  const restored = CreationDraftSchema.parse({ ...legacy, version: 1, step: 4 });
  expect(restored.step).toBe(creationStep.companion);
  expect(creationCompanions(restored)).toEqual([{ id: 'companion', fields, brief }]);
  const input = source === '新版多同伴开局包' ? formFor(3) : legacy;
  const pack = OpeningPackSchema.parse({ version: 1, id: crypto.randomUUID(), name: source, settings: openingSettings(input) });
  const form = source === '旧单人草稿' ? restored : applyOpeningPack(pack);
  const settings = defaultSettings();
  const repository = await SaveRepository.open('legacy-companion-input', new IDBFactory());
  const fresh = await SaveRepository.open('legacy-companion-import', new IDBFactory());
  try {
    const state = await createProfileSave(repository, form, settings);
    expect(state.schemaVersion).toBe(16);
    const [entry] = (await parseBackup(await serializeBackup(await repository.exportBackup([state.saveId]), 'test'))).entries;
    if (!entry.ok) throw new Error(entry.code);
    await fresh.importBackup(entry, (await fresh.compareBackup(entry)).confirmation);
    const loaded = await fresh.load(state.saveId);
    const cards = creationCompanions(form);
    const storage = memoryStorage();
    expect(loadCompanionProfile(storage, loaded)).toBeUndefined();
    expect(storage.getItem(companionProfileKey(state.saveId))).toBeNull();
    expect(companionProfiles(loaded)).toEqual(cards.map(({ id, fields: card }) => ({
      version: 1, saveId: state.saveId, npcId: id, identityKey: loaded.npc[id].identityKey,
      name: card.name, identity: card.identity, relationshipText: card.relationship,
      profile: { age: Number(card.age), appearance: card.appearance, temperament: card.personality,
        skills: card.skills.split('\n'), background: card.background },
    })));
    expect(loaded.npc.companion.identityKey).toBe(state.saveId + ':initial-companion');
    if (cards.length === 1) expect(loaded.initialCompanionId).toBe('companion');
  } finally {
    repository.close();
    fresh.close();
  }
});

const deliveries: [string, AssistantSelection][] = [
  ['原生正文', null],
  ...builtInPresets.filter(definition => !isOracleId(definition.id)).map(definition => [definition.title, { definition }] satisfies [string, AssistantSelection]),
];

it.each(deliveries)('%s 实际出站正确区分 0–3 人，后续回合只读正式人物状态', async (_name, presetSelection) => {
  const settings = defaultSettings();
  settings.prompts.minNarrativeChars = 5;
  settings.prompts.actionOptions = false;
  const config = defaultAiConfig(), channel = newChannel('openai');
  channel.baseUrl = 'https://creation-companions.mock.invalid/v1';
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: 'companion-story-mock' };
  const storage = memoryStorage(), vault = new CredentialVault(storage, storage);
  vault.set(channel.id, 'synthetic-companion-key');
  const content = `<正文>${recoveryNarrative}</正文><短期记忆>${recoverySummary}</短期记忆><变量规划>[]</变量规划>`;
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
  const ai = new AiClient(fetcher);
  for (const count of [0, 1, 2, 3]) {
    const state = buildCreationState(formFor(count), settings);
    const userInput = '从档案馆开始，本幕独自查阅旧报。';
    const openingDraft = createTurnDraft(state.saveId, state.revision, 'opening', 'opening', userInput);
    const before = fetcher.mock.calls.length;
    const result = await runStageRequest({ stage: 'story', mode: 'opening', state, settings, draft: openingDraft, userInput },
      config, vault, { stream: false, presetSelection }, ai);
    expect(result.result).toMatchObject({ narrative: recoveryNarrative });
    expect(fetcher).toHaveBeenCalledTimes(before + 1);
    const wire = String(fetcher.mock.calls.at(-1)?.[1]?.body);
    const messages = (JSON.parse(wire).messages as { content: string }[]).map(message => message.content).join('\n');
    const profiles = companionProfiles(state);
    for (const profile of profiles) expect(messages).toContain(JSON.stringify(profile));
    expect(messages).not.toContain('"initialCompanionProfiles"');
    if (count > 1) {
      expect(messages).toContain('"companions":' + JSON.stringify(profiles));
      expect(messages).toContain('根据玩家设定与剧情安排各自是否在本幕出场');
    } else {
      expect(messages).not.toContain('"companions":');
      if (count === 1) expect(messages).toContain('"companion":' + JSON.stringify(profiles[0]));
    }
    expect(Object.values(state.npc).every(person => !person.onScene)).toBe(true);
    const later = structuredClone(state);
    delete later.openingInitializationPending;
    later.revision = later.turnNumber = 1;
    later.journal = [{ turnId: 'opening', revision: 1, relatedActorRefs: [], playerAction: userInput,
      story: { turnKind: 'opening', narrative: recoveryNarrative, summary: recoverySummary, variableGuide: [] } }];
    const regular = createTurnDraft(state.saveId, later.revision, 'next', 'regular', '继续阅读');
    await runStageRequest({ stage: 'story', mode: 'regular', state: later, settings, draft: regular, userInput: regular.userInput },
      config, vault, { stream: false, presetSelection }, ai);
    expect(fetcher).toHaveBeenCalledTimes(before + 2);
    const next = String(fetcher.mock.calls.at(-1)?.[1]?.body);
    for (const id of initialCompanionIds(later)) expect(next).toContain(later.npc[id].identityKey);
    expect(next).not.toContain('companionContext');
  }
});
