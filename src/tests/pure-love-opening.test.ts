import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { pendingOpeningClock } from '../domain/openingTime';
import { emptyPureLove, relationshipMode } from '../domain/pureLove/schema';
import type { GameState } from '../domain/state';
import { SaveRepository } from '../services/storage/saveRepository';
import {
  buildCreationState, createProfileSave, CreationDraftSchema, openingPartnerIssue, selectOpeningPartner, validateStep,
  type CompanionDraft, type Creation,
} from '../ui/creation/model';
import { applyOpeningPack, OpeningPackSchema, openingSettings } from '../ui/creation/openingPacks';
import { defaultSettings } from '../ui/settings/model';
import { initialCompanionCreation, legacySingleCompanionCreation } from './fixtures/initialCompanions';
import { completeDraft, submission } from './fixtures/turn';

function opening(): Creation & { companions: CompanionDraft[] } {
  const form = structuredClone(initialCompanionCreation(2));
  // 同名角色不共享身份。选中的第二张卡也可能在建档前被调整到首位。
  const [other, selected] = form.companions;
  other.fields.name = selected.fields.name;
  return { ...form, relationshipMode: 'pureLove', companions: [
    { ...other, gender: 'female' }, { ...selected, gender: 'female', openingPartner: {} },
  ] };
}

function active(state: GameState) {
  const love = state.pureLove!;
  expect(Object.keys(love.segments)).toEqual([love.activeSegmentId]);
  return love.segments[love.activeSegmentId!];
}

it.each(['exploration', 'adventure'] as const)('%s 下旧档与显式后宫均不建立伴侣档案，纯爱未指定时保留空档', async playMode => {
  const repo = await SaveRepository.open('opening-modes', new IDBFactory());
  try {
    for (const mode of [undefined, 'harem', 'pureLove'] as const) {
      const form = { ...legacySingleCompanionCreation(), saveId: mode ?? 'legacy', playMode, relationshipMode: mode };
      const restored = CreationDraftSchema.parse(JSON.parse(JSON.stringify(form)));
      const state = await createProfileSave(repo, restored, defaultSettings());
      expect(state.playMode?.kind).toBe(playMode);
      expect(relationshipMode(state)).toBe(mode ?? 'harem');
      if (!mode) expect(state).not.toHaveProperty('relationshipMode');
      expect(state.pureLove).toEqual(mode === 'pureLove' ? emptyPureLove() : undefined);
      expect(state.npc.companion.gender).toBeUndefined();
      expect(await repo.load(state.saveId)).toEqual(state);
    }
  } finally { repo.close(); }
});

it('旧开局缺失草稿时可按默认后宫补齐，重新建档不能切换成纯爱', async () => {
  const repo = await SaveRepository.open('opening-legacy', new IDBFactory());
  const form = legacySingleCompanionCreation(), settings = defaultSettings();
  try {
    const original = await repo.create(buildCreationState(form, settings));
    await expect(createProfileSave(repo, { ...form, relationshipMode: 'pureLove' }, settings))
      .rejects.toMatchObject({ code: 'CREATION_CONFLICT' });
    expect(await repo.loadDraft(form.saveId)).toBeUndefined();
    await createProfileSave(repo, { ...form, relationshipMode: 'harem' }, settings);
    expect(await repo.load(form.saveId)).toEqual(original);
    expect((await repo.loadDraft(form.saveId))?.turnKind).toBe('opening');
  } finally { repo.close(); }
});

it.each([
  ['female', 'female', true], ['female', 'male', false], ['male', 'female', false], ['male', 'male', true],
  ['any', 'female', true], ['any', 'male', true], ['any', 'unknown', false], ['any', undefined, false],
] as const)('开局只用已确认性别，私密偏好 %s、角色性别 %s', (preference, gender, allowed) => {
  const form = opening();
  form.haremGenderPreference = preference;
  form.companions[1].gender = gender;
  if (!gender || gender === 'unknown') form.companions[1].fields.identity = '女性记者';
  const build = () => buildCreationState(form, defaultSettings());
  if (!allowed) expect(build).toThrow();
  else {
    const state = build();
    expect(state.haremGenderPreference).toBe(preference);
    expect(state.npc[form.companions[1].id].gender).toBe(gender);
    expect(active(state).npcId).toBe(form.companions[1].id);
  }
});

it('已知开局时间时按现有生日规则复核成年资格', () => {
  const form = opening();
  const card = form.companions[1];
  // 已确认的完整生日优先于表单中的年龄，开局日为 2026-10-18。
  card.fields.background = '生日为2008年10月19日';
  expect(openingPartnerIssue(form, card)).toContain('18 岁');
  expect(() => buildCreationState(form, defaultSettings())).toThrow();
  card.fields.background = '生日为2008年10月18日';
  expect(openingPartnerIssue(form, card)).toBeUndefined();
  const state = buildCreationState(form, defaultSettings());
  expect(state.npc[active(state).npcId].age).toBe(18);
});

it('同名同伴按卡片身份改选，返回后宫或取消指定只清除标记', () => {
  const form = opening();
  form.companions[1].openingPartner = { status: 'married' };
  const before = structuredClone(form);
  const cards = selectOpeningPartner(form.companions, form.companions[0].id);
  expect(cards[0].openingPartner).toEqual({});
  expect(cards[1]).not.toHaveProperty('openingPartner');
  const unmarked = selectOpeningPartner(cards);
  expect(unmarked).toEqual(selectOpeningPartner(form.companions));
  expect(unmarked.map(card => card.fields)).toEqual(form.companions.map(card => card.fields));
  expect(form).toEqual(before);
  expect(buildCreationState({ ...form, companions: unmarked, relationshipMode: 'harem' }, defaultSettings()).npc)
    .toEqual(buildCreationState(form, defaultSettings()).npc);
});

it('同伴步骤即时提示资料缺失与偏好冲突，未指定的人物照常保留', () => {
  const form = opening();
  const row = form.companions[1];
  form.openingTimePending = true;
  row.gender = undefined;
  expect(() => validateStep(form)).toThrow('选择同伴性别');
  row.gender = 'male';
  row.fields.age = '';
  expect(() => validateStep(form)).toThrow('18 岁');
  row.fields.age = '17';
  expect(() => validateStep(form)).toThrow('18 岁');
  row.fields.age = '18';
  expect(() => validateStep(form)).toThrow('偏好不符');
  form.haremGenderPreference = 'male';
  expect(() => validateStep(form)).not.toThrow();
  delete row.openingPartner;
  row.fields.age = '';
  delete row.gender;
  expect(() => validateStep(form)).not.toThrow();
});

it('开局绑定条件不符或身份枚举无效时，不会留下半份存档或草稿', async () => {
  const repo = await SaveRepository.open('opening-invalid', new IDBFactory());
  try {
    for (const scenario of ['harem', 'double', 'minor', 'unknown', 'preference', 'invalidStatus']) {
      const form = opening();
      if (scenario === 'harem') form.relationshipMode = 'harem';
      if (scenario === 'double') form.companions[0].openingPartner = {};
      if (scenario === 'minor') form.companions[1].fields.age = '17';
      if (scenario === 'unknown') form.companions[1].fields.age = '';
      if (scenario === 'preference') form.companions[1].gender = 'male';
      if (scenario === 'invalidStatus') Object.assign(form.companions[1].openingPartner!, { status: 'unknown' });
      await expect(createProfileSave(repo, form, defaultSettings())).rejects.toThrow();
      expect(await repo.list()).toHaveLength(0);
      expect(await repo.loadDraft(form.saveId)).toBeUndefined();
    }
  } finally { repo.close(); }
});

it('勾选跟随同伴卡片稳定身份，单方喜欢不升级关系，NPC 与原始创角档案保持不变', async () => {
  const form = opening();
  form.companions.reverse();
  const chosen = form.companions[0];
  chosen.fields.relationship = '多年的同事，单方面暗恋主角';
  const unselected = structuredClone(form);
  delete unselected.companions[0].openingPartner;
  const baseline = buildCreationState(unselected, defaultSettings());
  expect(baseline.pureLove).toEqual(emptyPureLove());
  const repo = await SaveRepository.open('opening-identity', new IDBFactory());
  try {
    const state = await createProfileSave(repo, form, defaultSettings());
    const original = await repo.loadGame(state.saveId);
    expect(original.draft?.turnKind).toBe('opening');
    expect(original.state.npc).toEqual(baseline.npc);
    expect(original.state.initialCompanionProfiles).toEqual(baseline.initialCompanionProfiles);
    expect(original.state.contactNpcIds).toEqual(form.companions.map(card => card.id));
    expect(active(original.state)).toMatchObject({
      origin: 'opening', status: 'unconfirmed', npcId: chosen.id, identityKey: baseline.npc[chosen.id].identityKey,
    });
    expect(active(original.state).history[0].turnId).toBe(original.draft!.turnId);
    expect(original.state.npc[chosen.id].affinityConfirmed).toBeUndefined();
  } finally { repo.close(); }
});

it.each([
  ['dating', '与主角已正式确立恋爱关系'], ['engaged', '与主角已订婚'], ['married', '与主角已结婚'],
] as const)('开局明确确认既有关系 %s，创角草稿和开局包重建后绑定新身份', (status, relationship) => {
  const form = opening();
  const selected = form.companions[1];
  selected.fields.relationship = relationship;
  selected.openingPartner = { status };
  const restored = CreationDraftSchema.parse(JSON.parse(JSON.stringify(form)));
  const original = buildCreationState(restored, defaultSettings());
  expect(active(original)).toMatchObject({ status, npcId: selected.id });
  expect(original.npc[selected.id].relationshipText).toBe(relationship);
  const pack = OpeningPackSchema.parse({
    version: 1, id: crypto.randomUUID(), name: '沿江旧友', settings: openingSettings(restored),
  });
  expect(pack.settings.companions![1]).not.toHaveProperty('id');
  const replay = applyOpeningPack(pack);
  const rebound = buildCreationState(replay, defaultSettings());
  const newId = replay.companions![1].id;
  expect(newId).not.toBe(selected.id);
  expect(active(rebound)).toMatchObject({ status, npcId: newId, identityKey: rebound.npc[newId].identityKey });
  expect(active(rebound).identityKey).not.toBe(active(original).identityKey);
});

it('首次写草稿中断仍保留同一份开局人物与绑定，重试和首次结算均不重复建立关系段落', async () => {
  const form = opening();
  form.openingTimePending = true;
  form.worldClock = pendingOpeningClock;
  const repo = await SaveRepository.open('opening-retry', new IDBFactory());
  const draftWrite = vi.spyOn(repo, 'saveDraft').mockRejectedValueOnce(new Error('模拟开局草稿写失败'));
  try {
    await expect(createProfileSave(repo, form, defaultSettings())).rejects.toThrow('模拟开局草稿写失败');
    const stored = await repo.loadGame(form.saveId);
    expect(stored.draft).toBeUndefined();
    const partner = active(stored.state);
    expect(partner.identityKey).toBe(stored.state.npc[form.companions[1].id].identityKey);
    expect(await createProfileSave(repo, form, defaultSettings())).toEqual(stored.state);
    const startAt = '2026-03-12T08:00:00+08:00', endAt = '2026-03-12T08:05:00+08:00';
    const draft = await completeDraft(repo, {
      narrative: '林舟读了五分钟晨报。', summary: '林舟读报。',
      variableGuide: [{ group: 'time', subjectHint: 'time:opening', observedFact: JSON.stringify({ startAt, endAt }) }],
      variables: { commands: [{ type: 'SetWorldClock', commandId: 'clock', worldClock: endAt, evidence: '读报五分钟' }],
        rejectedSuggestions: [], unresolved: [] },
      world: { worldCommands: [], eventCommands: [], taskCommands: [], visibleHooks: [], unresolved: [] },
    });
    const { state } = await repo.commitTurn(submission(draft, ''));
    expect(active(state)).toMatchObject({ id: partner.id, identityKey: partner.identityKey, status: 'unconfirmed' });
    expect(active(state).history[0].at).toBe(startAt);
    expect((await repo.commitTurn(submission(draft, ''))).replayed).toBe(true);
    expect(await repo.load(state.saveId)).toEqual(state);
  } finally { draftWrite.mockRestore(); repo.close(); }
});

it.each(['单方面暗恋主角', '她只是同事，工作关系融洽', '与主角已结婚'])('开局只读取明确指定的正式身份，保留 NPC 原文，%s', relationship => {
  const form = opening();
  form.companions[1].fields.relationship = relationship;
  const unconfirmed = buildCreationState(form, defaultSettings());
  expect(active(unconfirmed).status).toBe('unconfirmed');
  form.companions[1].openingPartner = { status: 'dating' };
  const selected = buildCreationState(form, defaultSettings());
  expect(active(selected).status).toBe('dating');
  expect(selected.npc).toEqual(unconfirmed.npc);
  expect(selected.npc[active(selected).npcId].relationshipText).toBe(relationship);
});
