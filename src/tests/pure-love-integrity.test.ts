import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { removeListEntry } from '../domain/listRemoval';
import { npcRemovalReason } from '../domain/npc/removal';
import { pendingOpeningClock } from '../domain/openingTime';
import { assertSaveBindings, samePlayMode } from '../domain/playMode';
import { editableVariablePath, editAtPath, validateVariableEdit } from '../domain/playerVariables';
import { changeManualPartner } from '../domain/pureLove/apply';
import { emptyPureLove } from '../domain/pureLove/schema';
import { GameStateSchema } from '../domain/state';
import { SaveRepository } from '../services/storage/saveRepository';
import { buildCreationState } from '../ui/creation/model';
import { defaultSettings } from '../ui/settings/model';
import { game, gameTime, npc } from './fixtures/game';
import { initialCompanionCreation } from './fixtures/initialCompanions';
import { phoneGame } from './fixtures/phone';

function withPartner() {
  const state = phoneGame();
  delete state.harem;
  state.relationshipMode = 'pureLove';
  state.pureLove = emptyPureLove();
  for (const id of ['partner', 'daughter', 'colleague']) state.npc[id].onScene = false;
  changeManualPartner(state, { npcId: 'partner', identityKey: state.npc.partner.identityKey });
  return GameStateSchema.parse(state);
}

it('同一存档的情感模式独立于探索和冒险，缺省和显式后宫相同', () => {
  const legacy = game();
  delete legacy.relationshipMode;
  const harem = { ...legacy, relationshipMode: 'harem' as const };
  const pure = { ...legacy, relationshipMode: 'pureLove' as const, pureLove: emptyPureLove() };
  expect(() => assertSaveBindings(legacy, harem)).not.toThrow();
  expect(legacy).not.toHaveProperty('relationshipMode');
  expect(samePlayMode(legacy, pure)).toBe(true);
  const conflict = expect.objectContaining({ code: 'RELATIONSHIP_MODE_CONFLICT' });
  expect(() => assertSaveBindings(legacy, pure)).toThrow(conflict);
  expect(() => assertSaveBindings(pure, harem)).toThrow(conflict);
  const adventure = { ...pure, playMode: { kind: 'adventure' as const, cityWorldview: '港城' } };
  expect(() => assertSaveBindings(pure, adventure)).toThrow(expect.objectContaining({ code: 'PLAY_MODE_CONFLICT' }));
  expect(() => assertSaveBindings(adventure, { ...harem, playMode: adventure.playMode })).toThrow(conflict);
});

it('旧档仍可编辑后宫字段，保留旧妊娠记录且不写入新模式字段', () => {
  const state = phoneGame();
  delete state.relationshipMode;
  const member = state.harem!.members.partner;
  member.pregnancy = { status: 'ended', visibility: 'internal', at: state.worldClock, turnId: 'evening', reason: '旧记录' };
  const path = ['harem', 'members', 'partner', 'changes', '0', 'reason'];
  expect(editableVariablePath(path, state)).toBe(true);
  const next = validateVariableEdit(state, editAtPath(state, '/' + path.join('/'), '更正说明'));
  expect(next.harem!.members.partner.changes[0].reason).toBe('更正说明');
  expect(next.harem!.members.partner.pregnancy).toEqual(member.pregnancy);
  expect(next).not.toHaveProperty('relationshipMode');
  expect(next).not.toHaveProperty('pureLove');
  expect(() => validateVariableEdit(state, { ...state, relationshipMode: 'pureLove', pureLove: emptyPureLove() })).toThrow(/只读/);
});

it('玩家首次填写开局时钟时同步伴侣记录，再编辑时间不重写最初记录', () => {
  const form = initialCompanionCreation(1);
  const pending = buildCreationState({ ...form, relationshipMode: 'pureLove', worldClock: pendingOpeningClock,
    openingTimePending: true, companions: [{ ...form.companions[0], gender: 'female', openingPartner: {} }] }, defaultSettings());
  const id = pending.pureLove!.activeSegmentId!;
  const resolved = validateVariableEdit(pending, editAtPath(pending, '/worldClock', gameTime));
  expect(resolved.openingTimePending).toBeUndefined();
  expect(resolved.pureLove!.segments[id].history[0].at).toBe(gameTime);
  expect(pending.pureLove!.segments[id].history[0].at).toBe(pendingOpeningClock);
  const later = validateVariableEdit(resolved, editAtPath(resolved, '/worldClock', '2026-10-19T09:00:00+08:00'));
  expect(later.pureLove).toEqual(resolved.pureLove);
});

it('通用变量写入不能切换模式、替换关系档案、注入后宫或重建伴侣身份，拒绝时保留所有原数据', async () => {
  const state = withPartner();
  const repo = await SaveRepository.open('pure-love-editor', new IDBFactory());
  try {
    const backup = { state };
    await repo.importBackup(backup, (await repo.compareBackup(backup)).confirmation);
    const original = await repo.loadVariableSnapshot(state.saveId);
    const before = original.state;
    for (const path of [['relationshipMode'], ['pureLove'], ['pureLove', 'segments'], ['harem', 'members']])
      expect(editableVariablePath(path, before)).toBe(false);
    const replacement = { ...npc('partner'), identityKey: 'unrelated', name: before.npc.partner.name };
    for (const candidate of [
      { ...before, relationshipMode: 'harem', pureLove: undefined },
      { ...before, pureLove: emptyPureLove() },
      { ...before, harem: { members: {}, pairs: [], children: [] } },
      editAtPath(before, '/npc/partner', replacement),
    ]) await expect(repo.savePlayerVariables(original, { ...candidate, title: '不应写入' })).rejects.toThrow(/只读/);
    expect(await repo.loadVariableSnapshot(state.saveId)).toEqual(original);

    const revised = editAtPath(before, '/npc/partner/name', '方佳宁');
    revised.haremGenderPreference = 'male';
    const saved = await repo.savePlayerVariables(original, revised);
    expect(saved.state.npc.partner).toEqual({ ...before.npc.partner, name: '方佳宁' });
    expect(saved.state.haremGenderPreference).toBe('male');
    expect(saved.state.pureLove).toEqual(before.pureLove);
  } finally { repo.close(); }
});

it.each([false, true])('人物列表与变量编辑均保留被引用的 NPC，已归档=%s', archived => {
  const state = withPartner();
  if (archived) changeManualPartner(state, null);
  const deleted = structuredClone(state);
  delete deleted.npc.partner;
  const blocked = expect.objectContaining({ code: 'NPC_REMOVAL' });
  expect(npcRemovalReason(state, 'partner')).toBeDefined();
  expect(() => removeListEntry(state, { kind: 'npc', id: 'partner' })).toThrow(blocked);
  expect(() => validateVariableEdit(state, deleted)).toThrow(blocked);
  expect(GameStateSchema.safeParse(editAtPath(state, '/npc/partner/identityKey', 'new-person')).success).toBe(false);

  state.npc.colleague.name = state.npc.partner.name;
  const next = removeListEntry(state, { kind: 'npc', id: 'colleague' });
  expect(next.npc.colleague).toBeUndefined();
  expect(next.npc.partner).toEqual(state.npc.partner);
  expect(next.pureLove).toEqual(state.pureLove);
});

it('解绑后仍保留亲子引用与日记，人物删除提示不公开内部关系', () => {
  const state = withPartner();
  const love = state.pureLove!, segmentId = love.activeSegmentId!;
  const source = { segmentId, at: state.worldClock, turnId: 'evening' };
  love.children.push({ ...source, parentNpcId: 'partner', childNpcId: 'daughter',
    childIdentityKey: state.npc.daughter.identityKey, protagonistParentage: 'confirmed',
    kinship: 'adoptive', visibility: 'internal', reason: '已办理收养' });
  love.diaries.push({ ...source, id: 'first', npcId: 'partner', identityKey: state.npc.partner.identityKey, body: '旧日记原文' });
  changeManualPartner(state, null);
  const archived = GameStateSchema.parse(state);
  expect(archived.pureLove!.children).toHaveLength(1);
  expect(archived.pureLove!.diaries[0].body).toBe('旧日记原文');
  expect(npcRemovalReason(archived, 'daughter')).not.toMatch(/收养|子女|伴侣/);
  const blocked = expect.objectContaining({ code: 'NPC_REMOVAL' });
  expect(() => removeListEntry(archived, { kind: 'npc', id: 'daughter' })).toThrow(blocked);
  const revised = structuredClone(archived);
  delete revised.npc.daughter;
  expect(() => validateVariableEdit(archived, revised)).toThrow(blocked);
  expect(() => validateVariableEdit(archived, editAtPath(archived, '/pureLove/diaries', []))).toThrow(/只读/);
});
