import { requireData } from '../common';
import { pregnancyIssue } from '../pregnancy';
import type { GameState } from '../state';
import type { PartnerSegment, PartnerTransition, PureLove, PureLoveChange } from './schema';

type Source = Pick<PartnerTransition, 'turnId' | 'at' | 'reason'>;
type RecordChange = Exclude<PureLoveChange, { relationshipCommandId: string }>;
type ChildChange = Extract<RecordChange, { childNpcId: string }>;

// Parentage belongs to the original episode and can still be corrected or
// disclosed after it ends. No operation on this link modifies the child's NPC.
function changeParentage(love: PureLove, state: GameState, edit: ChildChange, source: Source) {
  const { npcId: parentNpcId, segmentId, childNpcId, childIdentityKey } = edit;
  requireData(state.npc[childNpcId]?.identityKey === childIdentityKey, 'NPC_IDENTITY', '子女的稳定身份不符');
  const child = love.children.find(row => row.childNpcId === childNpcId);
  if (child) requireData(child.segmentId === segmentId && child.parentNpcId === parentNpcId &&
    child.childIdentityKey === childIdentityKey, 'PARTNER_REFERENCE', '亲子关系的原段落或稳定身份不符');

  if (edit.op === 'removeChild') {
    requireData(child, 'PARTNER_REFERENCE', '待纠错的亲子关系不存在');
    love.children.splice(love.children.indexOf(child), 1);
  } else if (edit.op === 'discloseChild') {
    requireData(child?.visibility === 'internal', 'PARTNER_REFERENCE', '只有已登记且尚未公开的亲子关系可确认知情');
    child.visibility = 'player_known';
    child.disclosure = source;
  } else {
    const { kinship, visibility, bornAt } = edit;
    if (!child) {
      love.children.push({ ...source, segmentId, parentNpcId, childNpcId, childIdentityKey, kinship, visibility,
        protagonistParentage: 'confirmed', ...(bornAt ? { bornAt } : {}) });
    } else {
      child.kinship = kinship;
      child.visibility = visibility;
      if (bornAt === undefined) delete child.bornAt;
      else child.bornAt = bornAt;
      if (visibility === 'internal') delete child.disclosure;
      (child.corrections ??= []).push({ ...source, visibility });
    }
  }
}

function appendAgreement<S extends string>(records: { id: string; history: (Source & { content: string; status: S })[] }[],
  edit: { id: string; content: string; status: S }, source: Source) {
  const found = records.find(row => row.id === edit.id);
  const entry = { ...source, content: edit.content, status: edit.status };
  if (found) found.history.push(entry);
  else records.push({ id: edit.id, history: [entry] });
}

export function applyPureLoveRecord(love: PureLove, state: GameState, edit: RecordChange, source: Source, pendingSceneClock: boolean) {
  const segment: PartnerSegment | undefined = love.segments[edit.segmentId];
  requireData(segment?.npcId === edit.npcId && segment.identityKey === edit.identityKey &&
    state.npc[edit.npcId]?.identityKey === edit.identityKey, 'PARTNER_REFERENCE', '共同记录须引用原段落与对应的稳定人物');
  if ('childNpcId' in edit) return changeParentage(love, state, edit, source);

  requireData(love.activeSegmentId === edit.segmentId, 'PARTNER_REFERENCE', '不能更新已归档的共同记录');
  switch (edit.op) {
    case 'pregnancy': {
      requireData(state.npc[edit.npcId].gender === 'female', 'PARTNER_ELIGIBILITY', '只有女性伴侣可更新妊娠记录');
      const record = { ...edit.value, ...source };
      const issue = pregnancyIssue(record, Date.parse(state.worldClock), pendingSceneClock ? source.turnId : undefined);
      requireData(!issue, 'PARTNER_TIME', issue ?? '');
      segment.pregnancy = record;
      break;
    }
    case 'livingSituation':
      segment.livingSituation = { ...source, text: edit.text };
      break;
    case 'timeline':
    case 'correctTimeline': {
      const { id, occurredAt, text } = edit;
      requireData(pendingSceneClock || !occurredAt || Date.parse(occurredAt) <= Date.parse(source.at),
        'PARTNER_TIME', '共同经历晚于记录时间');
      const event = segment.timeline.find(row => row.id === id);
      if (edit.op === 'timeline') {
        requireData(!event, 'PARTNER_REFERENCE', '共同经历 ID 已登记');
        segment.timeline.push({ ...source, id, occurredAt, text });
      } else {
        requireData(event, 'PARTNER_REFERENCE', '待更正的共同经历不存在');
        Object.assign(event, { text, occurredAt, correction: source });
      }
      break;
    }
    case 'keepsake': {
      const { id, name, obtainedAt, description, meaning, status } = edit;
      requireData(pendingSceneClock || !obtainedAt || Date.parse(obtainedAt) <= Date.parse(source.at),
        'PARTNER_TIME', '纪念物形成时间晚于记录时间');
      const entry = { ...source, id, name, obtainedAt, description, meaning, status };
      const index = segment.keepsakes.findIndex(row => row.id === id);
      if (index < 0) segment.keepsakes.push(entry);
      else segment.keepsakes[index] = entry;
      break;
    }
    case 'promise':
      appendAgreement(segment.promises, edit, source);
      break;
    case 'jointPlan':
      appendAgreement(segment.jointPlans, edit, source);
      break;
  }
}
