import { personAge } from '../birthdays';
import { requireData } from '../common';
import type { DomainCommand } from '../commands';
import type { TurnDraft } from '../drafts';
import { parentageIssue } from '../harem/validation';
import { pregnancyIssue } from '../pregnancy';
import type { NPC } from '../npc/schema';
import { isInitialCompanion } from '../npc/initialCompanions';
import type { GameState } from '../state';
import { relationshipMode, type PartnerSegment, type PartnerTransition, type PureLove, type RelationshipMode } from './schema';

export function eligiblePartner(person: Pick<NPC, 'gender' | 'age' | 'birthDate'>, clock?: string,
  history?: Pick<GameState, 'journal' | 'appliedCommands' | 'timeZone'>) {
  return (person.gender === 'female' || person.gender === 'male') && (personAge(person, clock, history) ?? -1) >= 18;
}

export function canEnd(status: PartnerSegment['status'], reason: PartnerTransition['endedBy']) {
  if (status === 'ended') return false;
  if (status === 'unconfirmed') return reason === 'unbound' || reason === 'replaced';
  return reason === 'bereavement' || (status === 'married' ? reason === 'divorce' : reason === 'breakup');
}

function segmentIssue(segment: PartnerSegment, now: number, locations: GameState['locations'], openingTimePending?: true) {
  const { history, status, origin, activity } = segment;
  if (history.at(-1)?.status !== status || history[0].status === 'ended' ||
    (origin === 'manual' && history[0].status !== 'unconfirmed') ||
    (origin === 'story' && history[0].status === 'unconfirmed')) return '伴侣档案来源、当前状态与历史不一致';
  let previous: PartnerTransition | undefined;
  for (const change of history) {
    if (Date.parse(change.at) > now || (previous && (Date.parse(change.at) < Date.parse(previous.at) ||
      previous.status === 'ended' || previous.status === 'married' && change.status !== 'ended' ||
      previous.status === change.status || change.status === 'unconfirmed')))
      return '伴侣关系变更顺序或时间不一致';
    if (change.status === 'ended' ? !previous || !canEnd(previous.status, change.endedBy) : change.endedBy !== undefined)
      return '伴侣关系结束原因与身份不一致';
    previous = change;
  }
  const from = Date.parse(history[0].at);
  const until = status === 'ended' ? Date.parse(history.at(-1)!.at) : now;
  const valid = ({ at }: { at: string }) => Date.parse(at) >= from && Date.parse(at) <= until;
  for (const observation of [activity, segment.innerThought, segment.longTermGoals, segment.livingSituation])
    if (observation && !valid(observation)) return '伴侣档案更新不在所属段落内';
  if (segment.pregnancy) {
    if (!valid(segment.pregnancy)) return '妊娠记录不在所属伴侣段落内';
    const pendingTurn = openingTimePending && origin === 'opening' ? history[0].turnId : undefined;
    const issue = pregnancyIssue(segment.pregnancy, now, pendingTurn);
    if (issue) return issue;
  }
  if (activity?.observedLocationId && !Object.hasOwn(locations, activity.observedLocationId)) return '活动记录的地点引用无效';
  if (activity?.startedAt && (Date.parse(activity.startedAt) > Date.parse(activity.at) ||
    activity.expectedEndAt && Date.parse(activity.expectedEndAt) < Date.parse(activity.startedAt)))
    return '伴侣活动时间顺序无效';
  for (const rows of [segment.timeline, segment.keepsakes, segment.promises, segment.jointPlans])
    if (new Set(rows.map(row => row.id)).size !== rows.length) return '伴侣共同记录 ID 重复';
  for (const event of segment.timeline) {
    const latest = event.correction ?? event;
    if (!valid(event) || !valid(latest) || Date.parse(latest.at) < Date.parse(event.at) ||
      event.occurredAt && Date.parse(event.occurredAt) > Date.parse(latest.at)) return '共同经历的记录或更正时间无效';
  }
  for (const keepsake of segment.keepsakes)
    if (!valid(keepsake) || keepsake.obtainedAt && Date.parse(keepsake.obtainedAt) > Date.parse(keepsake.at))
      return '纪念物形成时间或记录时间无效';
  for (const record of [...segment.promises, ...segment.jointPlans])
    for (const [index, entry] of record.history.entries())
      if (!valid(entry) || index && Date.parse(entry.at) < Date.parse(record.history[index - 1].at))
        return '共同约定或计划的变更顺序无效';
}

// No preference check on load: changing the preference never revokes an existing relationship.
export function relationshipIssue(state: Pick<GameState, 'journal' | 'appliedCommands' | 'timeZone' | 'locations' | 'initialCompanionId' | 'initialCompanionProfiles'> & {
  relationshipMode?: RelationshipMode; harem?: unknown; pureLove?: PureLove;
  worldClock: string; openingTimePending?: true; npc: Record<string, NPC>;
}) {
  const love = state.pureLove;
  if (relationshipMode(state) === 'harem') return love ? '后宫存档不能含有纯爱档案' : undefined;
  if (!love || state.harem) return '纯爱存档必须独立保存纯爱档案，不能含有后宫记录';
  const now = Date.parse(state.worldClock);
  const { segments, activeSegmentId } = love;
  if (activeSegmentId && !Object.hasOwn(segments, activeSegmentId)) return '现役伴侣段落不存在';
  if (Object.values(segments).some(segment => !segment.history.length)) return '伴侣档案缺少来源记录';
  const ordered = Object.values(segments).sort((a,b) =>
    Date.parse(a.history[0].at) - Date.parse(b.history[0].at) ||
    (a.status === 'ended' ? Date.parse(a.history.at(-1)!.at) : Infinity) -
    (b.status === 'ended' ? Date.parse(b.history.at(-1)!.at) : Infinity) ||
    Number(b.origin === 'opening') - Number(a.origin === 'opening'));
  let end = -Infinity;
  for (const segment of ordered) {
    const person = state.npc[segment.npcId];
    if (!Object.hasOwn(state.npc, segment.npcId) || person.identityKey !== segment.identityKey) return '伴侣稳定身份不符';
    const active = segment.id === activeSegmentId;
    if (active !== (segment.status !== 'ended') || Date.parse(segment.history[0].at) < end) return '伴侣档案不能同时生效';
    if (active && !eligiblePartner(person, state.openingTimePending ? undefined : state.worldClock, state)) return '现役伴侣须为已确认成年的男性或女性人物';
    if (segment.origin === 'opening' && (segment !== ordered[0] || !isInitialCompanion(state, segment.npcId)))
      return '开局指定须关联唯一的初始同伴';
    const issue = segmentIssue(segment, now, state.locations, state.openingTimePending);
    if (issue) return issue;
    end = active ? Infinity : Date.parse(segment.history.at(-1)!.at);
  }
  const ids = new Set<string>();
  for (const entry of love.diaries) {
    const segment = segments[entry.segmentId];
    if (!Object.hasOwn(segments, entry.segmentId) || segment.npcId !== entry.npcId || segment.identityKey !== entry.identityKey ||
      ids.has(entry.id) || Date.parse(entry.at) < Date.parse(segment.history[0].at) || Date.parse(entry.at) > now ||
      segment.status === 'ended' && Date.parse(entry.at) > Date.parse(segment.history.at(-1)!.at)) return '日记身份、关系段落或来源时间无效';
    ids.add(entry.id);
  }
  for (const child of love.children)
    if (segments[child.segmentId]?.npcId !== child.parentNpcId ||
      state.npc[child.childNpcId]?.identityKey !== child.childIdentityKey) return '亲子档案的段落或人物身份不符';
  return parentageIssue(love.children, state.npc, id => ordered.some(row => row.npcId === id), now);
}

export function assertRelationshipMode(state: GameState, command: DomainCommand) {
  const pure = relationshipMode(state) === 'pureLove';
  requireData(pure ? command.type !== 'ApplyHaremChanges' && command.type !== 'ApplyHaremBackground'
    : command.type !== 'ApplyPureLoveChanges' && command.type !== 'ApplyPureLoveBackground', 'RELATIONSHIP_MODE_CONFLICT', '该命令与存档情感模式不符');
}

export function assertRelationshipCommands(state: GameState, draft: TurnDraft) {
  for (const scope of [draft, draft.inactiveCandidates]) {
    if (!scope) continue;
    const world = scope.world?.result;
    const groups = {
      entities: scope.entities?.result.commands, variables: scope.variables?.result.commands,
      world: world?.worldCommands, tasks: world?.taskCommands, events: world?.eventCommands,
    };
    for (const [stage, commands] of Object.entries(groups)) for (const command of commands ?? []) {
      assertRelationshipMode(state, command);
      requireData(command.type !== 'ApplyPureLoveChanges' || stage === 'entities',
        'STAGE_PERMISSION', '只有人物与实体阶段可更新伴侣关系和共同记录');
      requireData(command.type !== 'ApplyPureLoveBackground' || stage === 'world',
        'STAGE_PERMISSION', '只有场外阶段可更新伴侣的个人动态');
    }
  }
}

// Projections have not appended their journal entry yet. Check permanent sources only at storage boundaries.
export function assertPartnerSources({ pureLove, journal }: GameState) {
  if (!pureLove) return;
  const turns = new Set(journal.map(entry => entry.turnId));
  const check = ({ turnId }: { turnId: string }) =>
    requireData(turns.has(turnId), 'CORRUPT_SAVE', '伴侣档案关联的回合不存在，原始数据已保留');
  for (const segment of Object.values(pureLove.segments)) {
    for (const [index, change] of segment.history.entries()) {
      if (index === 0 && segment.origin !== 'story') continue;
      if ((change.endedBy === 'unbound' || change.endedBy === 'replaced') && change.turnId.startsWith('manual:')) continue;
      check(change);
    }
    for (const record of [segment.activity, segment.innerThought, segment.longTermGoals, segment.livingSituation])
      if (record) check(record);
    if (segment.pregnancy && (journal.length || segment.origin !== 'opening' ||
      segment.pregnancy.turnId !== segment.history[0].turnId)) check(segment.pregnancy);
    for (const event of segment.timeline) {
      check(event);
      if (event.correction) check(event.correction);
    }
    segment.keepsakes.forEach(check);
    for (const agreement of [...segment.promises, ...segment.jointPlans]) agreement.history.forEach(check);
  }
  for (const child of pureLove.children) {
    check(child);
    if (child.disclosure) check(child.disclosure);
    child.corrections?.forEach(check);
  }
  pureLove.diaries.forEach(check);
}
