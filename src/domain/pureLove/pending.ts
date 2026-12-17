import type { DomainCommand } from '../commands';
import type { TurnDraft } from '../drafts';
import { haremGenderPreference, haremJoinGenderAllowed } from '../harem/schema';
import type { NPC } from '../npc/schema';
import type { GameState } from '../state';
import type { PureLoveChange as Change } from './schema';

export const pureLovePreferenceConflictReason = '确立伴侣关系与当前性别偏好冲突';
export const pureLoveDependentIsolationReason = '伴侣关系未确立，依赖操作已隔离';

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

/** 仅复核待确立的新关系。现役正式关系即使不再符合偏好，也可照常变更和结束。 */
export function reconcilePendingPureLove(state: GameState, draft: TurnDraft): TurnDraft {
  // 同一阶段只能在当前候选或停用缓存中出现一次。
  const candidate = draft.entities ?? draft.inactiveCandidates?.entities;
  if (state.relationshipMode !== 'pureLove' || !candidate) return draft;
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
    if (prior?.npcId === npcId && prior.identityKey === identityKey) {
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
  for (const change of changes)
    if (!rejected.has(change) && 'relationshipCommandId' in change) links.delete(change.relationshipCommandId);
  const descriptions = new Map<string, string>();
  const commands: DomainCommand[] = [];
  for (const command of result.commands) {
    if (command.type === 'ApplyPureLoveChanges') {
      const kept = command.changes.filter(change => !rejected.has(change));
      if (kept.length) commands.push({ ...command, changes: kept });
      continue;
    }
    // CreateNpc 的关系描述是建档必填资料。仅剥离明确关联的 UpdateNpc 字段。
    if (command.type === 'UpdateNpc' && command.changes.relationshipText !== undefined) {
      const { npcId } = command;
      if (links.get(command.commandId) === npcId) {
        rejectedSuggestions.push({ reason: pureLoveDependentIsolationReason, reference: npcId });
        const fields = { ...command.changes };
        delete fields.relationshipText;
        // 好感变化必须附带关系说明，沿用该人物此前最后一条仍有效的描述。
        if (command.affinityChange) fields.relationshipText = descriptions.get(npcId) ?? personFor(npcId)?.relationshipText;
        if (Object.keys(fields).length || command.activeGoals !== undefined) commands.push({ ...command, changes: fields });
        continue;
      }
      descriptions.set(npcId, command.changes.relationshipText);
    }
    commands.push(command);
  }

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
