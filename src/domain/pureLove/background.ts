import { z } from 'zod';
import { CountSchema, GameTimeSchema, IdSchema, TextSchema, requireData } from '../common';
import type { GameState } from '../state';

export const PureLoveBackgroundCommandSchema = z.strictObject({
  type: z.literal('ApplyPureLoveBackground'), commandId: IdSchema, evidence: TextSchema,
  expectedRevision: CountSchema, npcId: IdSchema, identityKey: TextSchema, segmentId: IdSchema,
  changes: z.strictObject({
    activity: z.strictObject({
      text: TextSchema, startedAt: GameTimeSchema.nullable().optional(), expectedEndAt: GameTimeSchema.nullable(),
    }).optional(),
    innerThought: TextSchema.optional(),
    longTermGoals: z.array(TextSchema).optional(),
  }).refine(changes => changes.activity || changes.innerThought || changes.longTermGoals, '缺少伴侣动态变更'),
});
type Background = z.infer<typeof PureLoveBackgroundCommandSchema>;

export function validActivityTime(startedAt: string | null, expectedEndAt: string | null, recordedAt: string) {
  return !startedAt || Date.parse(startedAt) <= Date.parse(recordedAt) &&
    (!expectedEndAt || Date.parse(expectedEndAt) >= Date.parse(startedAt));
}

// Run last on the disposable turn projection, after both NPC movement and relationship changes.
export function applyPureLoveBackground(state: GameState, command: Background, turnId: string) {
  const { npcId, identityKey, segmentId, changes } = command;
  const love = state.pureLove;
  requireData(state.relationshipMode === 'pureLove' && love && !state.harem,
    'RELATIONSHIP_MODE_CONFLICT', '只有纯爱存档可以更新伴侣动态');
  requireData(state.revision === command.expectedRevision, 'REVISION_CONFLICT', '伴侣动态的存档版本已改变');
  const current = love.segments[segmentId];
  requireData(love.activeSegmentId === segmentId && current && current.status !== 'ended',
    'PARTNER_CONFLICT', '只能更新现役伴侣的动态');
  const person = state.npc[npcId];
  requireData(current.npcId === npcId && current.identityKey === identityKey && person?.identityKey === identityKey,
    'NPC_IDENTITY', '伴侣动态的稳定身份不符');
  const source = { turnId, at: state.worldClock, reason: command.evidence };
  if (changes.activity) {
    // Omitted start means continuation. Explicit null means the actual start is unknown.
    const { text, expectedEndAt } = changes.activity;
    const startedAt = changes.activity.startedAt === undefined ? current.activity?.startedAt ?? null : changes.activity.startedAt;
    requireData(validActivityTime(startedAt, expectedEndAt, source.at),
      'PARTNER_ACTIVITY_TIME', '伴侣活动开始时间晚于记录或预计结束时间');
    current.activity = { ...source, text, startedAt, expectedEndAt,
      ...(person.locationId ? { observedLocationId: person.locationId } : {}) };
  }
  if (changes.innerThought !== undefined) current.innerThought = { ...source, text: changes.innerThought };
  if (changes.longTermGoals !== undefined) current.longTermGoals = { ...source, goals: changes.longTermGoals };
}
