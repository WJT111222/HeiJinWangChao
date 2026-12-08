import { z } from 'zod';
import { ChronicleSchema } from '../history/schema';
import { IdSchema, IdsSchema, TextSchema, StringsSchema, GameTimeSchema, ActorRefSchema, VisibilitySchema } from '../common';

// 任务与事件共用认知分类；保留既有导出名称和任务协议。
export const TaskResultKnowledgeSchema = z.strictObject({
  facts: z.array(TextSchema.max(4000)).max(12),
  reported: z.array(TextSchema.max(4000)).max(12),
  suspected: z.array(TextSchema.max(4000)).max(12),
});
const EventStatusSchema = z.enum(['scheduled', 'active', 'resolved', 'blocked', 'cancelled']);
export const EventContinuationSchema = z.discriminatedUnion('direction', [
  z.strictObject({direction:z.literal('protagonist'),reason:TextSchema.max(2000),
    entry:z.strictObject({channel:TextSchema.max(200),cue:TextSchema.max(2000),locationId:IdSchema.optional()})}),
  z.strictObject({direction:z.literal('world'),reason:TextSchema.max(2000),followup:TextSchema.max(2000)}),
  z.strictObject({direction:z.literal('end'),reason:TextSchema.max(2000)}),
]);
export const EventInteractionSchema = z.strictObject({
  eventId:IdSchema,entryId:IdSchema,
  action:z.enum(['presented','declined','left','interrupted','invalidated','acknowledged']),
});
export const ProtagonistEventEntrySchema = z.strictObject({
  id:IdSchema,sourceTurnId:IdSchema,queuedAt:GameTimeSchema,
  channel:TextSchema.max(200),cue:TextSchema.max(2000),locationId:IdSchema.optional(),
  status:z.enum(['pending','presented','declined','left','interrupted','invalidated','acknowledged']),
  handledTurnId:IdSchema.optional(),textEvidence:TextSchema.max(8000).optional(),
  recoverySource:z.literal('player-confirmed-legacy-notification').optional(),
}).meta({readOnly:true,description:'程序维护；排队来自本次World验证，处理来自下一幕Story结构化回执，正式提交前不生效。'});
// 程序保存主角此前已知的事件投影；世界更新不能借旧known标记传播新进展。
export const ProtagonistEventKnowledgeSchema = z.strictObject({
  worldUpdateTurnId: IdSchema, title: TextSchema, startAt: GameTimeSchema.optional(),
  notice: TextSchema.max(8000).optional(), knowledgeKind: z.enum(['observed', 'reported']).optional(),
  status: EventStatusSchema.optional(), resolutionText: z.string().optional(),
}).meta({ readOnly: true, description: '程序维护的主角已知快照，模型不得编造或修改。' });
export const StoredWorldEventSchema = z.strictObject({
  id: IdSchema, title: TextSchema,
  status: EventStatusSchema,
  startAt: GameTimeSchema, estimatedEndAt: GameTimeSchema.optional(), completionCondition: z.string().optional(),
  resolvedAt: GameTimeSchema.optional(), locationId: IdSchema.optional(),
  locationText: z.string().optional().catch(undefined), developmentPhase: z.string().optional().catch(undefined),
  revealVia: z.string().optional().catch(undefined),
  actorRefs: z.array(ActorRefSchema), linkedTaskIds: IdsSchema,
  prerequisites: StringsSchema, blockers: StringsSchema,
  visibility: VisibilitySchema, impact: z.enum(['minor', 'significant', 'major']),
  resolutionText: z.string().optional(), sourceTurnIds: IdsSchema,
  resultKnowledge: TaskResultKnowledgeSchema.optional(), // 旧事件不补造核实结论。
  backgroundText: TextSchema.optional(), goalText: TextSchema.optional(),
  outcome: z.enum(['success', 'failure', 'changed', 'cancelled']).optional(),
  predecessorEventIds: IdsSchema.optional(),
  // Absent means an unchanged legacy V6 event, never an inferred main/sub event.
  eventKind: z.enum(['main', 'sub']).optional(),
  parentEventId: IdSchema.optional(), fixedEndAt: GameTimeSchema.optional(),
  protagonistKnowledge: ProtagonistEventKnowledgeSchema.optional(),
  // Declared on creation and retained even when the continuation changes to end.
  entryIntent: z.enum(['notification','decision']).optional(),
  continuation: EventContinuationSchema.optional(),
  protagonistEntry: ProtagonistEventEntrySchema.optional(),
});
// 新规划的权威写入契约；旧档/旧候选只用StoredWorldEventSchema读取，不伪造缺失规划。
const PlannedEventSchema = StoredWorldEventSchema.extend({
  backgroundText: TextSchema, goalText: TextSchema,
  actorRefs: z.array(ActorRefSchema).min(1),
});
export const WorldEventSchema = z.union([
  PlannedEventSchema.extend({ eventKind: z.undefined().optional(), parentEventId: z.never().optional(),
    fixedEndAt: z.never().optional(), estimatedEndAt: GameTimeSchema }),
  PlannedEventSchema.extend({ eventKind: z.literal('main'), parentEventId: z.never().optional(),
    fixedEndAt: z.never().optional(), estimatedEndAt: GameTimeSchema }),
  PlannedEventSchema.extend({ eventKind: z.literal('sub'), parentEventId: IdSchema,
    fixedEndAt: GameTimeSchema, estimatedEndAt: z.never().optional() }),
]);
// Select the declared shape for precise field diagnostics; the union remains the public JSON contract.
const planVariant = (event: Pick<WorldEvent, 'eventKind'>) => event.eventKind === 'main' ? 1 : event.eventKind === 'sub' ? 2 : 0;
export function plannedEventSchema(event: Pick<WorldEvent,'eventKind'>) {
  return WorldEventSchema.options[planVariant(event)];
}
const storedPlans = WorldEventSchema.options.map(schema => schema.extend({ actorRefs: StoredWorldEventSchema.shape.actorRefs }));
/** 存档允许删除最后一名参与者；计划字段和主子结构继续校验。 */
export function storedEventPlanSchema(event: Pick<WorldEvent, 'eventKind'>) {
  return storedPlans[planVariant(event)];
}
// Scene creation records an event formed in the scene. Scheduling and entry metadata stay with World.
export const SceneEventCreationSchema = PlannedEventSchema.pick({
  title:true, backgroundText:true, goalText:true, status:true, startAt:true, estimatedEndAt:true,
  locationId:true, actorRefs:true, linkedTaskIds:true, prerequisites:true, blockers:true,
  visibility:true, impact:true, completionCondition:true, resolvedAt:true, resolutionText:true, outcome:true, resultKnowledge:true,
}).extend({estimatedEndAt:GameTimeSchema});
export const SceneEventStateSchema = StoredWorldEventSchema.pick({status:true,resolvedAt:true,resolutionText:true,outcome:true,resultKnowledge:true}).extend({status:z.enum(['active','blocked','resolved','cancelled'])});
const RetiredEventDetailSchema = StoredWorldEventSchema.pick({
  title: true, startAt: true, estimatedEndAt: true, resolvedAt: true, actorRefs: true,
  locationId: true, locationText: true, visibility: true, impact: true, resolutionText: true, resultKnowledge: true, outcome: true,
  protagonistKnowledge: true,
});
export const RetiredEventSchema = z.strictObject({
  id: IdSchema, status: z.enum(['resolved', 'cancelled']), retiredAt: GameTimeSchema,
  sourceTurnIds: IdsSchema, linkedTaskIds: IdsSchema, predecessorEventIds: IdsSchema,
  // Keep explicit identity/ownership even when the full terminal record is cleaned up.
  eventKind: z.enum(['main', 'sub']).optional(), parentEventId: IdSchema.optional(),
  startAt: GameTimeSchema.optional(), fixedEndAt: GameTimeSchema.optional(),
  // 普通无引用事件只留轻量身份，必要因果/重大结果留紧凑成果，不保存背景/目标/阻碍全文。
  detail: RetiredEventDetailSchema.optional(),
});
export type RetiredEvent = z.infer<typeof RetiredEventSchema>;
export type TimelineEntry = z.infer<typeof TimelineEntrySchema>;
// 只保留实际结果与经过明确传递的内容，不将执行者的全部知识授予接收者。
// result是完整叙述，可能混有引述；不能默认将其每个子句都视为客观事实。
export const TaskResolutionSchema = z.strictObject({
  at: GameTimeSchema, outcome: z.enum(['success', 'failure', 'cancelled']),
  result: TextSchema.max(4000), reason: TextSchema.max(4000), sourceTurnId: IdSchema,
  resultKnowledge: TaskResultKnowledgeSchema.optional(), // 旧档缺省不补造核实结论。
});
export const TaskHandoffSchema = z.strictObject({
  fromTaskId: IdSchema, at: GameTimeSchema, channel: TextSchema.max(500),
  content: TextSchema.max(4000), necessity: TextSchema.max(2000),
  knowledgeKind: z.enum(['observed', 'reported']),
  summaryBasis: z.strictObject({ mode: z.literal('faithful_summary'), resultExcerpt: TextSchema.max(4000) }).optional(),
});
export const WorldTaskSchema = z.strictObject({
  id: IdSchema, actorRef: ActorRefSchema, goal: TextSchema,
  startAt: GameTimeSchema, dueAt: GameTimeSchema.optional(), completionCondition: z.string().optional(),
  status: z.enum(['planned', 'active', 'completed', 'blocked', 'cancelled']),
  locationId: IdSchema.optional(), linkedEventId: IdSchema.optional(),
  prerequisites: StringsSchema, blockers: StringsSchema,
  resolution: TaskResolutionSchema.optional(), handoff: TaskHandoffSchema.optional(),
});
/** Existing tasks can retain their history after a player removes the assignee. */
export const StoredWorldTaskSchema = WorldTaskSchema.extend({ actorRef: ActorRefSchema.optional() });
export type StoredWorldTask = z.infer<typeof StoredWorldTaskSchema>;
// 历史是独立记录。信息性质由模型声明，程序不做可信度/重大程度审批。
export const HistoryRecordSchema = z.strictObject({
  id: IdSchema, title: TextSchema, summary: TextSchema,
  occurredAt: GameTimeSchema.optional(), occurredTimeText: TextSchema.optional(),
  knowledgeKind: z.enum(['established', 'reported', 'suspected']),
  sourceRef: ActorRefSchema.optional(), sourceText: TextSchema.optional(),
  actorRefs: z.array(ActorRefSchema).default([]), locationId: IdSchema.optional(),
  eventId: IdSchema.optional(), relatedEntryIds: IdsSchema.default([]),
  chronicle: ChronicleSchema.optional(),
});
export const TimelineEntrySchema = HistoryRecordSchema.extend({
  recordedAt: GameTimeSchema, sourceTurnId: IdSchema,
});
export type WorldEvent = z.infer<typeof StoredWorldEventSchema>;

// Existing scene authorities are explicit. Receipt of a notification is never scene authority.
export function isSceneEntryReceipt(status: z.infer<typeof ProtagonistEventEntrySchema>['status']) {
  return status === 'presented' || status === 'declined' || status === 'left' || status === 'interrupted';
}
export type WorldTask = z.infer<typeof WorldTaskSchema>;
