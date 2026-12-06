import { z } from 'zod';
import { IdSchema, TextSchema, IdsSchema, GameTimeSchema, ActorRefSchema } from '../common';

export const MemoryEntrySchema = z.strictObject({
  id: IdSchema, text: TextSchema, sourceTurnIds: IdsSchema,
  affectedEntityRefs: z.array(ActorRefSchema),
  visibility: z.enum(['player_known', 'npc_private', 'internal']),
  createdAtGameTime: GameTimeSchema,
});
export const KnowledgeKindSchema = z.enum(['observed', 'reported', 'suspected']);
export const KnowledgeNatureSchema = z.enum(['observed', 'reported', 'suspected', 'unknown']);
// Same non-blank requirement, without trimming the historical original.
const npcText = z.string().refine(value => value.trim().length > 0, '内容不能为空');
export const NpcMemorySchema = MemoryEntrySchema.extend({
  text: npcText,
  knowledgeSource: npcText,
  knowledgeKind: KnowledgeKindSchema.optional(), // 旧档缺省保持未知，不补造亲历事实。
}).refine((memory) => !memory.knowledgeKind || (memory.knowledgeKind === 'observed'
  ? !/^\[(?:转述|推测)\]/.test(memory.text.trimStart()) : memory.text.trimStart().startsWith(memory.knowledgeKind === 'reported' ? '[转述]' : '[推测]')), '认知类型与原始记忆标记冲突');
export function npcKnowledgeKind(memory: z.infer<typeof NpcMemorySchema>): z.infer<typeof KnowledgeNatureSchema> {
  return memory.knowledgeKind ?? (memory.text.trimStart().startsWith('[转述]') ? 'reported' : memory.text.trimStart().startsWith('[推测]') ? 'suspected' : 'unknown');
}
export const NpcSummarySchema = MemoryEntrySchema.extend({
  text: npcText,
  npcProvenance: z.strictObject({
    npcId: IdSchema, identityKey: TextSchema,
    sourceMemoryIds: IdsSchema.refine((ids) => ids.length > 0 && ids.length <= 100),
    knowledgeKind: KnowledgeNatureSchema,
    sourceVisibility: MemoryEntrySchema.shape.visibility,
  }).optional(), // 既有总结可原样读取；没有可靠来源时不伪造覆盖凭据。
});
export const HistoricalMemorySchema = MemoryEntrySchema;
export const NpcKnowledgeSchema = z.strictObject({ text: TextSchema, source: TextSchema, learnedAt: GameTimeSchema });
const FormerNpcMemorySchema = z.strictObject({
  name: TextSchema,
  memories: z.array(NpcMemorySchema),
  summaries: z.array(NpcSummarySchema.omit({ npcProvenance: true })),
  knownInformation: z.array(NpcKnowledgeSchema),
  relationshipNotes: z.array(z.strictObject({ text: TextSchema, turnId: IdSchema, at: GameTimeSchema,
    visibility: z.enum(['player_known', 'internal']) })).optional(),
});
export const MemoryStateSchema = z.strictObject({
  immediateWindowSize: z.number().int().positive(),
  short: z.array(MemoryEntrySchema), medium: z.array(MemoryEntrySchema), long: z.array(HistoricalMemorySchema),
  npcSummaries: z.record(IdSchema, z.array(NpcSummarySchema)),
  formerNpcMemories: z.array(FormerNpcMemorySchema).optional(),
});
