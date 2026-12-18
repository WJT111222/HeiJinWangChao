import type { GameState } from '../state';
import type { PureLove } from './schema';
import { playerRecordSource as source } from './playerRecords';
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
  if (field === 'pregnancy' && state.npc[segment.npcId]?.gender === 'female')
    return path.length === 4 || path.length === 5 && ['status', 'startedAt', 'confirmedAt', 'estimatedDueAt', 'endedAt', 'outcome', 'visibility'].includes(item);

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

// A missing observation has no source fields in the editor. Supply them only
// for a business-only object, never accept user-supplied observation metadata.
export function editObservation(state: GameState, path: Path, prior: unknown, value: unknown) {
  const [, group, id, field] = path;
  if (path.length !== 4 || group !== 'segments' || !Object.hasOwn(observationFields, field)
    || !state.pureLove || !Object.hasOwn(state.pureLove.segments, id)) return false;
  if (value === undefined) return true;
  if (prior !== undefined || !value || typeof value !== 'object' || Array.isArray(value) ||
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
    if (state.npc[segment.npcId]?.gender !== 'female' && changed(prior.pregnancy, segment.pregnancy))
      throw new Error('只有女性伴侣可以修正妊娠记录。');
    for (const field of ['innerThought', 'longTermGoals', 'livingSituation'] as const) {
      const record = segment[field];
      if (record && !prior[field]) Object.assign(record, source(state, segment));
    }
    if (segment.status === 'ended' && segment.activity?.startedAt && segment.activity.startedAt !== prior.activity?.startedAt) {
      // A corrected start may be later than the original observation. Keep its historical location.
      const start = Date.parse(segment.activity.startedAt);
      if (start > Date.parse(segment.activity.at) && start <= Date.parse(segment.history.at(-1)!.at))
        Object.assign(segment.activity, source(state, segment));
    }
    if (segment.activity && segment.status !== 'ended' &&
      observationFields.activity.some(key => prior.activity?.[key] !== segment.activity?.[key])) {
      const location = state.npc[segment.npcId]?.locationId;
      Object.assign(segment.activity, source(state, segment));
      if (location) segment.activity.observedLocationId = location;
      else delete segment.activity.observedLocationId;
    }
    const events = new Map(prior.timeline.map(row => [row.id, row]));
    for (const event of segment.timeline) {
      const old = events.get(event.id);
      if (!old) Object.assign(event, source(state, segment));
      else if (changed(old, event)) event.correction = source(state, segment);
    }
    const keepsakes = new Map(prior.keepsakes.map(row => [row.id, row]));
    for (const entry of segment.keepsakes)
      if (changed(keepsakes.get(entry.id), entry)) Object.assign(entry, source(state, segment));
    for (const key of ['promises', 'jointPlans'] as const) {
      const ids = new Set(prior[key].map(row => row.id));
      for (const row of segment[key]) if (!ids.has(row.id))
        for (const entry of row.history) Object.assign(entry, source(state, segment));
    }
  }
  const children = new Map(original.children.map(row => [row.childNpcId, row]));
  love.children.forEach(child => {
    const old = children.get(child.childNpcId);
    if (!old || child.segmentId !== old.segmentId || child.turnId !== old.turnId) {
      Object.assign(child, source(state));
      return;
    }
    if (!changed(old, child)) return;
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
