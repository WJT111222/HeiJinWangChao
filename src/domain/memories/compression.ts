import type { JsonRepairOptions } from '../../services/validation/jsonSyntax';
import { readModelJson } from '../../services/validation/embeddedJson';
import { z } from 'zod';
import { IdSchema, requireData } from '../common';
import { MemoryValidationError, memorySchemaFailure } from './diagnostics';
import { GameStateSchema } from '../state';
import type { GameState } from '../state';
import { MemoryEntrySchema } from './schema';
import { fingerprint } from '../commands';
import { defaultSummaryConfig, SummaryConfigSchema, maximumSummaryBatch } from './configuration';
import type { SummaryConfig } from './configuration';
import { estimateTokens } from '../../prompts/statistics';

export const compressionPolicy = {
  shortThreshold: 30, mediumThreshold: 50, batchSize: 10,
  inputCharacters: 16000, inputEstimatedTokens: 12000,
  requestCharacters: 20000, requestEstimatedTokens: 16000,
} as const;
export const CompressionBatchSchema = z.strictObject({
  saveId: IdSchema, saveCreatedAt: z.string(),
  layer: z.enum(['short', 'medium']),
  entries: z.array(MemoryEntrySchema).min(1).max(maximumSummaryBatch),
  expectedCount: z.number().int().min(1).max(maximumSummaryBatch).optional(),
  journalProofs: z.array(z.strictObject({ turnId: IdSchema, fingerprint: z.string() })),
}).refine(batch => batch.expectedCount === undefined || batch.entries.length === batch.expectedCount, '来源数量与冻结批次不一致');
export type CompressionBatch = z.infer<typeof CompressionBatchSchema>;
export const targetLayer = (layer: CompressionBatch['layer']) => layer === 'short' ? 'medium' as const : 'long' as const;
export const memoryTask = (layer: CompressionBatch['layer']) => layer === 'short' ? 'memory.short_to_medium' as const : 'memory.medium_to_long' as const;
export const sourceUnion = (entries: readonly z.infer<typeof MemoryEntrySchema>[]) => [...new Set(entries.flatMap((entry) => entry.sourceTurnIds))];

export function compressionCandidates(state: GameState, layer: CompressionBatch['layer']) {
  const journal = new Map(state.journal.map((entry, index) => [entry.turnId, index]));
  const upper = layer === 'short' ? [...state.memories.medium, ...state.memories.long] : state.memories.long;
  const covered = new Set(upper.filter((entry) => entry.visibility === 'player_known').flatMap((entry) => entry.sourceTurnIds));
  return state.memories[layer].filter((entry) => entry.visibility === 'player_known' && entry.sourceTurnIds.length &&
    entry.sourceTurnIds.every((id) => journal.has(id) && !covered.has(id)) &&
    Date.parse(entry.createdAtGameTime) <= Date.parse(state.worldClock))
    .sort((a, b) => Math.min(...a.sourceTurnIds.map((id) => journal.get(id)!)) - Math.min(...b.sourceTurnIds.map((id) => journal.get(id)!)) || a.id.localeCompare(b.id));
}

export function compressionInput(batch: CompressionBatch) {
  return { task: memoryTask(batch.layer), entries: batch.entries };
}
export function planCompression(state: GameState, options?: { layer?: 'short' | 'medium'; config?: SummaryConfig; immediate?: boolean; sourceIds?: readonly string[] }): CompressionBatch | undefined {
  for (const layer of options?.layer ? [options.layer] : ['short', 'medium'] as const) {
    const config = SummaryConfigSchema.parse(options?.config ?? defaultSummaryConfig(layer));
    const candidates = compressionCandidates(state, layer);
    const selected = options?.sourceIds;
    if (!selected && (candidates.length < config.batchSize || (!options?.immediate && candidates.length <= config.threshold))) continue;
    const entries = selected ? candidates.filter(entry => selected.includes(entry.id)) : candidates.slice(0, config.batchSize);
    if (!entries.length) continue;
    const text = JSON.stringify(compressionInput({ layer, entries } as CompressionBatch)).replace(/[<>&]/g, ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
    requireData(text.length <= compressionPolicy.inputCharacters && estimateTokens(text).estimatedTokens <= compressionPolicy.inputEstimatedTokens,
      'MEMORY_BUDGET', '完整批次超出输入预算，未缩小批次或调用模型');
    requireData(new Set(entries.map(entry => entry.id)).size === entries.length, 'MEMORY_SOURCE', '记忆 ID 重复，不能安全整理');
    return CompressionBatchSchema.parse({ saveId: state.saveId, saveCreatedAt: state.createdAt, layer, entries,
      expectedCount: entries.length,
      journalProofs: sourceUnion(entries).map(id => ({ turnId: id, fingerprint: fingerprint(state.journal.find(entry => entry.turnId === id)) })) });
  }
}
export const PublicSummaryOutputSchema = z.strictObject({ summary: z.string().trim().min(1), importantEvents: z.array(z.string().trim().min(1)).min(1) });
// AI 只归纳文本；来源、引用、可见性和时间均由程序重建，不能由模型伪造。
export const CompressionOutputSchema = PublicSummaryOutputSchema;
function entryFromText(text: string, batch: CompressionBatch, id: string) {
  if (!text.trim() || text.length > 64000) throw new MemoryValidationError('总结为空或超出技术输出预算', {
    reason: text.length > 64000 ? 'output_capacity' : 'empty_summary', fieldPath: 'summary',
  });
  return MemoryEntrySchema.parse({
    id, text,
    sourceTurnIds: sourceUnion(batch.entries),
    affectedEntityRefs: [...new Map(batch.entries.flatMap((entry) => entry.affectedEntityRefs).map((ref) => [`${ref.kind}:${ref.id}`, ref])).values()],
    visibility: 'player_known',
    createdAtGameTime: batch.entries.reduce((last, entry) => Date.parse(entry.createdAtGameTime) > Date.parse(last) ? entry.createdAtGameTime : last, batch.entries[0].createdAtGameTime),
  });
}

export function parseCompression(text: string, batch: CompressionBatch, id: string, repair?: JsonRepairOptions) {
  const parsed = readModelJson(text, CompressionOutputSchema, repair);
  if (parsed.kind === 'json') throw new MemoryValidationError('总结不是完整JSON，原始记忆已保留', { reason: 'invalid_json' });
  if (parsed.kind === 'schema') throw new MemoryValidationError('总结缺少非空阶段概括或重要事件清单，原记录保留',
    memorySchemaFailure(parsed.error.issues[0], parsed.raw));
  return entryFromText(`阶段概括\n${parsed.data.summary}\n\n重要事件\n${parsed.data.importantEvents.map(event => `- ${event}`).join('\n')}`, batch, id);
}

export function applyCompression(state: GameState, input: CompressionBatch, result: z.infer<typeof MemoryEntrySchema>): GameState {
  const batch = CompressionBatchSchema.parse(input);
  requireData(state.saveId === batch.saveId && state.createdAt === batch.saveCreatedAt, 'MEMORY_CONFLICT', '存档身份已变化');
  const current = state.memories[batch.layer];
  requireData(new Set(batch.entries.map((entry) => entry.id)).size === batch.entries.length,
    'MEMORY_SOURCE', '记忆ID重复');
  requireData(batch.entries.every((entry) => current.filter((item) => item.id === entry.id).length === 1 &&
    fingerprint(current.find((item) => item.id === entry.id)) === fingerprint(entry)), 'MEMORY_CONFLICT', '来源批次已改变');
  const sources = sourceUnion(batch.entries);
  requireData(batch.journalProofs.length === sources.length &&
    new Set(batch.journalProofs.map((proof) => proof.turnId)).size === sources.length &&
    batch.journalProofs.every((proof) => sources.includes(proof.turnId)) &&
    batch.journalProofs.every((proof) => fingerprint(state.journal.find((entry) => entry.turnId === proof.turnId)) === proof.fingerprint),
  'MEMORY_CONFLICT', '原始回合已改变');
  const eligible = compressionCandidates(state, batch.layer);
  requireData(batch.entries.every((entry) => eligible.some((item) => item.id === entry.id)), 'MEMORY_CONFLICT', '来源已被整理或权限已变化');
  const expected = entryFromText(result.text, batch, result.id);
  if (fingerprint(expected) !== fingerprint(MemoryEntrySchema.parse(result)))
    throw new MemoryValidationError('来源、时间或可见性不符', { reason: 'source_permission' });
  requireData(![...state.memories.short, ...state.memories.medium, ...state.memories.long].some((entry) => entry.id === result.id), 'MEMORY_CONFLICT', '结果已存在');
  const ids = new Set(batch.entries.map((entry) => entry.id));
  const target = targetLayer(batch.layer);
  return GameStateSchema.parse({ ...state, memories: { ...state.memories,
    [batch.layer]: current.filter((entry) => !ids.has(entry.id)),
    [target]: [...state.memories[target], expected],
  } });
}
