import { z } from 'zod';
import { emptyPhone } from '../../domain/phone';
import { DataError } from '../../domain/common';
import { fillBirthday } from '../../domain/birthdays';
import { currentSaveVersion, GameStateSchema } from '../../domain/state';
import { StoredWorldTaskSchema } from '../../domain/events/schema';
import { NpcMemorySchema } from '../../domain/memories/schema';
import { cancelUnassignedTask } from '../../domain/npc/lifecycle';
import type { GameState } from '../../domain/state';

// Validate legacy input before adding the V11 phone fields.
const legacy = z.looseObject({
  phone: z.never().optional(),
  npc: z.record(z.string(), z.looseObject({ appearedInStory: z.never().optional() })),
});

const currentPhoneVersion = z.object({phone:z.object({version:z.literal(1)})});
const stepTwo = z.looseObject({
  phone: z.strictObject({ threads: z.record(z.string(), z.never()), scheduled: z.array(z.never()), topics: z.array(z.never()) }),
  npc: z.record(z.string(), z.looseObject({ appearedInStory: z.literal(true).optional() })),
});

const legacyMemoryFields = z.looseObject({
  longTermMemories: z.array(NpcMemorySchema).optional(),
});
const previousSave = z.looseObject({
  npc: z.record(z.string(), legacyMemoryFields.extend({ memories: z.array(NpcMemorySchema) })),
  dormantNpcProfiles: z.record(z.string(), z.looseObject({ profile: legacyMemoryFields })).optional(),
  tasks: z.record(z.string(), StoredWorldTaskSchema),
});

function upgradeNpcArchives(raw: unknown) {
  const parsed = previousSave.safeParse(raw);
  if (!parsed.success) throw new DataError('CORRUPT_SAVE', '旧存档结构损坏，原始数据已保留');
  const state = parsed.data;
  for (const [id, npc] of Object.entries(state.npc)) {
    const dormant = state.dormantNpcProfiles?.[id]?.profile;
    for (const profile of [npc, dormant]) {
      if (!profile?.longTermMemories?.length) continue;
      // Preserve original IDs, visibility and source turns for existing summaries.
      npc.memories.push(...profile.longTermMemories);
      profile.longTermMemories = [];
    }
  }
  // The first NPC-removal implementation could write an ownerless active task.
  Object.values(state.tasks).forEach(cancelUnassignedTask);
  return { ...state, schemaVersion: currentSaveVersion };
}

export function migrateSave(raw: unknown): GameState {
  const version = z.object({ schemaVersion: z.number().int() }).safeParse(raw);
  if (!version.success) throw new DataError('CORRUPT_SAVE', '存档缺少合法版本，原始数据已保留');
  const schema = version.data.schemaVersion;
  if (schema > currentSaveVersion) throw new DataError('FUTURE_VERSION', '存档来自更高版本，当前程序不能覆盖');
  if (schema < 10) throw new DataError('UNSUPPORTED_VERSION', '当前版本仅支持 V10 至 V14 存档，原始数据已保留');
  let candidate = raw;
  if (schema < 12 && (schema === 10 || !currentPhoneVersion.safeParse(raw).success)) {
    const old = (schema === 10 ? legacy : stepTwo).safeParse(raw);
    if (!old.success) throw new DataError('CORRUPT_SAVE', '旧存档结构损坏，原始数据已保留');
    candidate = {
      ...old.data,
      phone: emptyPhone(),
      npc: Object.fromEntries(
        Object.entries(old.data.npc).map(([id, npc]) => [id, { ...npc, appearedInStory: true }]),
      ),
    };
  }
  if (schema < 13) candidate = upgradeNpcArchives(candidate);
  if (schema === 13) candidate = { ...(candidate as Record<string, unknown>), schemaVersion: currentSaveVersion };
  const parsed = GameStateSchema.safeParse(candidate);
  if (!parsed.success) throw new DataError('CORRUPT_SAVE', '存档结构或来源引用损坏，原始数据已保留');
  const state = parsed.data;
  if (schema < currentSaveVersion) {
    const clock = state.openingTimePending ? undefined : state.worldClock;
    fillBirthday(state.protagonist, `${state.saveId}:protagonist`, clock);
    for (const npc of Object.values(state.npc)) fillBirthday(npc, `${state.saveId}:${npc.identityKey}`, clock);
  }
  return state;
}
