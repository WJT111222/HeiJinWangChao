import { z } from 'zod';
import { emptyPhone } from '../../domain/phone';
import { DataError } from '../../domain/common';
import { GameStateSchema } from '../../domain/state';
import type { GameState } from '../../domain/state';

// Validate legacy input before adding the V11 phone fields. V12 marks journal preset provenance.
// An older V11 reader sees V12 as FUTURE_VERSION and leaves its raw record untouched on rollback.
const legacy = z.looseObject({
  phone: z.never().optional(),
  npc: z.record(z.string(), z.looseObject({ appearedInStory: z.never().optional() })),
});

const currentPhoneVersion = z.object({phone:z.object({version:z.literal(1)})});
const stepTwo = z.looseObject({
  phone: z.strictObject({ threads: z.record(z.string(), z.never()), scheduled: z.array(z.never()), topics: z.array(z.never()) }),
  npc: z.record(z.string(), z.looseObject({ appearedInStory: z.literal(true).optional() })),
});

export function migrateSave(raw: unknown): GameState {
  const version = z.object({ schemaVersion: z.number().int() }).safeParse(raw);
  if (!version.success) throw new DataError('CORRUPT_SAVE', '存档缺少合法版本，原始数据已保留');
  const schema = version.data.schemaVersion;
  if (schema > 12) throw new DataError('FUTURE_VERSION', '存档来自更高版本，当前程序不能覆盖');
  if (schema < 10) throw new DataError('UNSUPPORTED_VERSION', '当前版本仅支持 V10 至 V12 存档，原始数据已保留');
  let candidate = raw;
  if (schema < 12 && (schema === 10 || !currentPhoneVersion.safeParse(raw).success)) {
    const old = (schema === 10 ? legacy : stepTwo).safeParse(raw);
    if (!old.success) throw new DataError('CORRUPT_SAVE', '旧存档结构损坏，原始数据已保留');
    candidate = {
      ...old.data,
      schemaVersion: 12,
      phone: emptyPhone(),
      npc: Object.fromEntries(
        Object.entries(old.data.npc).map(([id, npc]) => [id, { ...npc, appearedInStory: true }]),
      ),
    };
  }
  if (schema === 11 && candidate === raw) candidate = { ...(raw as Record<string, unknown>), schemaVersion: 12 };
  const parsed = GameStateSchema.safeParse(candidate);
  if (!parsed.success) throw new DataError('CORRUPT_SAVE', '存档结构或来源引用损坏，原始数据已保留');
  return parsed.data;
}
