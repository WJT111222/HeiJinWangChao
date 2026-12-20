import { requireData } from '../common';
import type { DomainCommand } from '../commands';
import type { GameState } from '../state';
import { haremGenderPreference, haremJoinGenderAllowed } from '../harem/schema';
import { parentageIssue } from '../harem/validation';
import { isInitialCompanion } from '../npc/initialCompanions';
import { applyPureLoveRecord } from './records';
import { canEnd, eligiblePartner } from './validation';
import type { PartnerRef, PartnerSegment, PartnerTransition, PureLove, PureLoveChange, PureLoveCommand } from './schema';

type Source = Pick<PartnerTransition, 'turnId' | 'at' | 'reason'>;
type Formal = Exclude<PartnerSegment['status'], 'ended' | 'unconfirmed'>;

function archive(state: GameState) {
  requireData(state.relationshipMode === 'pureLove' && state.pureLove && !state.harem,
    'RELATIONSHIP_MODE_CONFLICT', '只有纯爱存档可以操作伴侣档案');
  return state.pureLove;
}

function active(love: PureLove) {
  return love.activeSegmentId ? love.segments[love.activeSegmentId] : undefined;
}

function checkPerson(state: GameState, target: PartnerRef, checkPreference: boolean) {
  const person = state.npc[target.npcId];
  requireData(Object.hasOwn(state.npc, target.npcId) && person.identityKey === target.identityKey,
    'NPC_IDENTITY', '伴侣的稳定身份不符');
  requireData(eligiblePartner(person, state.openingTimePending ? undefined : state.worldClock, state) &&
    (!checkPreference || haremJoinGenderAllowed(haremGenderPreference(state), person.gender)),
    'PARTNER_ELIGIBILITY', '绑定或确立关系需要符合私密偏好的已确认成年人物');
}

function begin(love: PureLove, target: PartnerRef, id: string, origin: PartnerSegment['origin'],
  status: PartnerSegment['status'], source: Source) {
  requireData(!love.activeSegmentId && !Object.hasOwn(love.segments, id), 'PARTNER_CONFLICT', '关系段落不能重复使用');
  love.segments[id] = {
    id, npcId: target.npcId, identityKey: target.identityKey, origin, status, history: [{ ...source, status }],
    timeline: [], keepsakes: [], promises: [], jointPlans: [],
  };
  love.activeSegmentId = id;
}

function end(love: PureLove, segment: PartnerSegment, endedBy: PartnerTransition['endedBy'], source: Source) {
  requireData(canEnd(segment.status, endedBy), 'PARTNER_CONFLICT', '当前关系不能按此方式结束');
  segment.history.push({ ...source, status: 'ended', endedBy });
  segment.status = 'ended';
  delete love.activeSegmentId;
}

export function bindOpeningPartner(state: GameState, target: PartnerRef,
  source: { turnId: string; status?: Formal }) {
  const love = archive(state);
  requireData(state.turnNumber === 0 && state.revision === 0 && isInitialCompanion(state, target.npcId) &&
    !Object.keys(love.segments).length, 'PARTNER_CONFLICT', '仅能在建档时指定一位初始同伴');
  checkPerson(state, target, true);
  begin(love, target, 'opening-partner', 'opening', source.status ?? 'unconfirmed',
    { turnId: source.turnId, at: state.worldClock, reason: source.status ? '开局明确关系' : '开局指定档案' });
}

// Opening clock projections initially share immutable fields with the formal save.
export function resolvePartnerOpeningClock(state: GameState) {
  const love = state.pureLove;
  if (!love) return;
  const partner = active(love);
  if (partner?.origin !== 'opening') return;
  const history = partner.history.map((change, i) => i === 0 ? { ...change, at: state.worldClock } : change);
  const pregnancy = partner.pregnancy && partner.pregnancy.turnId === partner.history[0].turnId
    ? { ...partner.pregnancy, at: state.worldClock } : partner.pregnancy;
  state.pureLove = { ...love, segments: { ...love.segments, [partner.id]: { ...partner, history,
    ...(pregnancy ? { pregnancy } : {}) } } };
}

// Only invoked on a private working copy after the repository checks draft and save versions.
export function changeManualPartner(state: GameState, target: PartnerRef | null) {
  const love = archive(state);
  const current = active(love);
  if (target) {
    requireData(state.contactNpcIds.includes(target.npcId), 'PARTNER_CONTACT', '只能选择已有联系人');
    const same = current?.npcId === target.npcId;
    checkPerson(state, target, !same);
    if (same) return;
  }
  if (!target && !current) return;
  const id = crypto.randomUUID();
  const source = { turnId: 'manual:' + id, at: state.worldClock, reason: target ? '更换档案对象' : '解除档案绑定' };
  if (current) end(love, current, target ? 'replaced' : 'unbound', source);
  if (target) begin(love, target, id, 'manual', 'unconfirmed', { ...source, reason: '手动指定档案' });
}

function hasRelationshipWrite(commands: readonly DomainCommand[], change: Extract<PureLoveChange, { relationshipCommandId: string }>) {
  const link = commands.find(c => c.commandId === change.relationshipCommandId);
  if (link?.type === 'CreateNpc') return link.npc.id === change.npcId && link.npc.identityKey === change.identityKey;
  return link?.type === 'UpdateNpc' && link.npcId === change.npcId && link.changes.relationshipText !== undefined;
}

// Called after the ordinary NPC writes on a disposable projection. No relationship
// operation mutates a person's fields, even when replacing an unconfirmed subject.
export function applyPureLove(state: GameState, command: PureLoveCommand, turnId: string,
  commands: readonly DomainCommand[], pendingSceneClock = false) {
  const love = archive(state);
  requireData(command.expectedRevision === state.revision, 'REVISION_CONFLICT', '伴侣候选的存档版本已改变');
  for (const change of command.changes) {
    if (!('relationshipCommandId' in change)) {
      applyPureLoveRecord(love, state, change, { turnId, at: state.worldClock, reason: command.evidence }, pendingSceneClock);
      continue;
    }
    const current = active(love);
    const same = current?.npcId === change.npcId;
    checkPerson(state, change, change.op === 'establish' && (!same || current.status === 'unconfirmed'));
    requireData(hasRelationshipWrite(commands, change),
      'PARTNER_REFERENCE', '关系变更须关联同一人物阶段中对应角色的关系写入');
    const source = { turnId, at: state.worldClock, reason: change.quote ?? command.evidence };
    if (change.op === 'end') {
      requireData(same && current.id === change.segmentId, 'PARTNER_CONFLICT', '只能结束当前正式关系段落');
      end(love, current, change.reason, source);
    } else {
      if (same) {
        requireData(current.id === change.segmentId && current.status !== 'married' && current.status !== change.status, 'PARTNER_CONFLICT', '关系段落不符或重复确立');
        current.status = change.status;
        current.history.push({ ...source, status: change.status });
      } else {
        if (current) end(love, current, 'replaced', source);
        begin(love, change, change.segmentId, 'story', change.status, source);
      }
    }
  }
  if (command.changes.some(change => 'childNpcId' in change)) {
    const parents = new Set(Object.values(love.segments).map(segment => segment.npcId));
    const issue = parentageIssue(love.children, state.npc, id => parents.has(id),
      Date.parse(state.worldClock), pendingSceneClock ? turnId : undefined);
    requireData(!issue, 'PARTNER_REFERENCE', issue ?? '');
  }
}
