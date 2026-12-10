import { z } from 'zod';
import { CountSchema, IdSchema } from './common';

export const updateStages = ['entities', 'variables', 'world'] as const;
export const updateTargetKinds = ['protagonist', 'npc', 'location', 'organization', 'item', 'asset', 'income', 'debt', 'task', 'event', 'system', 'scene', 'history', 'phone', 'economy'] as const;
const detailKey = z.string().max(96).regex(/^[A-Za-z0-9_]+$/);
export const UpdateDetailSchema = z.strictObject({
  action: z.enum(['create', 'edit', 'delete', 'append', 'adjust', 'set']).optional(),
  target: z.strictObject({ kind: z.enum(updateTargetKinds), id: IdSchema.optional(), name: z.string().max(80).optional(), internal: z.literal(true).optional() }).optional(),
  command: detailKey.optional(),
  fields: z.array(detailKey).max(12).optional(),
  path: z.string().max(180).optional(),
  code: detailKey.optional(),
  rule: detailKey.optional(),
  expected: detailKey.optional(),
  actual: detailKey.optional(),
  source: z.string().max(360).optional(),
  shortened: z.literal(true).optional(),
  dependsOn: CountSchema.optional(),
  partial: z.literal(true).optional(),
  normalization: z.literal(true).optional(),
});
export type UpdateDetail = z.infer<typeof UpdateDetailSchema>;

export const SettlementFieldSchema = z.enum([
  'ownerRef', 'parentId', 'createdAtGameTime', 'locationId', 'actorRef', 'actorRefs', 'linkedEventId', 'linkedTaskIds', 'predecessorEventIds',
  'protagonistEntry', 'entryIntent', 'status', 'resolvedAt', 'fixedEndAt', 'estimatedEndAt', 'lastInteractionAt', 'worldClock', 'commandId',
  'at', 'expectedRevision', 'amount', 'price', 'healthText', 'quantity', 'name', 'type',
]);
export const SkippedUpdateSchema = z.strictObject({
  commandIndex: CountSchema,
  group: z.enum(['entities', 'variables', 'worldCommands', 'taskCommands', 'eventCommands']),
  groupIndex: CountSchema,
  category: z.enum(['item', 'economy', 'person', 'task', 'event', 'world', 'state']),
  field: SettlementFieldSchema.optional(),
  reason: z.enum(['syntax', 'schema', 'permission', 'reference', 'conflict', 'time', 'constraint', 'dependency', 'manual_restock', 'system_task_deadline']),
  detail: UpdateDetailSchema.optional(),
});
export type SkippedUpdate = z.infer<typeof SkippedUpdateSchema>;
export const UpdateSettlementSchema = z.strictObject({
  skipped: z.array(SkippedUpdateSchema),
  accepted: CountSchema,
  formatWarning: z.literal(true).optional(),
});
export const JournalSettlementSchema = z.strictObject({
  entities: UpdateSettlementSchema.optional(),
  variables: UpdateSettlementSchema.optional(),
  world: UpdateSettlementSchema.optional(),
  deferred: CountSchema.optional(),
  systemTaskIssues: z.array(z.strictObject({ taskId: IdSchema, message: z.string() })).optional(),
});
export const DeferredEventIdsSchema = z.array(IdSchema).refine(ids => ids.every((id, i) => i === 0 || ids[i - 1] < id));
