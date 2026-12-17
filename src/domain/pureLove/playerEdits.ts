import type { GameState } from '../state';
import type { PartnerSegment, PureLove } from './schema';
import { correctPartnerStatus } from './correctStatus';
import { applyPureLoveRecord } from './records';
import { assertPartnerSources } from './validation';

type Path = readonly string[];
const observationFields = {
  activity: ['text', 'startedAt', 'expectedEndAt'],
  innerThought: ['text'],
  longTermGoals: ['goals'],
  livingSituation: ['text'],
} as const;
type Observation = keyof typeof observationFields;

function index(key: string) {
  return Number.isSafeInteger(Number(key)) && Number(key) >= 0 && String(Number(key)) === key;
}

// Only business values are editable. Permission for a leaf does not imply
// permission to replace its episode, source, parent, or owning NPC.
export function editablePartnerPath(path: Path, state?: GameState) {
  const love = state?.pureLove;
  if (!love || state.relationshipMode !== 'pureLove') return false;
  const [, group, key, field, item, sub, entry, value] = path;
  if (group === 'children') return path.length === 4 && index(key) &&
    love.children[Number(key)]?.visibility === 'player_known' && ['kinship', 'bornAt', 'visibility'].includes(field);
  if (group !== 'segments' || !Object.hasOwn(love.segments, key)) return false;
  const segment = love.segments[key];
  if (field === 'status') return path.length === 4;
  if (Object.hasOwn(observationFields, field)) {
    const fields: readonly string[] = observationFields[field as Observation];
    return (path.length === 5 && fields.includes(item)) ||
      (field === 'longTermGoals' && item === 'goals' && path.length === 6 && index(sub));
  }
  if (!index(item)) return false;
  if (field === 'timeline' || field === 'keepsakes') {
    const fields = field === 'timeline' ? ['text', 'occurredAt'] : ['name', 'obtainedAt', 'description', 'meaning', 'status'];
    return path.length === 6 && !!segment[field][Number(item)] && fields.includes(sub);
  }
  if (field === 'promises' || field === 'jointPlans')
    return path.length === 8 && sub === 'history' && index(entry) && !!segment[field][Number(item)]?.history[Number(entry)]
      && (value === 'content' || value === 'status');
  return false;
}

export function partnerEndingPath(path: Path, love: PureLove) {
  const [, group, id, field, item, key] = path;
  return path.length === 6 && group === 'segments' && field === 'history' && key === 'endedBy' &&
    Object.hasOwn(love.segments, id) && item === String(love.segments[id].history.length - 1);
}

function source(state: GameState, segment?: PartnerSegment) {
  const turnId = state.journal.at(-1)?.turnId;
  if (!turnId) throw new Error('请先结算开局，再补录伴侣动态。');
  const at = segment?.status === 'ended' ? segment.history.at(-1)!.at : state.worldClock;
  return { turnId, at, reason: '玩家修正档案' };
}

// A missing observation has no source fields in the editor. Supply them only
// for a business-only object, never accept user-supplied observation metadata.
export function initializeObservation(state: GameState, path: Path, value: unknown) {
  const [, group, id, field] = path;
  if (path.length !== 4 || group !== 'segments' || !Object.hasOwn(observationFields, field)
    || !state.pureLove || !Object.hasOwn(state.pureLove.segments, id)) return false;
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    !Object.keys(value).every(key => editablePartnerPath([...path, key], state))) return false;
  Object.assign(value, source(state, state.pureLove.segments[id]));
  return true;
}

export type KnownChild = { segmentId: string; childNpcId: string };
type Changed = (before: unknown, after: unknown) => boolean;

// The editor and the locked save both settle corrections against the original
// history. IDs, provenance and the active slot never come from an editor form.
export function settlePartnerEdits(before: GameState, state: GameState, changed: Changed, known?: KnownChild) {
  const original = before.pureLove, love = state.pureLove;
  if (!love || !original) {
    if (known) throw new Error('只有纯爱存档可以确认伴侣的子女关系。');
    return;
  }
  for (const segment of Object.values(love.segments)) {
    const prior = original.segments[segment.id];
    const last = segment.history.at(-1)!;
    const status = segment.status, ending = last.endedBy;
    if (status !== prior.status || ending !== prior.history.at(-1)!.endedBy) {
      if (status !== 'ended' && ending !== prior.history.at(-1)!.endedBy) throw new Error('只有关系结束时可以修正结束类型。');
      segment.status = prior.status;
      const originalEnding = prior.history.at(-1)!.endedBy;
      if (originalEnding) last.endedBy = originalEnding;
      else delete last.endedBy;
      correctPartnerStatus(state, segment.id, status, status === 'ended' ? ending : undefined);
    }
    for (const field of ['innerThought', 'longTermGoals', 'livingSituation'] as const) {
      const record = segment[field];
      if (record && !prior[field]) Object.assign(record, source(state, segment));
    }
    if (segment.activity && segment.status !== 'ended' &&
      observationFields.activity.some(key => prior.activity?.[key] !== segment.activity?.[key])) {
      const location = state.npc[segment.npcId]?.locationId;
      Object.assign(segment.activity, source(state, segment));
      if (location) segment.activity.observedLocationId = location;
      else delete segment.activity.observedLocationId;
    }
    segment.timeline.forEach((event, i) => {
      if (changed(prior.timeline[i], event)) event.correction = source(state, segment);
    });
    segment.keepsakes.forEach((entry, i) => {
      if (changed(prior.keepsakes[i], entry)) Object.assign(entry, source(state, segment));
    });
  }
  love.children.forEach((child, i) => {
    if (!changed(original.children[i], child)) return;
    if (child.visibility === 'internal') delete child.disclosure;
    (child.corrections ??= []).push({ ...source(state), visibility: child.visibility });
  });
  // Confirm a pair the player selected independently, never expose a list
  // of hidden links or let an index from the editor reveal an arbitrary row.
  if (known) {
    const { segmentId, childNpcId } = known;
    const child = original.children.find(row => row.segmentId === segmentId && row.childNpcId === childNpcId);
    if (child?.visibility !== 'internal') throw new Error('请核对关系段落和子女人物，只能确认已登记且尚未公开的关系。');
    const { npcId, identityKey } = original.segments[segmentId];
    applyPureLoveRecord(love, state, { op: 'discloseChild', segmentId, npcId, identityKey,
      childNpcId, childIdentityKey: child.childIdentityKey }, source(state), false);
  }
  assertPartnerSources(state);
}
