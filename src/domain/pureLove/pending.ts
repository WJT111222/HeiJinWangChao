import { fingerprint, type DomainCommand } from '../commands';
import type { TurnDraft } from '../drafts';
import { haremGenderPreference, haremJoinGenderAllowed } from '../harem/schema';
import type { NPC } from '../npc/schema';
import type { GameState } from '../state';
import type { PureLove, PureLoveChange as Change } from './schema';
import { pureLoveDependentIsolationReason, withoutRelationshipWrites } from './relationshipWrites';

export const pureLovePreferenceConflictReason = '确立伴侣关系与当前性别偏好冲突';
export { pureLoveDependentIsolationReason };

type Person = Pick<NPC, 'identityKey' | 'gender' | 'relationshipText'>;

// 关系命令在普通 NPC 变更之后执行。同回合建档和性别补录也要按结算时的身份复核。
function pendingPeople(state: GameState, commands: readonly DomainCommand[]) {
  const pending = new Map<string, Person>();
  for (const command of commands) {
    if (command.type === 'CreateNpc' && !Object.hasOwn(state.npc, command.npc.id)) {
      pending.set(command.npc.id, command.npc);
    } else if (command.type === 'UpdateNpc' && command.changes.gender !== undefined) {
      const person = pending.get(command.npcId) ?? state.npc[command.npcId];
      if (person) pending.set(command.npcId, {
        identityKey: person.identityKey, relationshipText: person.relationshipText, gender: command.changes.gender,
      });
    }
  }
  return (id: string): Person | undefined => pending.get(id) ?? state.npc[id];
}

// A pending write competes with a player correction only on the same
// business record. Never compare prose or infer relationships from it.
function playerCorrections(before: PureLove, after: PureLove) {
  const active = after.activeSegmentId;
  const relationshipChanged = before.activeSegmentId !== active ||
    !!active && before.segments[active]?.status !== after.segments[active].status;
  const inactive = (id: string) => relationshipChanged && active !== id;
  function conflicts(change: Change) {
    if ('relationshipCommandId' in change) return relationshipChanged;
    const id = change.segmentId;
    if ('childNpcId' in change) {
      const child = (love: PureLove) => love.children.find(row => row.childNpcId === change.childNpcId);
      return inactive(id) && !after.segments[id] || fingerprint(child(before)) !== fingerprint(child(after));
    }
    if (inactive(id)) return true;
    const prior = before.segments[id], current = after.segments[id];
    if (change.op === 'livingSituation' || change.op === 'pregnancy')
      return fingerprint(prior?.[change.op]) !== fingerprint(current?.[change.op]);
    const group = change.op === 'keepsake' ? 'keepsakes' : change.op === 'promise' ? 'promises'
      : change.op === 'jointPlan' ? 'jointPlans' : 'timeline';
    const item = (love: PureLove) => love.segments[id]?.[group].find(row => row.id === change.id);
    return fingerprint(item(before)) !== fingerprint(item(after));
  }
  function reconcileWorld(draft: TurnDraft) {
    const world = draft.world ?? draft.inactiveCandidates?.world;
    if (!world) return draft;
    const { result } = world;
    const worldCommands: DomainCommand[] = [];
    let revised = false;
    for (const command of result.worldCommands) {
      if (command.type !== 'ApplyPureLoveBackground') {
        worldCommands.push(command);
        continue;
      }
      const id = command.segmentId;
      if (inactive(id)) {
        revised = true;
        continue;
      }
      const changes = { ...command.changes };
      for (const key of ['activity', 'innerThought', 'longTermGoals'] as const) {
        if (changes[key] === undefined || fingerprint(before.segments[id]?.[key]) === fingerprint(after.segments[id]?.[key])) continue;
        delete changes[key];
        revised = true;
      }
      if (changes.activity || changes.innerThought !== undefined || changes.longTermGoals) worldCommands.push({ ...command, changes });
    }
    const removeRequest = result.diaryRequest && inactive(result.diaryRequest.segmentId);
    if (!revised && !removeRequest) return draft;
    const next = { ...result, worldCommands, unresolved: [...result.unresolved, '已保留玩家修正，忽略过期的伴侣建议。'] };
    if (removeRequest) delete next.diaryRequest;
    if (result.settlement) next.settlement = { ...result.settlement,
      accepted: worldCommands.length + result.taskCommands.length + result.eventCommands.length };
    const updated = { ...world, result: next };
    return draft.world ? { ...draft, world: updated } : { ...draft, inactiveCandidates: { ...draft.inactiveCandidates, world: updated } };
  }
  return { conflicts, reconcileWorld };
}

/** 复核玩家修正和待确立的新关系。偏好变化不影响现役正式关系。 */
export function reconcilePendingPureLove(state: GameState, draft: TurnDraft, before?: PureLove): TurnDraft {
  if (state.relationshipMode !== 'pureLove' || !state.pureLove) return draft;
  const corrections = before && playerCorrections(before, state.pureLove);
  if (corrections) draft = corrections.reconcileWorld(draft);
  // 同一阶段只能在当前候选或停用缓存中出现一次。
  const candidate = draft.entities ?? draft.inactiveCandidates?.entities;
  if (!candidate) return draft;
  const result = candidate.result;
  const changes = result.commands.flatMap(c => c.type === 'ApplyPureLoveChanges' ? c.changes : []);
  if (!changes.length) return draft;

  const personFor = pendingPeople(state, result.commands);
  const preference = haremGenderPreference(state);
  const current = state.pureLove;
  const active = current?.activeSegmentId ? current.segments[current.activeSegmentId] : undefined;
  const blocked = new Map<string, Change>();
  const rejected = new Set<Change>();
  // A rejected upgrade of an existing unconfirmed archive leaves that archive
  // available for independent shared records and World observations.
  const dependsOnNewSegment = ({ segmentId, npcId, identityKey }: Pick<Change, 'segmentId' | 'npcId' | 'identityKey'>) => {
    const prior = blocked.get(segmentId);
    return active?.id !== segmentId && prior?.npcId === npcId && prior.identityKey === identityKey;
  };
  const rejectedSuggestions = [...result.rejectedSuggestions];
  for (const change of changes) {
    const { npcId, identityKey, segmentId } = change;
    const prior = blocked.get(segmentId);
    if (corrections?.conflicts(change)) {
      rejectedSuggestions.push({ reason: '玩家已修正该伴侣记录，忽略过期建议。', reference: npcId });
    } else if (prior?.npcId === npcId && prior.identityKey === identityKey) {
      if (!('relationshipCommandId' in change) && !dependsOnNewSegment(change)) continue;
      rejectedSuggestions.push({ reason: pureLoveDependentIsolationReason, reference: npcId });
    } else {
      if (change.op !== 'establish') continue;
      if (active?.id === segmentId && active.npcId === npcId &&
          active.identityKey === identityKey && active.status !== 'unconfirmed') continue;
      const person = personFor(npcId);
      // 身份错误、性别未知仍交由原资格校验，不误报为偏好发生变化。
      if (person?.identityKey !== identityKey || !person.gender || person.gender === 'unknown' ||
          haremJoinGenderAllowed(preference, person.gender)) continue;
      blocked.set(segmentId, change);
      rejectedSuggestions.push({ reason: pureLovePreferenceConflictReason, reference: npcId });
    }
    rejected.add(change);
  }
  if (!rejected.size) return draft;

  const links = new Map<string, string>();
  for (const change of rejected)
    if ('relationshipCommandId' in change) links.set(change.relationshipCommandId, change.npcId);
  // Several transitions may share one final description. Rejecting only the
  // last transition would otherwise leave that rejected final description live.
  for (const change of changes) {
    if (rejected.has(change) || !('relationshipCommandId' in change) || links.get(change.relationshipCommandId) !== change.npcId) continue;
    rejected.add(change);
    rejectedSuggestions.push({ reason: pureLoveDependentIsolationReason, reference: change.npcId });
  }
  const keptCommands: DomainCommand[] = [];
  for (const command of result.commands) {
    if (command.type !== 'ApplyPureLoveChanges') keptCommands.push(command);
    else {
      const kept = command.changes.filter(change => !rejected.has(change));
      if (kept.length) keptCommands.push({ ...command, changes: kept });
    }
  }
  const commands = withoutRelationshipWrites(state, keptCommands, links, rejectedSuggestions);

  const next = { ...result, commands, rejectedSuggestions };
  if (result.settlement) {
    const removed = result.commands.length - commands.length;
    next.settlement = { ...result.settlement, accepted: Math.max(0, result.settlement.accepted - removed) };
  }
  const entities = { ...candidate, result: next };
  const revised = draft.entities ? { ...draft, entities } : { ...draft, inactiveCandidates: { ...draft.inactiveCandidates, entities } };

  const world = draft.world ?? draft.inactiveCandidates?.world;
  if (!world) return revised;
  const worldCommands = world.result.worldCommands.filter(command => {
    if (command.type !== 'ApplyPureLoveBackground' || !dependsOnNewSegment(command)) return true;
    rejectedSuggestions.push({ reason: pureLoveDependentIsolationReason, reference: command.npcId });
    return false;
  });
  const removed = world.result.worldCommands.length - worldCommands.length;
  if (!removed) return revised;
  const resultAfter = { ...world.result, worldCommands };
  if (resultAfter.settlement) resultAfter.settlement = {
    ...resultAfter.settlement, accepted: Math.max(0, resultAfter.settlement.accepted - removed),
  };
  const updatedWorld = { ...world, result: resultAfter };
  return draft.world ? { ...revised, world: updatedWorld }
    : { ...revised, inactiveCandidates: { ...revised.inactiveCandidates, world: updatedWorld } };
}
