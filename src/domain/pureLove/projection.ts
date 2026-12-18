import type { RecallCues } from '../memories/recall';
import { pregnancyFacts } from '../pregnancy';
import type { GameState } from '../state';
import { isProtagonistOnly } from '../systemFlow/publicity';
import type { PartnerSegment } from './schema';

type Source = { turnId: string; at: string };
type Agreement = PartnerSegment['promises'][number] | PartnerSegment['jointPlans'][number];

// Only select by record metadata and the existing journal recall. Keep the
// latest changes in view even when many older agreements are still open.
export function windowed<T>(rows: T[], source: (row: T) => Source, turns: ReadonlySet<string>,
  priority?: (row: T) => boolean, limit = 6) {
  const latest = rows.slice().reverse().sort((a, b) => Date.parse(source(b).at) - Date.parse(source(a).at));
  const selected = new Set(latest.slice(0, 2));
  for (const include of [priority, (row: T) => turns.has(source(row).turnId), () => true]) {
    if (!include) continue;
    for (const row of latest) {
      if (selected.size >= limit) break;
      if (include(row)) selected.add(row);
    }
  }
  return latest.filter(row => selected.has(row)).reverse();
}

function agreements(rows: Agreement[], turns: ReadonlySet<string>) {
  const last = (row: Agreement) => row.history.at(-1)!;
  return windowed(rows, last, turns, row =>
    ['pending', 'renegotiated', 'preparing', 'active', 'blocked'].includes(last(row).status))
    .map(row => {
      const { content, status, at } = last(row);
      return { id: row.id, content, status, at };
    });
}

export function isPartnerActivityStale(state: GameState, { npcId, activity }: PartnerSegment, worldEnabled: boolean) {
  // A changed observation site or elapsed estimate only asks for a fresh
  // assessment. Neither implies that an activity has stopped.
  return !worldEnabled || !activity?.observedLocationId ||
    activity.observedLocationId !== state.npc[npcId].locationId ||
    (activity.expectedEndAt !== null && Date.parse(activity.expectedEndAt) <= Date.parse(state.worldClock));
}

function current(state: GameState, segment: PartnerSegment, turns: ReadonlySet<string>, worldEnabled: boolean, playerKnownOnly: boolean) {
  const { npcId, identityKey, status, origin, history, activity, innerThought, longTermGoals, livingSituation } = segment;
  return {
    npcId, identityKey, segmentId: segment.id, status, origin,
    history: history.slice(-4).map(change => ({ status: change.status, at: state.openingTimePending ? null : change.at })),
    activity: activity && { text: activity.text, startedAt: activity.startedAt, expectedEndAt: activity.expectedEndAt,
      at: activity.at, lastRecordedOnly: isPartnerActivityStale(state, segment, worldEnabled) },
    innerThought: innerThought && { text: innerThought.text, at: innerThought.at, lastRecordedOnly: !worldEnabled },
    longTermGoals: longTermGoals && { goals: longTermGoals.goals.slice(0, 4), at: longTermGoals.at, lastRecordedOnly: !worldEnabled },
    pregnancy: state.npc[npcId].gender === 'female' && segment.pregnancy &&
      (!playerKnownOnly || segment.pregnancy.visibility === 'player_known') ? pregnancyFacts(segment.pregnancy) : undefined,
    livingSituation: livingSituation && { text: livingSituation.text, at: livingSituation.at },
    timeline: windowed(segment.timeline, entry => entry.correction ?? entry, turns, entry => turns.has(entry.turnId))
      .map(({ id, occurredAt, text }) => ({ id, occurredAt, text })),
    keepsakes: windowed(segment.keepsakes, entry => entry, turns)
      .map(({ id, name, obtainedAt, description, meaning, status }) => ({ id, name, obtainedAt, description, meaning, status })),
    promises: agreements(segment.promises, turns),
    jointPlans: agreements(segment.jointPlans, turns),
  };
}

// Whitelist facts from the active episode. Archived personal observations,
// source notes, full change logs and diaries never enter the model projection.
export function pureLoveContext(state: GameState, stage: RecallCues['stage'], turns: ReadonlySet<string>, worldEnabled = true) {
  const love = state.pureLove;
  if (state.relationshipMode !== 'pureLove' || !love || stage === 'variables') return;
  const visible = (id: string) => stage !== 'world' || !isProtagonistOnly(state.npc[id]);
  const active = love.activeSegmentId ? love.segments[love.activeSegmentId] : undefined;
  const ended = Object.values(love.segments).filter(row => row.status === 'ended' && visible(row.npcId));
  const children = love.children.filter(row => visible(row.parentNpcId) && visible(row.childNpcId) &&
    (stage !== 'story' || row.visibility === 'player_known'));
  return {
    active: active && visible(active.npcId) ? current(state, active, turns, worldEnabled, stage === 'story') : null,
    previous: windowed(ended, row => row.history.at(-1)!, turns, row => row.npcId === active?.npcId, 3)
      .map(({ id, npcId, history }) => ({
        segmentId: id, npcId, statusBeforeEnd: history.at(-2)?.status,
        endedBy: history.at(-1)!.endedBy, endedAt: history.at(-1)!.at,
      })),
    children: windowed(children, row => row.disclosure ?? row.corrections?.at(-1) ?? row,
      turns, row => state.npc[row.childNpcId].onScene)
      .map(({ segmentId, parentNpcId, childNpcId, childIdentityKey, protagonistParentage, kinship, bornAt, visibility }) => ({
        segmentId, parentNpcId, identityKey: love.segments[segmentId].identityKey,
        childNpcId, childIdentityKey, protagonistParentage, kinship, bornAt, visibility,
      })),
  };
}
