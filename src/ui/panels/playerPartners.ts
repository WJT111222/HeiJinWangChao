import { haremGenderPreference, haremJoinGenderAllowed } from '../../domain/harem/schema';
import type { NPC } from '../../domain/npc/schema';
import { isPartnerActivityStale } from '../../domain/pureLove/projection';
import type { PartnerSegment, PartnerTransition, PureLove } from '../../domain/pureLove/schema';
import { canEnd, eligiblePartner } from '../../domain/pureLove/validation';
import type { GameState } from '../../domain/state';

type Person = Pick<NPC, 'id' | 'identityKey' | 'age' | 'birthDate' | 'gender'> & { isContact: boolean };
type Child<T> = Pick<PureLove['children'][number], 'segmentId' | 'parentNpcId' | 'childNpcId' | 'childIdentityKey'
  | 'kinship' | 'protagonistParentage' | 'bornAt' | 'visibility'> & { person: T };
type Source = Pick<PartnerTransition, 'turnId' | 'reason'>;

// One Entities command can share the same source note across a private parentage
// update and a public record. Match that provenance exactly, never the story text.
function sourceKey(row: Source) {
  return row.turnId + '\n' + row.reason;
}

function visibleRecords(segment: PartnerSegment, privateNotes: Set<string>): PartnerSegment {
  if (!privateNotes.size) return segment;
  const visible = <T extends Source>(row: T) => privateNotes.has(sourceKey(row)) ? { ...row, reason: '' } : row;
  return {
    ...segment,
    history: segment.history.map(visible),
    livingSituation: segment.livingSituation && visible(segment.livingSituation),
    timeline: segment.timeline.map(row => row.correction
      ? { ...visible(row), correction: visible(row.correction) } : visible(row)),
    keepsakes: segment.keepsakes.map(visible),
    promises: segment.promises.map(row => ({ ...row, history: row.history.map(visible) })),
    jointPlans: segment.jointPlans.map(row => ({ ...row, history: row.history.map(visible) })),
  };
}

// A player can browse every episode. Reuse directory entries, leave diaries in
// their dedicated reader, and never use the model's bounded list of records.
export function playerPartners<T extends Person>(state: GameState, people: T[], worldEnabled: boolean) {
  const love = state.pureLove;
  if (state.relationshipMode !== 'pureLove' || !love) return;
  const directory = new Map(people.map(person => [person.id, person]));
  const children = new Map<string, Child<T>[]>();
  const privateNotes = new Set<string>();
  for (const row of love.children) {
    // Corrections replace the initial kinship and visibility in place. As in
    // the household dossier, its original source note can no longer be shown.
    if (row.visibility === 'internal' || row.corrections?.length) privateNotes.add(sourceKey(row));
    for (const correction of row.corrections ?? [])
      if (row.visibility === 'internal' || correction.visibility === 'internal') privateNotes.add(sourceKey(correction));
    const { segmentId, parentNpcId, childNpcId, childIdentityKey, kinship, protagonistParentage, bornAt, visibility } = row;
    const person = directory.get(childNpcId);
    if (visibility !== 'player_known' || person?.identityKey !== childIdentityKey ||
      love.segments[segmentId]?.npcId !== parentNpcId) continue;
    const family = children.get(segmentId) ?? [];
    family.push({ person, segmentId, parentNpcId, childNpcId, childIdentityKey, kinship, protagonistParentage, bornAt, visibility });
    children.set(segmentId, family);
  }

  const episodes = Object.values(love.segments).flatMap(segment => {
    const person = directory.get(segment.npcId);
    if (person?.identityKey !== segment.identityKey) return [];
    const { activity, innerThought, longTermGoals } = segment;
    const live = worldEnabled && segment.status !== 'ended';
    return [{
      ...visibleRecords(segment, privateNotes),
      pregnancy: person.gender === 'female' && segment.pregnancy?.visibility === 'player_known' ? segment.pregnancy : undefined,
      person, children: children.get(segment.id) ?? [], timePending: Boolean(state.openingTimePending),
      activity: activity && { ...activity, lastRecordedOnly: isPartnerActivityStale(state, segment, live) },
      innerThought: innerThought && { ...innerThought, lastRecordedOnly: !live },
      longTermGoals: longTermGoals && { ...longTermGoals, lastRecordedOnly: !live },
    } as const];
  });
  const active = episodes.find(row => row.id === love.activeSegmentId);
  const previous = episodes.filter(row => row.status === 'ended')
    .sort((a, b) => Date.parse(b.history.at(-1)!.at) - Date.parse(a.history.at(-1)!.at));
  const preference = haremGenderPreference(state);
  const candidates = active && !canEnd(active.status, 'replaced') ? [] :
    people.filter(person => person.isContact && person.id !== active?.npcId &&
      eligiblePartner(person, state.openingTimePending ? undefined : state.worldClock, state) &&
      haremJoinGenderAllowed(preference, person.gender));
  return { active, previous, candidates, autoDiary: love.autoDiary !== false };
}
