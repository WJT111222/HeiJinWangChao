import { z } from 'zod';
import { CountSchema, GameTimeSchema, IdSchema, TextSchema, entityTable } from '../common';
import { parentage } from '../harem/schema';

export const RelationshipModeSchema = z.enum(['harem', 'pureLove']);
export type RelationshipMode = z.infer<typeof RelationshipModeSchema>;
// Read the legacy default without materializing a field in existing saves or requests.
export function relationshipMode(state: { relationshipMode?: RelationshipMode }): RelationshipMode {
  return state.relationshipMode ?? 'harem';
}

export const FormalStatusSchema = z.enum(['dating', 'engaged', 'married']);
const status = z.enum(['unconfirmed', ...FormalStatusSchema.options, 'ended']);
const ending = z.enum(['breakup', 'divorce', 'bereavement']);
const subject = { npcId: IdSchema, identityKey: TextSchema };
const source = { turnId: IdSchema, at: GameTimeSchema, reason: TextSchema };
const transition = z.strictObject({
  ...source, status, endedBy: z.enum(['unbound', 'replaced', ...ending.options]).optional(),
});
const promiseState = z.enum(['pending', 'fulfilled', 'renegotiated', 'broken', 'expired']);
const planState = z.enum(['preparing', 'active', 'blocked', 'completed', 'cancelled']);
function agreement<S extends typeof promiseState | typeof planState>(stage: S) {
  return z.strictObject({ id: IdSchema,
    history: z.array(z.strictObject({ ...source, content: TextSchema, status: stage })).min(1) });
}

const segment = z.strictObject({
  id: IdSchema, ...subject,
  origin: z.enum(['opening', 'manual', 'story']),
  status, history: z.array(transition).min(1),
  // All observations and shared records belong to this specific relationship episode.
  activity: z.strictObject({
    ...source, text: TextSchema, startedAt: GameTimeSchema.nullable(), expectedEndAt: GameTimeSchema.nullable(),
    observedLocationId: IdSchema.optional(),
  }).optional(),
  innerThought: z.strictObject({ ...source, text: TextSchema }).optional(),
  longTermGoals: z.strictObject({ ...source, goals: z.array(TextSchema) }).optional(),
  livingSituation: z.strictObject({ ...source, text: TextSchema }).optional(),
  timeline: z.array(z.strictObject({ ...source, id: IdSchema, occurredAt: GameTimeSchema.nullable(), text: TextSchema })),
  keepsakes: z.array(z.strictObject({
    ...source, id: IdSchema, name: TextSchema, obtainedAt: GameTimeSchema.nullable(),
    description: TextSchema, meaning: TextSchema, status: TextSchema,
  })),
  promises: z.array(agreement(promiseState)),
  jointPlans: z.array(agreement(planState)),
});
export type PartnerSegment = z.infer<typeof segment>;
export type PartnerRef = Pick<PartnerSegment, 'npcId' | 'identityKey'>;
export type PartnerTransition = PartnerSegment['history'][number];

const child = parentage.extend({
  ...source, segmentId: IdSchema, childIdentityKey: TextSchema,
  disclosure: z.strictObject(source).optional(),
  corrections: z.array(z.strictObject({ ...source, visibility: parentage.shape.visibility })).optional(),
});
// A separate archive, never a model memory or part of a command. Preserve original whitespace.
const diary = z.strictObject({
  id: IdSchema, segmentId: IdSchema, ...subject, turnId: IdSchema, at: GameTimeSchema,
  body: z.string().refine(value => value.trim().length > 0, '日记原文不能为空'),
});
export const PureLoveSchema = z.strictObject({
  activeSegmentId: IdSchema.optional(), segments: entityTable(segment), children: z.array(child), diaries: z.array(diary),
});
export type PureLove = z.infer<typeof PureLoveSchema>;
export function emptyPureLove(): PureLove {
  return { segments: {}, children: [], diaries: [] };
}

// PR 1 only exposes the domain protocol for an explicit story fact. NPC descriptions
// remain owned by the cited CreateNpc/UpdateNpc, never by this command.
// Older candidates may supply a per-change note. It is archival text, never a required story excerpt.
const fact = { ...subject, segmentId: IdSchema, relationshipCommandId: IdSchema, quote: TextSchema.optional() };
export const PureLoveCommandSchema = z.strictObject({
  type: z.literal('ApplyPureLoveChanges'), commandId: IdSchema, expectedRevision: CountSchema, evidence: TextSchema,
  changes: z.array(z.discriminatedUnion('op', [
    z.strictObject({ op: z.literal('establish'), ...fact, mutual: z.literal(true), status: FormalStatusSchema }),
    z.strictObject({ op: z.literal('end'), ...fact, reason: ending }),
  ])).min(1),
});
export type PureLoveCommand = z.infer<typeof PureLoveCommandSchema>;
