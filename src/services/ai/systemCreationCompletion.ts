import type { JsonRepairOptions } from '../validation/jsonSyntax';
import { z } from 'zod';
import { hasSystemCapability } from '../../domain/systemFlow/capabilities';
import { SystemDraftConfigSchema, type SystemConfig } from '../../domain/systemFlow/schema';
import { customStatIds, newCustomStat } from '../../domain/systemFlow/configEditing';
import { createSystemConfig } from '../../domain/systemFlow/templates';
import { readModelJson } from '../validation/embeddedJson';
import { AiError } from './errors';

const integer = z.int();
const source = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('task') }),
  z.object({ kind: z.literal('checkin') }),
  z.object({ kind: z.literal('stat'), statId: z.string(), unitsPerPoint: integer.positive() }),
  z.object({ kind: z.literal('affinity'), threshold: z.number().min(-100).max(100), points: integer.nonnegative() }),
  z.object({ kind: z.literal('periodic'), intervalHours: z.number().positive(), points: integer.nonnegative() }),
]);
const statPatch = z.object({
  id: z.string(), name: z.string().optional(), min: integer.optional(), max: integer.optional(),
  value: integer.optional(),
});
const dollPatch = z.object({ name: z.string(), appearance: z.string(), personality: z.string() }).partial();

// A completion fills the creation form. It has no access to stored NPC identities, goods, receipts or balances.
const fields = z.object({
  name: z.string(), personality: z.string(), restrictions: z.string(),
  taskRules: z.object({
    preference: z.string(), maxActive: integer, intervalHours: z.number(),
    penaltyEnabled: z.boolean(), penaltyPoints: integer,
  }).partial(),
  rewardCaps: z.object({ money: integer, items: integer, assets: integer }).partial(),
  stats: z.array(statPatch), pointSources: z.array(source),
  specialFeatures: z.object({ doll: dollPatch.optional() }),
}).partial();

function editCustomStat(stat: SystemConfig['stats'][number], patch: z.infer<typeof statPatch>) {
  const next = { ...stat, ...patch };
  if (patch.value === undefined) next.value = Math.max(next.min, Math.min(next.max, stat.value));
  return next;
}

function applyStatEdits(config: SystemConfig, patches: z.infer<typeof statPatch>[]) {
  const stats = config.stats.map(stat => {
    const patch = patches.find(row => row.id === stat.id);
    if (!patch) return stat;
    if (hasSystemCapability(config.templateId, 'customStats') && stat.id !== 'points') return editCustomStat(stat, patch);
    return { ...stat, value: patch.value ?? stat.value };
  });
  if (hasSystemCapability(config.templateId, 'customStats')) {
    for (const id of customStatIds) {
      const patch = patches.find(row => row.id === id);
      if (patch && !stats.some(stat => stat.id === id)) stats.push(editCustomStat(newCustomStat(id), patch));
    }
  }
  return stats;
}

export function applySystemCompletion(text: string, config: SystemConfig, repair?: JsonRepairOptions): SystemConfig {
  const read = readModelJson(text, fields, repair);
  if (read.kind !== 'valid' || !Object.keys(read.data).length) throw new AiError('invalid_output');
  const { stats, pointSources, specialFeatures, taskRules, rewardCaps, ...words } = read.data;
  const templateSources = createSystemConfig(config.templateId).pointSources;
  const sources = pointSources?.map(row => {
    if (row.kind !== 'stat') return row;
    const preset = templateSources.find(source => source.kind === 'stat' && source.statId === row.statId);
    return preset?.kind === 'stat' && preset.consume ? { ...row, consume: true } : row;
  });
  const doll = config.specialFeatures.doll;
  const next = SystemDraftConfigSchema.safeParse({
    ...config, ...words, stats: stats ? applyStatEdits(config, stats) : config.stats,
    pointSources: sources ?? config.pointSources,
    specialFeatures: hasSystemCapability(config.templateId, 'privateCompanion') && doll && specialFeatures?.doll
      ? { ...config.specialFeatures, doll: { ...doll, ...specialFeatures.doll } } : config.specialFeatures,
    taskRules: { ...config.taskRules, ...taskRules },
    rewardCaps: { ...config.rewardCaps, ...rewardCaps },
  });
  if (!next.success) throw new AiError('invalid_output');
  return next.data;
}
