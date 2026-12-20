import { assertPartnerSources } from '../../domain/pureLove/validation';
import { stateForStorage } from '../../domain/updateInspection';
import { z } from 'zod';
import { emptyPhone } from '../../domain/phone';
import { DataError } from '../../domain/common';
import { worldCalendarClock } from '../../domain/localTime';
import { fillBirthday, personAge, type BirthDate } from '../../domain/birthdays';
import { currentSaveVersion, GameStateSchema } from '../../domain/state';
import { StoredWorldTaskSchema } from '../../domain/events/schema';
import { NpcMemorySchema } from '../../domain/memories/schema';
import { cancelUnassignedTask } from '../../domain/npc/lifecycle';
import type { GameState } from '../../domain/state';
import { LegacyEconomySchema } from '../../domain/economy/schema';
import { cnyItem, cnyOrganization, LEGACY_CURRENCY, mapRows, migrateLegacyEconomy } from '../../domain/economy/legacy';
import { ImportantItemSchema } from '../../domain/items/schema';
import { OrganizationSchema } from '../../domain/organizations/schema';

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
  return state;
}

export type LegacyBirthdayAnchor = Pick<GameState, 'saveId' | 'createdAt' | 'legacyBirthdayBaseline'>;
type LegacyBirthdayEntry = { birthDate: BirthDate; recordedAge?: number };

export function legacyBirthdayAnchor(state: GameState): LegacyBirthdayAnchor | undefined {
  const { saveId, createdAt, legacyBirthdayBaseline } = state;
  return legacyBirthdayBaseline ? { saveId, createdAt, legacyBirthdayBaseline } : undefined;
}

function migrateBirthdays(state: GameState, anchor?: LegacyBirthdayAnchor) {
  const baseline = anchor?.saveId === state.saveId && anchor.createdAt === state.createdAt
    ? structuredClone(anchor.legacyBirthdayBaseline) : undefined;
  const clock = state.openingTimePending ? undefined : worldCalendarClock(state.worldClock, state.timeZone);
  const fit = (person: { age?: number; birthDate?: BirthDate }, seed: string, saved?: LegacyBirthdayEntry): LegacyBirthdayEntry => {
    const recordedAge = person.age;
    const hadBirthDate = person.birthDate !== undefined;
    let usableYear = false;
    if (!hadBirthDate && saved) {
      const age = personAge(saved, clock);
      // Keep a recorded unknown age and existing adulthood when the estimate
      // conflicts with the old profile. Differing old ages could be player edits.
      const matches = recordedAge === saved.recordedAge || recordedAge === age;
      usableYear = matches && age !== undefined && age >= 0 && recordedAge !== undefined
        && (recordedAge < 18) === (age < 18);
      const { month, day } = saved.birthDate;
      person.birthDate = usableYear ? { ...saved.birthDate } : { month, day };
    }
    fillBirthday(person, seed, clock);
    if (saved && (usableYear || (!hadBirthDate && recordedAge === undefined))) return saved;
    return { birthDate: { ...person.birthDate! }, ...(recordedAge === undefined ? {} : { recordedAge }) };
  };
  const savedHero = baseline?.protagonist.id === state.protagonist.id ? baseline.protagonist : undefined;
  const protagonist = fit(state.protagonist, `${state.saveId}:protagonist`, savedHero);
  const birthdays = new Map<string, LegacyBirthdayEntry>(baseline?.npc.map(person => [person.identityKey, person]));
  for (const npc of Object.values(state.npc)) {
    birthdays.set(npc.identityKey, fit(npc, `${state.saveId}:${npc.identityKey}`, birthdays.get(npc.identityKey)));
  }
  state.legacyBirthdayBaseline = {
    protagonist: { ...protagonist, id: state.protagonist.id },
    npc: [...birthdays].map(([identityKey, saved]) => ({ ...saved, identityKey })),
  };
}

const legacyMoneyFields = z.looseObject({
  economy: LegacyEconomySchema,
  items: z.record(z.string(), ImportantItemSchema),
  organizations: z.record(z.string(), OrganizationSchema),
  system: z.looseObject({ currencyId: z.never().optional() }).optional(),
});

function upgradeMoney(raw: unknown) {
  const parsed = legacyMoneyFields.safeParse(raw);
  if (!parsed.success) throw new DataError('CORRUPT_SAVE', '旧存档的金额或实体结构无法读取，原始数据已保留');
  const state = parsed.data;
  return {
    ...state, schemaVersion: currentSaveVersion, economy: migrateLegacyEconomy(state.economy),
    items: mapRows(state.items, cnyItem), organizations: mapRows(state.organizations, cnyOrganization),
    ...(state.system ? { system: { ...state.system, currencyId: LEGACY_CURRENCY } } : {}),
  };
}

export function migrateSave(raw: unknown, anchor?: LegacyBirthdayAnchor): GameState {
  const version = z.object({ schemaVersion: z.number().int() }).safeParse(raw);
  if (!version.success) throw new DataError('CORRUPT_SAVE', '存档缺少合法版本，原始数据已保留');
  const schema = version.data.schemaVersion;
  if (schema > currentSaveVersion) throw new DataError('FUTURE_VERSION', '存档来自更高版本，当前程序不能覆盖');
  if (schema < 10) throw new DataError('UNSUPPORTED_VERSION', `当前版本仅支持 V10 至 V${currentSaveVersion} 存档，原始数据已保留`);
  // V10–V15 predate relationship modes. Never let extra fields silently opt a legacy save into pure love.
  if (schema < 16 && raw && typeof raw === 'object' && ('pureLove' in raw || 'relationshipMode' in raw && raw.relationshipMode !== 'harem'))
    throw new DataError('CORRUPT_SAVE', '旧版存档不能带有纯爱档案，原始数据已保留');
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
  if (schema < 17) candidate = upgradeMoney(candidate);
  const parsed = GameStateSchema.safeParse(candidate);
  if (!parsed.success) throw new DataError('CORRUPT_SAVE', '存档结构或来源引用损坏，原始数据已保留');
  const state = parsed.data;
  assertPartnerSources(state);
  if (stateForStorage(state) !== state) throw new DataError('CORRUPT_SAVE', '正式存档含不属于此版本的诊断字段，原始数据已保留');
  // V14 already migrated birthdays. Preserve the age handling introduced for V15.
  if (schema < 14) migrateBirthdays(state, anchor);
  else if (schema >= 15 && !state.openingTimePending) {
    for (const npc of Object.values(state.npc)) {
      if (npc.age !== undefined) continue;
      const age = personAge(npc, state.worldClock, state);
      if (age !== undefined && age >= 0) npc.age = age;
    }
  }
  return state;
}
