import { z } from 'zod';
import { IdSchema, TextSchema } from '../common';
import type { GameState } from '../state';
import { isProtagonistOnly } from '../systemFlow/publicity';
import type { PartnerRef, PartnerSegment } from './schema';

export const defaultDiaryReferenceTurns = 10;

export const DiaryRequestSchema = z.strictObject({
  npcId: IdSchema, identityKey: TextSchema, segmentId: IdSchema, reason: TextSchema.max(200),
});
export type DiaryRequest = z.infer<typeof DiaryRequestSchema>;

// Completion order may differ from game time. Only successfully archived entries count.
export function lastDiaryAt(state: GameState, target: PartnerRef): string | undefined {
  let latest: string | undefined;
  for (const { npcId, identityKey, at } of state.pureLove?.diaries ?? []) {
    if (npcId === target.npcId && identityKey === target.identityKey &&
      (!latest || Date.parse(at) > Date.parse(latest))) latest = at;
  }
  return latest;
}

function eligible(state: GameState, turnId: string, segment: PartnerSegment) {
  const person = state.npc[segment.npcId];
  if (person?.identityKey !== segment.identityKey || isProtagonistOnly(person)) return false;
  if (segment.status !== 'ended') return state.pureLove?.activeSegmentId === segment.id;
  const end = segment.history.at(-1);
  return end?.turnId === turnId && (end.endedBy === 'breakup' || end.endedBy === 'divorce');
}

export function validDiaryRequest(state: GameState, turnId: string, request: unknown): DiaryRequest | undefined {
  if (state.relationshipMode !== 'pureLove' || !state.pureLove || state.harem) return;
  const parsed = DiaryRequestSchema.safeParse(request);
  if (!parsed.success) return;
  const { segmentId, npcId, identityKey } = parsed.data;
  const segment = state.pureLove.segments[segmentId];
  if (segment?.npcId === npcId && segment.identityKey === identityKey && eligible(state, turnId, segment))
    return parsed.data;
}

// World receives a list of eligible references, never a diary or the full archived segments.
export function diaryTargets(state: GameState, turnId: string) {
  const love = state.pureLove;
  if (state.relationshipMode !== 'pureLove' || !love || state.harem || love.autoDiary === false) return [];
  return Object.values(love.segments).filter(row => eligible(state, turnId, row))
    .map(({ id: segmentId, npcId, identityKey }) => ({
      npcId, identityKey, segmentId, lastDiaryAt: lastDiaryAt(state, { npcId, identityKey }) ?? null,
    }));
}
