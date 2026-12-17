import { z } from 'zod';
import { CountSchema, GameTimeSchema, IdSchema, TextSchema } from '../common';
import type { GameState } from '../state';
import { diaryContext } from './diaryContext';
import { validDiaryRequest } from './diaryRequest';
import type { PureLove } from './schema';

type Entry = PureLove['diaries'][number];
type Source = Pick<Entry, 'turnId' | 'segmentId' | 'npcId' | 'identityKey' | 'at'>;

// Local dispatch data only. Never put the context or the retry ticket in GameState.
export const DiaryTaskSchema = z.strictObject({
  id: IdSchema, saveId: IdSchema, instance: IdSchema.nullable(),
  turnId: IdSchema, sourceRevision: CountSchema, segmentId: IdSchema,
  npcId: IdSchema, identityKey: TextSchema, at: GameTimeSchema,
  automatic: z.boolean(), context: z.string().min(1),
  status: z.enum(['queued', 'running', 'failed']), attempt: z.uuid().optional(), error: z.string().optional(),
});
export type DiaryTask = z.infer<typeof DiaryTaskSchema>;

export function makeDiaryTask(state: GameState, instance: string | null, jobs: DiaryTask[], request: unknown,
  automatic: boolean, diaryReferenceTurns?: number): DiaryTask | undefined {
  const source = state.journal.at(-1);
  const love = state.pureLove;
  if (!source || !love || (automatic && love.autoDiary === false)) return;
  const target = validDiaryRequest(state, source.turnId, request);
  if (!target) return;
  const { npcId, identityKey, segmentId } = target;
  const same = (entry: Source) => entry.turnId === source.turnId && entry.segmentId === segmentId;
  if (jobs.some(same) || love.diaries.some(same)) return;
  return {
    id: `diary-${crypto.randomUUID()}`, saveId: state.saveId, instance,
    turnId: source.turnId, sourceRevision: source.revision, segmentId, npcId, identityKey, at: state.worldClock,
    context: diaryContext(state, target, diaryReferenceTurns), automatic, status: 'queued',
  };
}

// Later turns can end this episode. The source must still exist, it need not be the current turn.
export function retainedDiarySource(state: GameState, source: Source & { sourceRevision?: number }) {
  const segment = state.pureLove?.segments[source.segmentId];
  const at = Date.parse(source.at);
  return state.relationshipMode === 'pureLove' && segment?.npcId === source.npcId &&
    segment.identityKey === source.identityKey && state.npc[source.npcId]?.identityKey === source.identityKey &&
    at >= Date.parse(segment.history[0].at) && at <= Date.parse(state.worldClock) &&
    (segment.status !== 'ended' || at <= Date.parse(segment.history.at(-1)!.at)) &&
    state.journal.some(row => row.turnId === source.turnId &&
      (source.sourceRevision === undefined || row.revision === source.sourceRevision));
}

// Action history and turn comparisons are independent of asynchronous diary writes.
export function withoutDiaryData(state: GameState) {
  if (!state.pureLove) return state;
  return { ...state, pureLove: { ...state.pureLove, diaries: [], autoDiary: undefined } };
}

export function mergeRetainedDiaries(before: GameState, current: GameState) {
  if (!before.pureLove || !current.pureLove) return;
  const archived = new Set(before.pureLove.diaries.map(row => row.id));
  for (const entry of current.pureLove.diaries) {
    if (!archived.has(entry.id) && retainedDiarySource(before, entry)) before.pureLove.diaries.push(entry);
  }
}
