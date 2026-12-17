import { personAge } from '../birthdays';
import { requireData } from '../common';
import { npcKnowledgeKind } from '../memories/schema';
import { isInitialCompanion } from '../npc/initialCompanions';
import type { GameState } from '../state';
import { refersToProtagonistOnly } from '../systemFlow/publicity';
import { lastDiaryAt, validDiaryRequest, type DiaryRequest } from './diaryRequest';
import { windowed } from './projection';
import type { PartnerSegment } from './schema';

type Agreement = PartnerSegment['promises'][number] | PartnerSegment['jointPlans'][number];

function recentAgreements(rows: Agreement[], turns: ReadonlySet<string>) {
  return windowed(rows, row => row.history.at(-1)!, turns, undefined, 3).map(row => {
    const { content, status, at } = row.history.at(-1)!;
    return { content, status, at };
  });
}

// Freeze the author's view at settlement. Never rebuild it from a later save on retry.
export function diaryContext(state: GameState, request: DiaryRequest): string {
  const turnId = state.journal.at(-1)?.turnId ?? '';
  requireData(validDiaryRequest(state, turnId, request), 'PARTNER_REFERENCE', '日记对象与本回合的伴侣档案不符');
  const npc = state.npc[request.npcId];
  const segment = state.pureLove!.segments[request.segmentId];
  const { activity, innerThought, longTermGoals, livingSituation } = segment;
  const turns = new Set([turnId]);
  // knownInformation duplicates original memories without their visibility.
  // The author's own originals retain both access and knowledge provenance.
  const memories = npc.memories.slice(-8)
    .filter(row => row.visibility !== 'internal' && !refersToProtagonistOnly(state, row.affectedEntityRefs))
    .map(row => ({ at: row.createdAtGameTime, text: row.text, knowledgeKind: npcKnowledgeKind(row) }));

  return JSON.stringify({
    worldClock: state.worldClock, lastDiaryAt: lastDiaryAt(state, request), reason: request.reason,
    npc: {
      name: npc.name, age: personAge(npc, state.worldClock), gender: npc.gender, identity: npc.identity,
      temperament: npc.temperament, background: npc.background, health: npc.healthText,
      location: npc.locationId && state.locations[npc.locationId]?.name, memories,
      ...(npc.kind === 'special' ? {
        experience: npc.detailedBackground, habits: npc.habits.slice(0, 4), goals: npc.activeGoals.slice(0, 4),
      } : {}),
    },
    relationship: {
      status: segment.status, description: npc.relationshipText, address: npc.addressing?.npcToPlayer,
      affinity: isInitialCompanion(state, npc.id) && !npc.affinityConfirmed ? undefined : npc.affinity,
      history: segment.history.slice(-4).filter(row => row.status !== 'unconfirmed')
        .map(({ at, status, endedBy }) => ({ at, status, endedBy })),
    },
    activity: activity && { text: activity.text, at: activity.at, startedAt: activity.startedAt,
      expectedEndAt: activity.expectedEndAt },
    innerThought: innerThought && { text: innerThought.text, at: innerThought.at },
    longTermGoals: longTermGoals && { goals: longTermGoals.goals.slice(0, 4), at: longTermGoals.at },
    livingSituation: livingSituation && { text: livingSituation.text, at: livingSituation.at },
    timeline: windowed(segment.timeline, row => row.correction ?? row, turns)
      .map(({ text, occurredAt }) => ({ text, occurredAt })),
    keepsakes: windowed(segment.keepsakes, row => row, turns, undefined, 3)
      .map(({ name, obtainedAt, meaning, status }) => ({ name, obtainedAt, meaning, status })),
    promises: recentAgreements(segment.promises, turns),
    jointPlans: recentAgreements(segment.jointPlans, turns),
  }, (_key, value: unknown) => typeof value === 'string' && value.length > 500 ? value.slice(0, 500) + '…' : value);
}
