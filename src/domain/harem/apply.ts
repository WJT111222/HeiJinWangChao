import type { z } from 'zod';
import { requireData } from '../common';
import { pregnancyIssue } from '../pregnancy';
import type { GameState } from '../state';
import { currentStanding, haremGenderPreference, haremJoinGenderAllowed, type Harem, type HaremBackgroundCommandSchema, type HaremCommandSchema } from './schema';
import { householdIssue } from './validation';

// commitCommands owns the parsed working copy. No intermediate operation writes to storage.
export const haremPreferenceConflictReason = '后宫加入与当前性别偏好冲突';
export const haremDependentIsolationReason = '后宫加入被拒绝，依赖指令已隔离';

type Suggestion = { reason: string; reference?: string };
type LooseNpc = { id?: string; identityKey?: string; gender?: string };
type LooseChange = {
  op?: string;
  npcId?: string;
  identityKey?: string;
  childNpcId?: string;
  value?: { leftNpcId?: string; rightNpcId?: string; parentNpcId?: string; childNpcId?: string };
};
type LooseCommand = { type?: string; commandId?: string; changes?: unknown; npc?: LooseNpc };
type LooseSettlement = { accepted?: number; skipped?: unknown; formatWarning?: true };
type LooseResult = {
  commands?: LooseCommand[];
  worldCommands?: LooseCommand[];
  taskCommands?: LooseCommand[];
  eventCommands?: LooseCommand[];
  rejectedSuggestions?: Suggestion[];
  settlement?: LooseSettlement;
};
type LooseCandidate = { result?: LooseResult };
type LooseScope = { entities?: LooseCandidate; variables?: LooseCandidate; world?: LooseCandidate };
type LooseDraft = LooseScope & { inactiveCandidates?: LooseScope };
type PendingPerson = { identityKey?: string; gender?: string; conflict: boolean };

const commandListKeys = ['commands', 'worldCommands', 'taskCommands', 'eventCommands'] as const;
const stages = ['entities', 'variables', 'world'] as const;
const haremCommandTypes = new Set(['ApplyHaremChanges', 'ApplyHaremBackground']);

function scopesOf(draft: LooseDraft): LooseScope[] {
  return draft.inactiveCandidates ? [draft, draft.inactiveCandidates] : [draft];
}

function resultsOf(scope: LooseScope) {
  return [scope.entities?.result, scope.variables?.result, scope.world?.result].filter((result): result is LooseResult => Boolean(result));
}

/** 正式档案优先。只有存档里还没有这个 id 时，才读取本回合尚未提交的 CreateNpc。 */
function rememberPendingNpc(pending: Map<string, PendingPerson>, state: GameState, npc: LooseNpc | undefined) {
  if (!npc?.id || Object.hasOwn(state.npc, npc.id)) return;
  const previous = pending.get(npc.id);
  if (!previous) pending.set(npc.id, { identityKey: npc.identityKey, gender: npc.gender, conflict: false });
  else if (previous.identityKey !== npc.identityKey || previous.gender !== npc.gender) previous.conflict = true;
}

function genderForJoin(state: GameState, pending: Map<string, PendingPerson>, npcId: string, identityKey: string) {
  if (Object.hasOwn(state.npc, npcId)) {
    const person = state.npc[npcId];
    return person.identityKey === identityKey ? person.gender : undefined;
  }
  const created = pending.get(npcId);
  if (!created || created.conflict || created.identityKey !== identityKey) return undefined;
  return created.gender;
}

function joinGender(state: GameState, pending: Map<string, PendingPerson>, change: LooseChange) {
  if (change.op !== 'join' || !change.npcId || !change.identityKey) return undefined;
  const gender = genderForJoin(state, pending, change.npcId, change.identityKey);
  return gender === 'female' || gender === 'male' ? gender : undefined;
}

function conflictingJoin(state: GameState, pending: Map<string, PendingPerson>, change: LooseChange) {
  const gender = joinGender(state, pending, change);
  return Boolean(gender && !haremJoinGenderAllowed(haremGenderPreference(state), gender));
}

function activeMember(state: GameState, npcId: string) {
  const member = state.harem?.members[npcId];
  return Boolean(member && currentStanding(member) !== null);
}

/** 被拒绝、且最终不会成为现役成员的人。已在册成员即使本回合加入被拒，其原有操作仍保留。 */
function blockedNewMembers(state: GameState, pending: Map<string, PendingPerson>, draft: LooseDraft) {
  const blocked = new Set<string>();
  const keptJoins = new Set<string>();
  for (const scope of scopesOf(draft)) for (const result of resultsOf(scope)) for (const key of commandListKeys) {
    for (const command of result[key] ?? []) {
      if (!haremCommandTypes.has(command.type ?? '') || !Array.isArray(command.changes)) continue;
      for (const change of command.changes as LooseChange[]) {
        if (change.op !== 'join' || !change.npcId) continue;
        const gender = joinGender(state, pending, change);
        if (!gender) continue;
        if (!haremJoinGenderAllowed(haremGenderPreference(state), gender)) {
          if (!activeMember(state, change.npcId)) blocked.add(change.npcId);
        } else keptJoins.add(change.npcId);
      }
    }
  }
  for (const npcId of keptJoins) blocked.delete(npcId);
  return blocked;
}

function blockedDependent(change: LooseChange, blocked: ReadonlySet<string>, orphans: ReadonlyMap<string, string>) {
  if (change.op === 'pair') return [change.value?.leftNpcId, change.value?.rightNpcId].find((id) => id && blocked.has(id));
  if ((change.op === 'plan' || change.op === 'score' || change.op === 'leave' || change.op === 'pregnancy') && change.npcId && blocked.has(change.npcId)) return change.npcId;
  if (change.op === 'child' && change.value?.parentNpcId && blocked.has(change.value.parentNpcId)) return change.value.parentNpcId;
  const childId = change.childNpcId ?? change.value?.childNpcId;
  if ((change.op === 'discloseChild' || change.op === 'removeChild') && childId) return orphans.get(childId);
  return undefined;
}

/** 同回合登记被丢掉、且正式存档里还没有这条亲子关系时，知情和删除才跟着隔离。 */
function orphanedChildParents(state: GameState, blocked: ReadonlySet<string>, draft: LooseDraft) {
  const existing = new Set((state.harem?.children ?? []).map((child) => child.childNpcId));
  const parents = new Map<string, string>();
  const survived = new Set<string>();
  for (const scope of scopesOf(draft)) for (const result of resultsOf(scope)) for (const key of commandListKeys) {
    for (const command of result[key] ?? []) {
      if (!haremCommandTypes.has(command.type ?? '') || !Array.isArray(command.changes)) continue;
      for (const change of command.changes as LooseChange[]) {
        if (change.op !== 'child') continue;
        const childId = change.value?.childNpcId;
        const parentId = change.value?.parentNpcId;
        if (!childId) continue;
        if (parentId && blocked.has(parentId)) {
          if (!parents.has(childId)) parents.set(childId, parentId);
        } else survived.add(childId);
      }
    }
  }
  for (const id of survived) parents.delete(id);
  for (const id of existing) parents.delete(id);
  return parents;
}

function countsAsAccepted(stage: typeof stages[number], command: LooseCommand) {
  if (stage === 'world') return true;
  const id = command.commandId;
  if (typeof id !== 'string') return false;
  if (stage === 'variables') return id.startsWith('text-v1:');
  return !id.startsWith('text-v1:');
}

/** 命令离开候选后，accepted 要跟着各阶段的复核口径下降；已有失败记录不动。 */
function syncSettlement(result: LooseResult, stage: typeof stages[number], removed: readonly LooseCommand[]) {
  const settlement = result.settlement;
  const hits = removed.filter((command) => countsAsAccepted(stage, command)).length;
  if (!settlement || typeof settlement.accepted !== 'number' || !hits) return;
  settlement.accepted = Math.max(0, settlement.accepted - hits);
}

function rejectionSink(result: LooseResult, scope: LooseScope) {
  if (Array.isArray(result.rejectedSuggestions)) return result.rejectedSuggestions;
  if (Array.isArray(scope.entities?.result?.rejectedSuggestions)) return scope.entities.result.rejectedSuggestions;
  if (Array.isArray(scope.variables?.result?.rejectedSuggestions)) return scope.variables.result.rejectedSuggestions;
  return undefined;
}

/** 偏好切换后，只拒绝冲突的待结算加入，并隔离因此无法成立的家庭依赖。正文、已有成员和其他合法候选保持不变。 */
export function reconcilePendingHaremJoins<T>(state: GameState, draft: T): T {
  const next = structuredClone(draft) as T & LooseDraft;
  const pending = new Map<string, PendingPerson>();
  for (const scope of scopesOf(next)) for (const result of resultsOf(scope)) for (const key of commandListKeys) {
    for (const command of result[key] ?? []) if (command.type === 'CreateNpc') rememberPendingNpc(pending, state, command.npc);
  }
  const blocked = blockedNewMembers(state, pending, next);
  const orphans = orphanedChildParents(state, blocked, next);
  let changed = false;
  for (const scope of scopesOf(next)) for (const stage of stages) {
    const result = scope[stage]?.result;
    if (!result) continue;
    const sink = rejectionSink(result, scope);
    const removed: LooseCommand[] = [];
    for (const key of commandListKeys) {
      const commands = result[key];
      if (!Array.isArray(commands)) continue;
      const kept: LooseCommand[] = [];
      let listChanged = false;
      for (const command of commands) {
        if (!haremCommandTypes.has(command.type ?? '') || !Array.isArray(command.changes)) {
          kept.push(command);
          continue;
        }
        const changes: LooseChange[] = [];
        for (const change of command.changes as LooseChange[]) {
          if (change.op === 'join' && conflictingJoin(state, pending, change)) {
            sink?.push({ reason: haremPreferenceConflictReason, reference: change.npcId });
            listChanged = true;
            continue;
          }
          const reference = change.op === 'join' ? undefined : blockedDependent(change, blocked, orphans);
          if (reference) {
            sink?.push({ reason: haremDependentIsolationReason, reference });
            listChanged = true;
            continue;
          }
          changes.push(change);
        }
        if (changes.length !== command.changes.length) listChanged = true;
        if (changes.length) kept.push(listChanged ? { ...command, changes } : command);
        else removed.push(command);
      }
      if (!listChanged) continue;
      result[key] = kept;
      changed = true;
    }
    syncSettlement(result, stage, removed);
  }
  return changed ? next : draft;
}

type RejectPregnancy = (index: number, reason: string) => void;

export function applyHarem(state: GameState, command: z.infer<typeof HaremCommandSchema>, turnId: string,
  pendingSceneClock = false, rejectPregnancy?: RejectPregnancy) {
  requireData(command.expectedRevision === state.revision, 'REVISION_CONFLICT', '后宫候选的存档版本已改变');
  applyHouseholdEdits(state, command.changes, turnId, pendingSceneClock, rejectPregnancy);
}

/** World 的场外推进：只接受计划、成员关系与总体局势，且必须已有现役成员。 */
export function applyHaremBackground(state: GameState, command: z.infer<typeof HaremBackgroundCommandSchema>, turnId: string) {
  requireData(state.harem && Object.values(state.harem.members).some((m) => currentStanding(m) !== null),
    'HAREM_STATE', '没有现役后宫成员，World 不能推进家庭事务');
  applyHouseholdEdits(state, command.changes, turnId);
}

function applyHouseholdEdits(state: GameState, changes: z.infer<typeof HaremCommandSchema>['changes'], turnId: string,
  pendingSceneClock = false, rejectPregnancy?: RejectPregnancy) {
  requireData(state.relationshipMode !== 'pureLove', 'RELATIONSHIP_MODE_CONFLICT', '纯爱模式不能写入后宫记录');
  const h: Harem = state.harem ?? { members: {}, pairs: [], children: [] };
  const editedPairs = new Set<string>();
  const pref = haremGenderPreference(state);
  let applied = false;
  for (const [index, edit] of changes.entries()) {
    const source = { turnId, at: state.worldClock, reason: edit.reason };
    if (edit.op === 'pregnancy') {
      const member = Object.hasOwn(h.members, edit.npcId) ? h.members[edit.npcId] : undefined;
      const person = state.npc[edit.npcId];
      if (!member || !person || person.identityKey !== member.identityKey || person.gender !== 'female') {
        rejectPregnancy?.(index, '妊娠记录须引用有效的女性成员');
        continue;
      }
      const record = { ...edit.value, ...source };
      const issue = pregnancyIssue(record, Date.parse(source.at), pendingSceneClock ? turnId : undefined);
      if (issue) {
        rejectPregnancy?.(index, issue);
        continue;
      }
      member.pregnancy = record;
      applied = true;
      continue;
    }
    applied = true;
    if (edit.op === 'overview') {
      h.overview = { ...edit.value, ...source };
      continue;
    }
    if (edit.op === 'child') {
      const child = h.children.find((c) => c.childNpcId === edit.value.childNpcId);
      if (!child) h.children.push({ ...edit.value, ...source });
      else {
        const { bornAt, ...value } = edit.value;
        Object.assign(child, value);
        if (bornAt === undefined) delete child.bornAt;
        else child.bornAt = bornAt;
        if (value.visibility === 'internal') delete child.disclosure;
        (child.corrections ??= []).push({ ...source, visibility: value.visibility });
      }
      continue;
    }
    if (edit.op === 'removeChild') {
      h.children = h.children.filter(c => c.childNpcId !== edit.childNpcId);
      continue;
    }
    if (edit.op === 'discloseChild') {
      const child = h.children.find((c) => c.childNpcId === edit.childNpcId);
      requireData(
        child && child.visibility === 'internal',
        'HAREM_CHILD',
        '只有已登记且尚未公开的亲子关系可确认知情',
      );
      child.visibility = 'player_known';
      child.disclosure = source;
      continue;
    }
    if (edit.op === 'pair') {
      const [leftNpcId, rightNpcId] = [edit.value.leftNpcId, edit.value.rightNpcId].sort();
      const key = JSON.stringify([leftNpcId, rightNpcId]);
      requireData(
        !editedPairs.has(key) &&
          [leftNpcId, rightNpcId].every(
            (id) => Object.hasOwn(h.members, id) && currentStanding(h.members[id]) !== null,
          ),
        'HAREM_PAIR',
        '须指定现役成员，同批不能重复登记成员对',
      );
      editedPairs.add(key);
      const index = h.pairs.findIndex((p) => p.leftNpcId === leftNpcId && p.rightNpcId === rightNpcId);
      const next = { ...edit.value, leftNpcId, rightNpcId, ...source };
      if (index < 0) h.pairs.push(next);
      else h.pairs[index] = next;
      continue;
    }
    const member = Object.hasOwn(h.members, edit.npcId) ? h.members[edit.npcId] : undefined;
    const from = member ? currentStanding(member) : null;
    if (edit.op === 'join') {
      const person = Object.hasOwn(state.npc, edit.npcId) && state.npc[edit.npcId];
      requireData(
        person &&
          person.age !== undefined &&
          person.age >= 18 &&
          haremJoinGenderAllowed(pref, person.gender) &&
          person.identityKey === edit.identityKey &&
          from === null,
        'HAREM_MEMBER',
        '加入需要已确认的成年人物且性别符合后宫偏好，不能重复',
      );
      const record = member ?? { id: edit.npcId, identityKey: edit.identityKey, changes: [] };
      record.changes.push({ ...source, from: null, to: edit.to });
      h.members[edit.npcId] = record;
      continue;
    }
    requireData(member, 'HAREM_MEMBER', '人物没有正式成员记录');
    requireData(from !== null, 'HAREM_MEMBER', '操作需要现役成员');
    if (edit.op === 'plan') {
      if (edit.value) member.plan = { ...edit.value, ...source };
      else delete member.plan;
      continue;
    }
    requireData(from === edit.from, 'HAREM_STANDING', '地位前值与正式记录不符');
    member.changes.push({ ...source, from, to: edit.op === 'leave' ? null : edit.to });
    if (edit.op === 'leave') delete member.plan;
  }
  const issue = householdIssue(h, state.npc, state.worldClock, pendingSceneClock ? turnId : undefined);
  requireData(!issue, 'HAREM_STATE', issue ?? '');
  if (applied) state.harem = h;
}
