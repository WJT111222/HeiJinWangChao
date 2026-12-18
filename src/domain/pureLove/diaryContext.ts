import { requireData } from '../common';
import { isInitialCompanion } from '../npc/initialCompanions';
import { pregnancyFacts } from '../pregnancy';
import type { GameState } from '../state';
import { diaryAuthor } from './diaryAuthor';
import { defaultDiaryReferenceTurns, lastDiaryAt, validDiaryRequest, type DiaryRequest } from './diaryRequest';
import { windowed } from './projection';
import type { PartnerSegment } from './schema';

type Agreement = PartnerSegment['promises'][number] | PartnerSegment['jointPlans'][number];

// The source is always the last committed turn of this snapshot. A name match selects a
// whole turn, never a fact, a point of view, or a piece of a character's knowledge.
function diaryNarratives(state: GameState, npcId: string, limit: number) {
  const { name, aliases } = state.npc[npcId];
  const names = [name, ...aliases];
  const selected = [];
  for (let index = state.journal.length - 1; index >= 0 && selected.length < limit; index--) {
    const { story, scene, turnId } = state.journal[index];
    if (names.some(value => story.narrative.includes(value))) {
      selected.push({ turnId, turnNumber: index + 1, worldClock: scene?.worldClock ?? null, narrative: story.narrative });
    }
  }
  return selected.reverse();
}

// Keep the previous shared-record excerpts separate from the full historical narratives.
function recordText(text: string) {
  return text.length > 500 ? text.slice(0, 500) + '…' : text;
}

function recentAgreements(rows: Agreement[], turns: ReadonlySet<string>) {
  return windowed(rows, row => row.history.at(-1)!, turns, undefined, 3).map(row => {
    const { content, status, at } = row.history.at(-1)!;
    return { content: recordText(content), status, at };
  });
}

// Freeze the author's view at settlement. Never rebuild it from a later save on retry.
export function diaryContext(state: GameState, request: DiaryRequest, diaryReferenceTurns = defaultDiaryReferenceTurns): string {
  const sourceTurnId = state.journal.at(-1)?.turnId;
  requireData(sourceTurnId && validDiaryRequest(state, sourceTurnId, request), 'PARTNER_REFERENCE', '日记对象与本回合的伴侣档案不符');
  const npc = state.npc[request.npcId];
  const segment = state.pureLove!.segments[request.segmentId];
  const { activity, innerThought, longTermGoals, livingSituation } = segment;
  const narrativeTurns = diaryNarratives(state, npc.id, diaryReferenceTurns);
  const turns = new Set([sourceTurnId, ...narrativeTurns.map(row => row.turnId)]);

  return JSON.stringify({
    sourceTurnId, sourceTurnNumber: state.turnNumber, worldClock: state.worldClock,
    lastDiaryAt: lastDiaryAt(state, request), reason: request.reason,
    ...diaryAuthor(state, segment, turns),
    relationship: {
      protagonist: state.protagonist.name,
      status: segment.status, description: npc.relationshipText, address: npc.addressing?.npcToPlayer,
      affinity: isInitialCompanion(state, npc.id) && !npc.affinityConfirmed ? undefined : npc.affinity,
      history: segment.history.slice(-4).filter(row => row.status !== 'unconfirmed')
        .map(({ at, status, endedBy }) => ({ at, status, endedBy })),
    },
    activity: activity && { text: activity.text, at: activity.at, startedAt: activity.startedAt,
      expectedEndAt: activity.expectedEndAt },
    innerThought: innerThought && { text: innerThought.text, at: innerThought.at },
    longTermGoals: longTermGoals && { goals: longTermGoals.goals, at: longTermGoals.at },
    pregnancy: npc.gender === 'female' && segment.pregnancy ? pregnancyFacts(segment.pregnancy) : undefined,
    livingSituation: livingSituation && { text: livingSituation.text, at: livingSituation.at },
    timeline: windowed(segment.timeline, row => row.correction ?? row, turns, row => turns.has(row.turnId))
      .map(({ text, occurredAt }) => ({ text: recordText(text), occurredAt })),
    keepsakes: windowed(segment.keepsakes, row => row, turns, undefined, 3)
      .map(({ name, obtainedAt, description, meaning, status }) => ({
        name, obtainedAt, description: recordText(description), meaning: recordText(meaning), status,
      })),
    promises: recentAgreements(segment.promises, turns),
    jointPlans: recentAgreements(segment.jointPlans, turns),
    diaryReferenceTurns, narrativeTurns,
  });
}
