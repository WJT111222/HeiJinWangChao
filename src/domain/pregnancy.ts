import { z } from 'zod';
import { GameTimeSchema, IdSchema, TextSchema } from './common';

export const PregnancyValueSchema = z.strictObject({
  status: z.enum(['unknown', 'not_pregnant', 'suspected', 'confirmed', 'ended']),
  startedAt: GameTimeSchema.optional(),
  confirmedAt: GameTimeSchema.optional(),
  estimatedDueAt: GameTimeSchema.optional(),
  endedAt: GameTimeSchema.optional(),
  outcome: z.enum(['birth', 'loss', 'termination', 'other', 'unknown']).optional(),
  visibility: z.enum(['player_known', 'internal']),
});
export const PregnancySchema = PregnancyValueSchema.extend({ turnId: IdSchema, at: GameTimeSchema, reason: TextSchema });
export type Pregnancy = z.infer<typeof PregnancySchema>;

export function isPregnancyChange(value: unknown): value is { op: 'pregnancy' } {
  return !!value && typeof value === 'object' && 'op' in value && value.op === 'pregnancy';
}

export function pregnancyAfterClock(p: Pick<Pregnancy, 'startedAt' | 'confirmedAt' | 'endedAt'>, clock: number) {
  return [p.startedAt, p.confirmedAt, p.endedAt].some(at => at !== undefined && Date.parse(at) > clock);
}

export function pregnancyFacts(record: Pregnancy) {
  const { status, startedAt, confirmedAt, estimatedDueAt, endedAt, outcome, visibility } = record;
  return { status, startedAt, confirmedAt, estimatedDueAt, endedAt, outcome, visibility };
}

// Preserve the original household date and status checks for both modes.
export function pregnancyIssue(p: Pregnancy, now: number, pendingClockTurn?: string) {
  const at = Date.parse(p.at),
    start = p.startedAt && Date.parse(p.startedAt),
    confirmed = p.confirmedAt && Date.parse(p.confirmedAt);
  const end = p.endedAt && Date.parse(p.endedAt),
    due = p.estimatedDueAt && Date.parse(p.estimatedDueAt);
  if (
    at > now ||
    (p.turnId !== pendingClockTurn && pregnancyAfterClock(p, at)) ||
    (typeof start === 'number' && [confirmed, end, due].some((t) => typeof t === 'number' && t < start)) ||
    (typeof confirmed === 'number' && typeof end === 'number' && end < confirmed) ||
    (p.status !== 'ended' && (p.endedAt || p.outcome)) ||
    (p.confirmedAt && p.status !== 'confirmed' && p.status !== 'ended') ||
    (['unknown', 'not_pregnant'].includes(p.status) && (p.startedAt || p.estimatedDueAt))
  )
    return '妊娠状态与记录日期不一致';
}

/** Variable edits may supply the business value. Provenance comes from the save. */
export function preparePregnancyEdit(prior: Pregnancy | undefined, value: unknown,
  source: Pick<Pregnancy, 'turnId' | 'at' | 'reason'>) {
  if (value === null || value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('请输入妊娠记录对象，或清空整条记录。');
  const { at, turnId, reason, ...facts } = value as Record<string, unknown>;
  if ((at !== undefined && at !== prior?.at) || (turnId !== undefined && turnId !== prior?.turnId) ||
      (reason !== undefined && reason !== prior?.reason))
    throw new Error('妊娠记录的来源字段由存档维护。');
  const parsed = PregnancyValueSchema.safeParse(facts);
  if (!parsed.success) throw new Error('请检查妊娠状态、知情范围和带时区的游戏日期。');
  return { ...parsed.data, ...source };
}
