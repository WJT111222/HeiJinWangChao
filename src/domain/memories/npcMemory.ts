import type { JsonRepairOptions } from '../../services/validation/jsonSyntax';
import { privateNpcMemory } from '../systemFlow/publicity';
import { readModelJson } from '../../services/validation/embeddedJson';
import { z } from 'zod';
import { DataError, GameTimeSchema, IdSchema, requireData, TextSchema } from '../common';
import { MemoryValidationError, memorySchemaFailure } from './diagnostics';
import { GameStateSchema } from '../state';
import type { GameState } from '../state';
import { fingerprint } from '../commands';
import { KnowledgeNatureSchema, NpcMemorySchema, NpcSummarySchema, npcKnowledgeKind } from './schema';
import { compressionPolicy, sourceUnion } from './compression';
import { defaultSummaryConfig, SummaryConfigSchema, maximumSummaryBatch } from './configuration';
import type { SummaryConfig } from './configuration';
import { estimateTokens } from '../../prompts/statistics';

export const npcMemoryPolicy = { threshold: 20, batchSize: 15, contextRawLimit: 20, contextSummaryLimit: 10, contextCharacters: 16000 } as const;
export const NpcMemoryBatchSchema = z.strictObject({
  saveId: IdSchema, saveCreatedAt: GameTimeSchema, npcId: IdSchema, identityKey: TextSchema,
  expectedCount: z.number().int().min(1).max(maximumSummaryBatch).optional(),
  entries: z.array(NpcMemorySchema.refine((entry) => entry.visibility !== 'internal', '内部世界资料不是NPC已知记忆')).min(1).max(maximumSummaryBatch),
}).refine(batch => batch.expectedCount === undefined || batch.entries.length === batch.expectedCount, '来源数量与冻结批次不一致');
export type NpcMemoryBatch = z.infer<typeof NpcMemoryBatchSchema>;
export const rawNpcMemories = (npc: GameState['npc'][string]) => [...npc.memories];
const summaryVisibility = (visibility: z.infer<typeof NpcMemorySchema>['visibility']) => visibility === 'internal' ? 'internal' as const : 'npc_private' as const;

export function validNpcSummary(state: GameState, npcId: string, summary: z.infer<typeof NpcSummarySchema>) {
  const npc = state.npc[npcId], provenance = summary.npcProvenance;
  if (!npc || !provenance || summary.visibility === 'internal' || provenance.sourceVisibility === 'internal' || provenance.npcId !== npc.id || provenance.identityKey !== npc.identityKey ||
    summary.visibility !== summaryVisibility(provenance.sourceVisibility) || Date.parse(summary.createdAtGameTime) > Date.parse(state.worldClock)) return false;
  const raw = rawNpcMemories(npc);
  return provenance.sourceMemoryIds.every((id) => {
    const entries = raw.filter((entry) => entry.id === id);
    return entries.length === 1 && entries[0].visibility === provenance.sourceVisibility && npcKnowledgeKind(entries[0]) === provenance.knowledgeKind;
  });
}
export function npcMemoryIdCounts(state: GameState) {
  const ids = new Map<string, number>();
  for (const npc of Object.values(state.npc)) for (const memory of rawNpcMemories(npc)) ids.set(memory.id, (ids.get(memory.id) ?? 0) + 1);
  return ids;
}
export function npcSummaryCandidates(state: GameState, npcId: string, sharedIds?: ReadonlyMap<string, number>) {
  const npc = state.npc[npcId];
  if (!npc) return [];
  const summaries = state.memories.npcSummaries[npcId] ?? [];
  // 无来源的旧总结不能可靠判定覆盖范围，保守保留且暂停对该人物的付费重复归纳。
  if (summaries.some((entry) => !validNpcSummary(state, npcId, entry))) return [];
  const covered = new Set(summaries.flatMap((entry) => entry.npcProvenance?.sourceMemoryIds ?? []));
  const ids = sharedIds ?? npcMemoryIdCounts(state);
  return rawNpcMemories(npc).filter((entry) => entry.visibility !== 'internal' && !covered.has(entry.id) && ids.get(entry.id) === 1 &&
    entry.affectedEntityRefs.some((ref) => ref.kind === 'npc' && ref.id === npcId) &&
    Date.parse(entry.createdAtGameTime) <= Date.parse(state.worldClock))
    .sort((a, b) => Date.parse(a.createdAtGameTime) - Date.parse(b.createdAtGameTime));
}
export const npcMaintenanceAvailable = (state: GameState) => Object.keys(state.npc).some(id => {
  try { return Boolean(planNpcSummary(state, id)); } catch (error) { if (error instanceof DataError && error.code === 'MEMORY_BUDGET') return false; throw error; }
});
export function npcSummaryInput(batch: NpcMemoryBatch) {
  const groups = new Map<string, { groupId: string; knowledgeKind: z.infer<typeof KnowledgeNatureSchema>; visibility: z.infer<typeof NpcMemorySchema>['visibility']; entries: NpcMemoryBatch['entries'] }>();
  for (const entry of batch.entries) {
    const knowledgeKind = npcKnowledgeKind(entry), groupId = `${knowledgeKind}:${entry.visibility}`;
    const group = groups.get(groupId) ?? { groupId, knowledgeKind, visibility: entry.visibility, entries: [] };
    group.entries.push(entry); groups.set(groupId, group);
  }
  return { task: 'memory.npc_summarize', npcId: batch.npcId, groups: [...groups.values()] };
}
export function planNpcSummary(state: GameState, npcId?: string, options?: { config?: SummaryConfig; immediate?: boolean; sourceIds?: readonly string[] }): NpcMemoryBatch | undefined {
  if (npcId) { IdSchema.parse(npcId); requireData(Object.hasOwn(state.npc, npcId), 'NPC_MEMORY_CONFLICT', '人物来源已变化，未发起维护'); }
  const sharedIds = npcMemoryIdCounts(state);
  for (const npc of Object.values(state.npc).filter((person) => !npcId || person.id === npcId).sort((a, b) => a.id.localeCompare(b.id))) {
    const candidates = npcSummaryCandidates(state, npc.id, sharedIds);
    const config = SummaryConfigSchema.parse(options?.config ?? defaultSummaryConfig('npc'));
    const selected = options?.sourceIds;
    if (!selected && (candidates.length < config.batchSize || (!options?.immediate && candidates.length < config.threshold))) continue;
    const entries = selected ? candidates.filter(entry => selected.includes(entry.id)) : candidates.slice(0, config.batchSize);
    if (!entries.length) continue;
    const batch: NpcMemoryBatch = { saveId: state.saveId, saveCreatedAt: state.createdAt, npcId: npc.id, identityKey: npc.identityKey,
      expectedCount: entries.length, entries };
    const text = JSON.stringify(npcSummaryInput(batch)).replace(/[<>&]/g, ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
    requireData(text.length <= compressionPolicy.inputCharacters && estimateTokens(text).estimatedTokens <= compressionPolicy.inputEstimatedTokens,
      'MEMORY_BUDGET', '完整NPC批次超出预算，原始记录保留，未缩小批次');
    return NpcMemoryBatchSchema.parse(batch);
  }
}
export const NpcSummaryOutputSchema = z.strictObject({
  summaries: z.array(z.strictObject({ groupId: z.string(), text: TextSchema.max(64000) })).min(1).max(10),
  unresolved: z.array(z.string()), contradictions: z.array(z.string()),
});
const labels = { observed: '[亲历]', reported: '[转述]', suspected: '[推测]', unknown: '[来源未分类]' };
export function parseNpcSummary(text: string, batch: NpcMemoryBatch, id: string, repair?: JsonRepairOptions) {
  const parsed = readModelJson(text, NpcSummaryOutputSchema, repair);
  if (parsed.kind === 'json') throw new MemoryValidationError('整理结果不是完整JSON，原始记忆已保留', { reason: 'invalid_json' });
  const groups = npcSummaryInput(batch).groups;
  const schemaMessage = '整理输出存在非法字段、未解决事项或矛盾，原始记忆已保留';
  if (parsed.kind === 'schema') throw new MemoryValidationError(schemaMessage,
    memorySchemaFailure(parsed.error.issues[0], parsed.raw, groups.length));
  const { summaries, unresolved, contradictions } = parsed.data;
  const counts = { expectedGroups: groups.length, actualGroups: summaries.length };
  if (unresolved.length) throw new MemoryValidationError(schemaMessage, { reason: 'unresolved', fieldPath: 'unresolved', ...counts });
  if (contradictions.length) throw new MemoryValidationError(schemaMessage, { reason: 'contradictions', fieldPath: 'contradictions', ...counts });
  const groupError = (reason: 'duplicate_groups' | 'group_id_mismatch' | 'missing_groups' | 'output_capacity') =>
    new MemoryValidationError('认知分组不完整或超预算', { reason, fieldPath: 'summaries', ...counts });
  if (new Set(summaries.map(entry => entry.groupId)).size !== summaries.length) throw groupError('duplicate_groups');
  if (summaries.some(entry => !groups.some(group => group.groupId === entry.groupId))) throw groupError('group_id_mismatch');
  if (summaries.length !== groups.length) throw groupError('missing_groups');
  if (summaries.reduce((sum, entry) => sum + entry.text.length, 0) > 64000) throw groupError('output_capacity');
  return groups.map((group, index) => NpcSummarySchema.parse({
    id: `${id}-${index}`, text: labels[group.knowledgeKind] + parsed.data.summaries.find((entry) => entry.groupId === group.groupId)!.text,
    sourceTurnIds: sourceUnion(group.entries),
    affectedEntityRefs: [...new Map(group.entries.flatMap((entry) => entry.affectedEntityRefs).map((ref) => [`${ref.kind}:${ref.id}`, ref])).values()],
    createdAtGameTime: group.entries.reduce((last, entry) => Date.parse(entry.createdAtGameTime) > Date.parse(last) ? entry.createdAtGameTime : last, group.entries[0].createdAtGameTime),
    visibility: summaryVisibility(group.visibility),
    npcProvenance: { npcId: batch.npcId, identityKey: batch.identityKey, sourceMemoryIds: group.entries.map((entry) => entry.id), knowledgeKind: group.knowledgeKind, sourceVisibility: group.visibility },
  }));
}
export function applyNpcSummary(state: GameState, input: NpcMemoryBatch, summaries: z.infer<typeof NpcSummarySchema>[]): GameState {
  const batch = NpcMemoryBatchSchema.parse(input), npc = state.npc[batch.npcId];
  requireData(state.saveId === batch.saveId && state.createdAt === batch.saveCreatedAt && npc?.identityKey === batch.identityKey, 'NPC_MEMORY_CONFLICT', '人物或存档身份已变化');
  const eligible = npcSummaryCandidates(state, batch.npcId);
  requireData(new Set(batch.entries.map((entry) => entry.id)).size === batch.entries.length && batch.entries.every((entry) =>
    eligible.some((current) => current.id === entry.id && fingerprint(current) === fingerprint(entry))), 'NPC_MEMORY_CONFLICT', '来源已变化或已被整理');
  const groups = npcSummaryInput(batch).groups;
  if (summaries.length !== groups.length || new Set(summaries.map(summary => summary.id)).size !== summaries.length)
    throw new MemoryValidationError('整理结果缺失或重复', { reason: 'source_permission', expectedGroups: groups.length, actualGroups: summaries.length });
  const allIds = [...Object.values(state.npc).flatMap(rawNpcMemories), ...state.memories.short, ...state.memories.medium, ...state.memories.long, ...Object.values(state.memories.npcSummaries).flat()].map((entry) => entry.id);
  const texts = summaries.map((summary, index) => {
    requireData(!allIds.includes(summary.id), 'NPC_MEMORY_CONFLICT', '整理结果已存在');
    const group = groups[index], label = labels[group.knowledgeKind];
    if (!summary.text.startsWith(label)) throw new MemoryValidationError('认知性质丢失', { reason: 'source_permission' });
    if (privateNpcMemory(state, npc.id, summary))
      throw new MemoryValidationError('摘要的来源记忆关联仅主角可见的人物，已保留原始记忆', { reason: 'source_permission' });
    return { groupId: group.groupId, text: summary.text.slice(label.length) };
  });
  const expected = parseNpcSummary(JSON.stringify({ summaries: texts, unresolved: [], contradictions: [] }), batch, 'validate');
  if (!expected.every((entry, index) => fingerprint({ ...entry, id: summaries[index].id }) === fingerprint(NpcSummarySchema.parse(summaries[index]))))
    throw new MemoryValidationError('来源或权限元数据不符', { reason: 'source_permission' });
  return GameStateSchema.parse({ ...state, memories: { ...state.memories, npcSummaries: { ...state.memories.npcSummaries, [npc.id]: [...(state.memories.npcSummaries[npc.id] ?? []), ...summaries] } } });
}

// 只作内部认知资料，不把私人总结作为世界客观事实。
export function npcKnowledgeContext(state: GameState, npcId: string) {
  const npc = state.npc[npcId];
  if (!npc) return { ownerNpcId: npcId, raw: [], summaries: [] };
  const summaries = (state.memories.npcSummaries[npcId] ?? []).filter((entry) => validNpcSummary(state, npcId, entry));
  const covered = new Set(summaries.flatMap((entry) => entry.npcProvenance?.sourceMemoryIds ?? []));
  let budget = npcMemoryPolicy.contextCharacters;
  const fits = <T,>(value: T) => { const size = JSON.stringify(value).length; if (size > budget) return false; budget -= size; return true; };
  const selectedSummaries = [...summaries].reverse().slice(0, npcMemoryPolicy.contextSummaryLimit).filter(fits);
  const raw = rawNpcMemories(npc).filter((entry) => entry.visibility !== 'internal' && !covered.has(entry.id) && Date.parse(entry.createdAtGameTime) <= Date.parse(state.worldClock)).reverse().sort((a, b) => Date.parse(b.createdAtGameTime) - Date.parse(a.createdAtGameTime))
    .slice(0, npcMemoryPolicy.contextRawLimit).map((entry) => ({ ...entry, knowledgeKind: npcKnowledgeKind(entry) })).filter(fits);
  return { ownerNpcId: npcId, summaries: selectedSummaries, raw };
}
