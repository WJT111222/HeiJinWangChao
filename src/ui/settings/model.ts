import { STORY_STYLE_IDS } from './storyStyles';
import { STORY_DIFFICULTY_IDS } from './storyDifficulty';
import { z } from 'zod';
import { SummarySettingsSchema, defaultSummarySettings } from '../../domain/memories/configuration';
import { defaultDiaryReferenceTurns } from '../../domain/pureLove/diaryRequest';
export const settingsKey = 'heijin.settings.v1';
const displayDefaults = { appearance: 'night', weatherEffects: true, timeEffects: true, showPlayerAction: true } as const;

/**
 * 正文篇幅档位：最低字数是程序硬性检查（不足判失败重写），上限只写进提示词作为目标，写多了照常通过。
 * 旧设置缺少建议上限时保持自定义；显式保存的两个数可用于识别预设。
 */
export const NARRATIVE_LENGTH_TIERS = [
  { id: 'low', label: '低', min: 1000, max: 2000 },
  { id: 'mid', label: '中', min: 4000, max: 5000 },
  { id: 'high', label: '高', min: 8000, max: 10000 },
] as const;
export type NarrativeLengthTier = (typeof NARRATIVE_LENGTH_TIERS)[number]['id'] | 'custom';
export const NARRATIVE_CHARS_LIMIT = 100000;
export function narrativeLengthTier(prompts: { minNarrativeChars: number; maxNarrativeChars?: number }): NarrativeLengthTier {
  if (prompts.maxNarrativeChars === undefined) return 'custom';
  const { minNarrativeChars: min, maxNarrativeChars: max } = prompts;
  return NARRATIVE_LENGTH_TIERS.find((tier) => tier.min === min && tier.max === max)?.id ?? 'custom';
}
/** 实际使用的篇幅区间：建议上限缺失时按最低字数推出，且不低于最低字数。 */
export function narrativeRange(prompts: { minNarrativeChars: number; maxNarrativeChars?: number }): { min: number; max: number } {
  const min = prompts.minNarrativeChars;
  return { min, max: Math.max(min, prompts.maxNarrativeChars ?? defaultMaxNarrativeChars(min)) };
}
/** 旧设置只有最低字数：建议上限取最低字数的 1.25 倍（取整到百位），且不少于 2000。 */
export function defaultMaxNarrativeChars(min: number): number {
  return Math.min(NARRATIVE_CHARS_LIMIT, Math.max(2000, Math.ceil((min * 1.25) / 100) * 100));
}
export const SettingsSchema = z.strictObject({
  version: z.literal(1),
  prompts: z.strictObject({
    perspective: z.enum(['first', 'second', 'third']),
    playerInstructions: z.string().default(''),
    style: z.enum(STORY_STYLE_IDS),
    // 剧情难度（可选）：缺省按宽松处理，旧设置原样可读；读取一律经 storyDifficulty。
    difficulty: z.enum(STORY_DIFFICULTY_IDS).optional(),
    minNarrativeChars: z.number().int().positive().max(NARRATIVE_CHARS_LIMIT),
    // 建议上限（可选）：读取一律经 narrativeRange，旧设置缺字段时按最低字数推出，低于最低字数时按最低字数处理。
    maxNarrativeChars: z.number().int().positive().max(NARRATIVE_CHARS_LIMIT).optional(),
    noControl: z.boolean(),
    naturalProse: z.boolean(),
    actionOptions: z.boolean(),
    realWorld: z.boolean(),
  }),
  memory: z.strictObject({ immediateWindowSize: z.number().int().positive().max(10000),
    automaticMaintenance: z.boolean().optional(), summaries: SummarySettingsSchema.optional() }).transform(memory => {
      const summaries = memory.summaries ?? defaultSummarySettings();
      if (!memory.summaries && memory.automaticMaintenance === false) {
        for (const config of Object.values(summaries)) config.automatic = false;
      }
      return { ...memory, automaticMaintenance: memory.automaticMaintenance ?? true, summaries };
    }),
  runtime: z.strictObject({
    phoneChat: z.boolean().optional(),
    useEntityStage: z.boolean().optional(),
    streamEntities: z.boolean().optional(),
    useVariableStage: z.boolean(),
    useWorldStage: z.boolean(),
    streamStory: z.boolean().default(true),
    streamVariables: z.boolean().default(false),
    streamWorld: z.boolean().default(false),
    timeoutSeconds: z.number().int().min(1).max(3600),
    streamIdleSeconds: z.number().int().min(1).max(3600).optional(),
    streamTotalSeconds: z.number().int().min(1).max(7200).optional(),
    /** 关闭时只保留 500/502/503/504 的一次基础重试。开启后生成失败都会重试，最多 3 次，不含首次请求。 */
    failureAutoRetry: z.boolean().default(false),
    maxAutoRetries: z.union([z.literal(1), z.literal(3)]).default(3),
  }).refine(r => (r.streamTotalSeconds ?? Math.max(600, r.streamIdleSeconds ?? r.timeoutSeconds)) >=
    (r.streamIdleSeconds ?? r.timeoutSeconds), { message: '正文流式总时限不能小于无有效输出时限', path: ['streamTotalSeconds'] })
    .transform(runtime => ({ ...runtime, useEntityStage: runtime.useEntityStage ?? runtime.useVariableStage,
      streamEntities: runtime.streamEntities ?? runtime.streamVariables })),
  actionSendShortcut: z.enum(['ctrl-enter', 'enter']).default('ctrl-enter'),
  diaryReferenceTurns: z.number().int().nonnegative().default(defaultDiaryReferenceTurns),
  // 外观：夜间（原黑金）、日间（档案纸）、跟随系统。旧设置缺字段时为夜间，原样保持现有观感。
  phone: z.strictObject({
    groupReplyLimit: z.union([z.literal(2), z.literal(3), z.literal(5)]).optional(),
    momentsEnabled: z.boolean().optional(), // Missing in 1.0 settings; defaults to enabled at use sites.
    blackbookAutoGenerate: z.boolean().optional(),
    blackbookNewPostReminders: z.boolean().optional(),
    loanReminderDays: z.number().int().min(0).max(30).default(3),
  }).optional(),
  theater: z.strictObject({
    length: z.enum(['six', 'eight', 'extra', 'custom', 'short', 'medium', 'long']).default('eight'),
    customChars: z.number().int().min(100).max(100000).optional(),
    perspective: z.enum(['follow', 'first', 'second', 'third']).default('follow'),
  }).transform(theater => {
    // An explicit V1 preference remains available as a custom target. Saved works own their numeric targets.
    const { length } = theater;
    if (length === 'short' || length === 'medium' || length === 'long')
      return { ...theater, length: 'custom' as const, customChars: { short: 1500, medium: 3000, long: 5000 }[length] };
    return { ...theater, length };
  }).optional(),
  theaterPrompt: z.string().trim().min(1).max(8000).optional(),
  display: z.strictObject({
    appearance: z.enum(['night', 'day', 'system']),
    weatherEffects: z.boolean().default(displayDefaults.weatherEffects),
    timeEffects: z.boolean().default(displayDefaults.timeEffects),
    showPlayerAction: z.boolean().default(displayDefaults.showPlayerAction),
    readingSize: z.enum(['small', 'normal', 'large', 'larger']).optional(),
    readingSpacing: z.enum(['compact', 'normal', 'loose']).optional(),
    readingMargin: z.enum(['narrow', 'normal', 'wide']).optional(),
  }).default(displayDefaults),
  // 生成完成提示音：关闭／切到别处时（默认）／总是。旧设置缺字段时按默认，点选即保存。
  notifications: z.strictObject({ completionChime: z.enum(['off', 'background', 'always']) }).default({ completionChime: 'background' }),
});
export type Appearance = Settings['display']['appearance'];
export type Settings = z.infer<typeof SettingsSchema>;
export function storyStreamLimits(runtime: Settings['runtime']) {
  const idle = runtime.streamIdleSeconds ?? runtime.timeoutSeconds;
  return { idle, total: runtime.streamTotalSeconds ?? Math.max(600, idle) };
}
export function defaultSettings(): Settings {
  return {
    version: 1,
    prompts: {
      perspective: 'third',
      playerInstructions: '',
      style: 'general',
      minNarrativeChars: 1000,
      maxNarrativeChars: 2000,
      noControl: true,
      naturalProse: true,
      actionOptions: true,
      realWorld: true,
    },
    memory: { immediateWindowSize: 10, automaticMaintenance: true, summaries: defaultSummarySettings() },
    runtime: { useEntityStage: true, streamEntities: false, useVariableStage: true, useWorldStage: true, streamStory: true, streamVariables: false, streamWorld: false, timeoutSeconds: 120, failureAutoRetry: false, maxAutoRetries: 3 },
    actionSendShortcut: 'ctrl-enter',
    diaryReferenceTurns: defaultDiaryReferenceTurns,
    display: { ...displayDefaults },
    notifications: { completionChime: 'background' },
  };
}

/** Apply only preference fields changed relative to the options the editor opened with. */
export function mergeSettingsChanges(base: Settings, edited: Settings, latest: Settings): Settings {
  function section<T extends object>(before: T, after: T, current: T): T {
    const result = { ...current };
    for (const key of Object.keys({ ...before, ...after }) as (keyof T)[]) {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) result[key] = after[key];
    }
    return result;
  }
  return {
    ...latest,
    phone: edited.phone && JSON.stringify(base.phone) !== JSON.stringify(edited.phone)
      ? section(base.phone ?? { loanReminderDays: 3 }, edited.phone, latest.phone ?? { loanReminderDays: 3 }) : latest.phone,
    theater: edited.theater && JSON.stringify(base.theater) !== JSON.stringify(edited.theater)
      ? section<NonNullable<Settings['theater']>>(base.theater ?? { length: 'eight', perspective: 'follow' }, edited.theater, latest.theater ?? { length: 'eight', perspective: 'follow' }) : latest.theater,
    theaterPrompt: base.theaterPrompt === edited.theaterPrompt ? latest.theaterPrompt : edited.theaterPrompt,
    prompts: section(base.prompts, edited.prompts, latest.prompts),
    memory: section(base.memory, edited.memory, latest.memory),
    runtime: section(base.runtime, edited.runtime, latest.runtime),
    actionSendShortcut: base.actionSendShortcut === edited.actionSendShortcut ? latest.actionSendShortcut : edited.actionSendShortcut,
    diaryReferenceTurns: base.diaryReferenceTurns === edited.diaryReferenceTurns ? latest.diaryReferenceTurns : edited.diaryReferenceTurns,
    display: section(base.display, edited.display, latest.display),
    notifications: section(base.notifications, edited.notifications, latest.notifications),
  };
}
