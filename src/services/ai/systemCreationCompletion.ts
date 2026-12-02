import { z } from 'zod';
import { SystemDraftConfigSchema, type SystemConfig } from '../../domain/systemFlow/schema';
import { readModelJson } from '../validation/embeddedJson';
import { AiError } from './errors';

const integer = z.number().int();
const source = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('task') }),
  z.object({ kind: z.literal('checkin') }),
  z.object({ kind: z.literal('stat'), statId: z.string(), unitsPerPoint: integer.positive() }),
]);

// Only editable creation fields are accepted. Runtime IDs, stat bounds, template identity,
// rewards already issued and shop inventory all belong to the program.
const fields = z.object({
  name: z.string(), personality: z.string(), restrictions: z.string(),
  taskRules: z.object({
    preference: z.string(), maxActive: integer, intervalHours: z.number(),
    penaltyEnabled: z.boolean(), penaltyPoints: integer,
  }).partial(),
  rewardCaps: z.object({ money: integer, items: integer, assets: integer }).partial(),
  stats: z.array(z.object({ id: z.string(), value: integer })),
  pointSources: z.array(source),
}).partial();

export function applySystemCompletion(text: string, config: SystemConfig): SystemConfig {
  const read = readModelJson(text, fields);
  if (read.kind !== 'valid' || !Object.keys(read.data).length) throw new AiError('invalid_output');
  const patch = read.data;
  const stats = config.stats.map(stat => {
    const update = patch.stats?.find(item => item.id === stat.id);
    return update ? { ...stat, value: update.value } : stat;
  });
  const next = SystemDraftConfigSchema.safeParse({
    ...config, ...patch, stats,
    taskRules: { ...config.taskRules, ...patch.taskRules },
    rewardCaps: { ...config.rewardCaps, ...patch.rewardCaps },
  });
  if (!next.success) throw new AiError('invalid_output');
  return next.data;
}
