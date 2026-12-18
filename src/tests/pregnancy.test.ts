
import { expect, it } from 'vitest';
import { commitCommands, DomainCommandSchema } from '../domain/commands';
import { householdContext, playerHousehold } from '../domain/harem/projection';
import { validateVariableEdit } from '../domain/playerVariables';
import { resolvePartnerOpeningClock } from '../domain/pureLove/apply';
import { assertPartnerSources } from '../domain/pureLove/validation';
import { diaryContext } from '../domain/pureLove/diaryContext';
import { pureLoveContext } from '../domain/pureLove/projection';
import { GameStateSchema } from '../domain/state';
import { buildCreationState, newCreation } from '../ui/creation/model';
import { defaultSettings } from '../ui/settings/model';
import { playerView } from '../ui/panels/playerView';
import { backupSummary, parseBackup, serializeBackup } from '../services/storage/backup';
import { householdFixture } from './fixtures/harem';
import { npc } from './fixtures/game';
import { initialCompanionCreation } from './fixtures/initialCompanions';
import { partnerAlbum } from './fixtures/partnerAlbum';

const confirmed = { status: 'confirmed', visibility: 'player_known' } as const;

it('混合后宫逐人采用妊娠变化，旧记录按实际性别投影，偏好不影响原成员', () => {
  const state = householdFixture(2);
  state.npc['family-1'].gender = 'male';
  state.haremGenderPreference = 'male';
  const command = DomainCommandSchema.parse({
    type: 'ApplyHaremChanges', commandId: 'mixed', evidence: '家庭消息', expectedRevision: state.revision,
    changes: ['family-0', 'family-1'].map(npcId => ({ op: 'pregnancy', npcId, value: confirmed, reason: '确认' })),
  });
  const next = commitCommands(state, 'mixed-turn', state.revision, [command]);
  const harem = next.harem!;
  expect(harem.members['family-0'].pregnancy).toMatchObject({ ...confirmed, turnId: 'mixed-turn' });
  expect(harem.members['family-1'].pregnancy).toBeUndefined();
  // Earlier raw edits could have included a male record. Retain the bytes, omit the projection.
  harem.members['family-1'].pregnancy = harem.members['family-0'].pregnancy;
  expect(playerHousehold(harem, next.npc).members['family-1'].pregnancy).toBeUndefined();
  expect(householdContext(harem, next.npc, true, '').members.find(row => row.npcId === 'family-1')?.pregnancy).toBeUndefined();
  expect(GameStateSchema.parse(next).harem?.members['family-1'].pregnancy).toEqual(harem.members['family-1'].pregnancy);
});

it('手动后宫变量可补录和清除妊娠，其他记录保持原值', () => {
  const state = householdFixture(2);
  const input = structuredClone(state);
  Object.assign(input.harem!.members['family-0'], { pregnancy: confirmed });
  const saved = validateVariableEdit(state, input);
  expect(saved.harem!.members['family-0'].pregnancy).toMatchObject({ ...confirmed, turnId: 'player-edit', at: state.worldClock });
  expect(saved.npc).toEqual(state.npc);
  const cleared = structuredClone(saved);
  delete cleared.harem!.members['family-0'].pregnancy;
  expect(validateVariableEdit(saved, cleared).harem).toEqual(state.harem);
});

it('伴侣妊娠结束由单独命令登记子女，历史段落可随备份恢复', async () => {
  const state = partnerAlbum();
  const segment = state.pureLove!.segments.reunion;
  state.haremGenderPreference = 'male';
  state.npc.baby = { ...npc('baby'), age: 0, onScene: false };
  const target = { segmentId: segment.id, npcId: segment.npcId, identityKey: segment.identityKey };
  const batch = (current: typeof state, id: string, changes: object[]) => {
    const command = DomainCommandSchema.parse({ type: 'ApplyPureLoveChanges', commandId: id, expectedRevision: current.revision,
      evidence: '按剧情更新档案', changes: changes.map(change => ({ ...target, ...change })) });
    return commitCommands(current, current.journal.at(-1)!.turnId, current.revision, [command], current.updatedAt,
      undefined, undefined, [], { entityCommands: [command] });
  };
  const due = batch(state, 'expecting', [{ op: 'pregnancy', value: { ...confirmed, estimatedDueAt: state.worldClock } }]);
  expect(due.pureLove!.children).toEqual(state.pureLove!.children);
  expect(pureLoveContext(due, 'story', new Set())?.active?.pregnancy).toMatchObject(confirmed);
  const ended = { status: 'ended', outcome: 'birth', visibility: 'player_known' } as const;
  const delivered = batch(due, 'ended', [{ op: 'pregnancy', value: ended }]);
  expect(delivered.pureLove!.children).toEqual(state.pureLove!.children);
  const registered = batch(delivered, 'child', [{ op: 'child', childNpcId: 'baby',
    childIdentityKey: state.npc.baby.identityKey, kinship: 'biological', visibility: 'player_known', bornAt: state.worldClock }]);
  expect(registered.pureLove?.children.at(-1)).toMatchObject({ childNpcId: 'baby', segmentId: segment.id });
  const request = { ...target, reason: '记录今天的生活' };
  expect(JSON.parse(diaryContext(registered, request)).pregnancy).toMatchObject(ended);

  const historical = structuredClone(registered);
  const saved = historical.pureLove!.segments.reunion;
  saved.status = 'ended';
  saved.history.push({ at: historical.worldClock, turnId: historical.journal.at(-1)!.turnId,
    status: 'ended', endedBy: 'divorce', reason: '关系结束' });
  delete historical.pureLove!.activeSegmentId;
  expect(playerView(historical).pureLove?.previous.find(row => row.id === saved.id)?.pregnancy).toMatchObject(ended);
  const exported = await serializeBackup([{ state: historical, summary: backupSummary(historical) }], '妊娠测试');
  const { entries: [restored] } = await parseBackup(exported);
  expect(restored.ok && restored.state.pureLove).toEqual(historical.pureLove);
});

it('开局未结算也能补录妊娠，确认开局时间后沿用原来源回合', () => {
  const form = initialCompanionCreation(1);
  const opening = buildCreationState({
    ...form, relationshipMode: 'pureLove', openingTimePending: true, worldClock: newCreation().worldClock,
    companions: [{ ...form.companions[0], gender: 'female', openingPartner: {} }],
  }, defaultSettings());
  const input = structuredClone(opening);
  const id = input.pureLove!.activeSegmentId!;
  const start = '2026-10-18T08:00:00+08:00';
  Object.assign(input.pureLove!.segments[id], { pregnancy: { ...confirmed, confirmedAt: start } });
  const edited = validateVariableEdit(opening, input);
  expect(edited.pureLove!.segments[id].pregnancy?.at).toBe(opening.worldClock);
  const projected = { ...edited, worldClock: start, openingTimePending: undefined };
  resolvePartnerOpeningClock(projected);
  expect(GameStateSchema.parse(projected).pureLove!.segments[id].pregnancy).toMatchObject({
    ...confirmed, at: start, confirmedAt: start, turnId: projected.pureLove!.segments[id].history[0].turnId,
  });
  expect(() => assertPartnerSources(projected)).not.toThrow();
});
