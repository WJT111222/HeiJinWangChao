import { resolvePartnerOpeningClock } from './pureLove/apply';
import { z } from 'zod';
import { DataError, GameTimeSchema } from './common';
import { isSupportedTimeZone, localCalendar, matchesTimeZone } from './localTime';
import { matchesCityProfile, openingCityTimeZone } from './openingCity';
import { isInternationalCityId, TimeZoneIdSchema } from './cities/international';
import { resolveOpeningCurrency } from './economy/opening';
import { resolveOpeningShopClock } from './systemFlow/openingClock';
import { refreshBirthday } from './birthdays';
import { requireStoryData, storyFieldPath, StoryValidationError } from './storyDiagnostics';
import { invalidOpeningValue, openingOffsetIssue, type OpeningTimeIssue } from './openingTimeDiagnostic';
import type { GameState } from './state';
import type { TurnDraft } from './drafts';
import type { DomainCommand } from './commands';

export const openingTimeFailureReasons = [
  'opening_missing', 'opening_duplicate', 'opening_json', 'opening_format', 'opening_timezone',
  'opening_start_conflict', 'opening_unrecognized', 'opening_calendar', 'opening_zone_missing', 'opening_zone_invalid', 'opening_zone_unsupported',
  'opening_offset', 'opening_gap', 'opening_geography', 'opening_candidate', 'opening_preflight', 'opening_legacy', 'opening_unknown',
  'opening_reversed', 'opening_year', 'opening_protocol', 'opening_context', 'opening_clock_conflict',
] as const;
export type OpeningTimeFailureReason = typeof openingTimeFailureReasons[number];

type OpeningDraft = Pick<TurnDraft, 'turnKind' | 'story' | 'userInput'> & Partial<Pick<TurnDraft, 'variables' | 'useVariableStage' | 'storyRevision'>>;
export function variablesChooseOpening(draft: OpeningDraft) {
  return draft.story?.variableGuideRaw !== undefined && (draft.useVariableStage === true || draft.variables?.validation === 'validated');
}
// 仅满足旧 ISO 字段的存储形状，不是剧情基线；任何计算前必须解析真实开局。
export const pendingOpeningClock = '0001-01-01T00:00:00+08:00';
/** Fixed-offset calendar retained for compatibility with historical Chinese records. */
const chinaOffset = 8 * 3600000;
export function chinaCalendar(time: string) {
  GameTimeSchema.parse(time);
  const local = new Date(Date.parse(time) + chinaOffset);
  return { year: local.getUTCFullYear(), month: local.getUTCMonth() + 1, day: local.getUTCDate(),
    hour: local.getUTCHours(), minute: local.getUTCMinutes(), second: local.getUTCSeconds(),
    weekday: ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][local.getUTCDay()] };
}
const OpeningTimeSchema = z.strictObject({ startAt: GameTimeSchema, endAt: GameTimeSchema });

/** A confirmed clock never inherits a zone from the opening city after travel.
 * Only a pending international opening may recover its zone from the saved snapshot. */
export function openingTimeZone(state: GameState) {
  if (!state.openingTimePending) return state.timeZone;
  const zone = openingCityTimeZone(state.openingCityId, state.openingCityProfile);
  const international = state.openingCityId && isInternationalCityId(state.openingCityId);
  requireStoryData(!international || zone, 'OPENING_TIME', '请在创角时确认开局城市的时区，再开始游戏。', {
    storyRule: state.openingCityProfile && !matchesCityProfile(state.openingCityId, state.openingCityProfile) ? 'opening_geography' : 'opening_zone_missing',
  });
  requireStoryData(!state.timeZone || !zone || state.timeZone === zone, 'OPENING_TIME',
    '开局时区与城市快照不符，请重新确认城市。', { storyRule: 'opening_geography' });
  const timeZone = state.timeZone ?? (international ? zone : undefined);
  if (timeZone !== undefined && !isSupportedTimeZone(timeZone))
    throw new StoryValidationError('OPENING_TIME', '当前环境不支持开局时区，请核对城市或更新浏览器后重试。', {
      storyRule: TimeZoneIdSchema.safeParse(timeZone).success ? 'opening_zone_unsupported' : 'opening_zone_invalid',
    });
  return timeZone;
}

// Retain the original Story rule for existing guide notes and readers.
export class OpeningClockError extends StoryValidationError {
  constructor(message: string, public readonly issue: OpeningTimeIssue, fieldPath?: string) {
    super('OPENING_TIME', message, fieldPath ? { storyRule: 'opening_format', fieldPath } : { storyRule: 'opening_timezone' });
  }
}

export function parseOpeningTimeFact(raw: unknown, timeZone?: string) {
  if (raw && typeof raw === 'object') {
    const blankStart = 'startAt' in raw && raw.startAt === '';
    const blankEnd = 'endAt' in raw && raw.endAt === '';
    requireStoryData(!blankStart && !blankEnd, 'OPENING_TIME', '开局时间未填写', { storyRule: 'opening_missing' });
  }
  const parsed = OpeningTimeSchema.safeParse(raw);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path ?? [];
    const value = raw && typeof raw === 'object' && (path[0] === 'startAt' || path[0] === 'endAt') ? Reflect.get(raw, path[0]) : undefined;
    throw new OpeningClockError('开局时间格式或日历日期无效', { timeRule: invalidOpeningValue(value) }, storyFieldPath(['openingTime', ...path]));
  }
  const { startAt, endAt } = parsed.data;
  for (const at of [startAt, endAt]) {
    requireStoryData(Date.parse(at) !== Date.parse(pendingOpeningClock), 'OPENING_TIME', '不能使用待定时钟占位值', { storyRule: 'opening_format' });
    requireStoryData(localCalendar(at).year >= 1, 'OPENING_TIME', '开局年份必须是合法公历年份', { storyRule: 'opening_year' });
    if (!(timeZone === undefined ? at.endsWith('+08:00') : matchesTimeZone(at, timeZone)))
      throw new OpeningClockError('请核对开局城市在故事日期的当地时间与 UTC 偏移。', openingOffsetIssue(at, timeZone));
  }
  requireStoryData(Date.parse(endAt) >= Date.parse(startAt), 'OPENING_TIME', '开局结束时间不可早于起点。', { storyRule: 'opening_reversed' });
  return { startAt: startAt.replace(/Z$/, '+00:00'), endAt: endAt.replace(/Z$/, '+00:00') };
}
export function openingTimeSelection(state: GameState, draft: OpeningDraft, commands?: readonly DomainCommand[]) {
  if (!state.openingTimePending) return undefined;
  requireStoryData(draft.turnKind === 'opening' && state.turnNumber === 0, 'OPENING_TIME', '待定时钟只能用于新开局', { storyRule: 'opening_context' });
  const timeZone = openingTimeZone(state);
  if (variablesChooseOpening(draft)) {
    const candidate = commands ?? (draft.variables?.validation === 'validated' ? draft.variables.result.commands : []);
    const clocks = candidate.filter(command => command.type === 'SetWorldClock');
    if (!clocks.length) return undefined; // Variables has not supplied a window yet.
    requireStoryData(clocks.length <= 2, 'OPENING_TIME', '开局只需给出本幕起点与终点', { storyRule: 'opening_duplicate' });
    const selected = parseOpeningTimeFact({ startAt: clocks[0].worldClock, endAt: clocks.at(-1)!.worldClock }, timeZone);
    const fromStory = draft.storyRevision !== undefined && clocks[0].commandId === storyOpeningStartId(draft.storyRevision);
    return { ...selected, evidence: fromStory ? '复用正文开局时间' : 'Variables 开局时钟', weekday: localCalendar(selected.startAt).weekday };
  }
  return storyOpeningWindow(draft.story?.variableGuide ?? [], timeZone);
}

export function storyOpeningWindow(guide: NonNullable<TurnDraft['story']>['variableGuide'], timeZone?: string) {
  requireStoryData(!guide.some((entry) => entry.group === 'time' && entry.subjectHint?.startsWith('time:') && entry.subjectHint !== 'time:opening'),
    'OPENING_TIME', '待定开局不能混用普通回合的时间停止或历史回顾协议', { storyRule: 'opening_protocol' });
  const entries = guide.filter((entry) => entry.group === 'time' && entry.subjectHint === 'time:opening');
  requireStoryData(entries.length > 0, 'OPENING_TIME', '开局时间未填写', { storyRule: 'opening_missing' });
  requireStoryData(entries.length === 1, 'OPENING_TIME', '结构化开局时间重复', { storyRule: 'opening_duplicate' });
  let raw: unknown;
  try { raw = JSON.parse(entries[0].observedFact); } catch { requireStoryData(false, 'OPENING_TIME', '开局时间不是合法JSON', { storyRule: 'opening_json' }); }
  const selected = parseOpeningTimeFact(raw, timeZone);
  // 年代/季节/文风由同次Story遵守玩家设定；程序不再从小说文字反推日历。
  const evidence = entries[0].textEvidence?.trim() || 'Story结构化开局时间';
  return { ...selected, evidence, weekday: localCalendar(selected.startAt).weekday };
}
// 只构造内存计算基线；正式记录的标记只在整回合事务成功时才消失。
export function openingTimeBase(state: GameState, draft: OpeningDraft, commands?: readonly DomainCommand[]): GameState {
  const selected = openingTimeSelection(state, draft, commands);
  if (!selected) return state;
  const base = { ...state, worldClock: selected.startAt, protagonist: { ...state.protagonist },
    npc: Object.fromEntries(Object.entries(state.npc).map(([id, npc]) => [id, { ...npc }])) };
  const timeZone = openingTimeZone(state);
  if (timeZone) base.timeZone = timeZone;
  refreshBirthday(base.protagonist, base.worldClock);
  for (const npc of Object.values(base.npc)) refreshBirthday(npc, base.worldClock);
  delete base.openingTimePending;
  resolveOpeningCurrency(base, commands ?? (draft.variables?.validation === 'validated' ? draft.variables.result.commands : []));
  resolvePartnerOpeningClock(base);
  return resolveOpeningShopClock(base, pendingOpeningClock);
}
// 缺少或不合法的 Story 参考不能替代正式时钟。
export function validStoryOpeningWindow(draft: OpeningDraft, timeZone?: string) {
  try {
    return storyOpeningWindow(draft.story?.variableGuide ?? [], timeZone);
  } catch (error) {
    if (error instanceof DataError && error.code === 'OPENING_TIME') return undefined;
    throw error;
  }
}

export function storyOpeningStartId(revision: number) {
  return `story-opening-start:${revision}`;
}

// 旧摘要仅记录 time_data，不能据此判断需要重写正文。
export function openingTimeUnresolved(state: GameState, draft: TurnDraft) {
  if (!state.openingTimePending || draft.turnKind !== 'opening' || !draft.story || draft.variables?.validation === 'validated') return false;
  const failure = draft.failures.filter(f => f.stage === 'variables' && f.storyRevision === draft.storyRevision).at(-1);
  return draft.stageStatus.variables === 'failed' && failure?.errorCode === 'opening_time_unavailable';
}

export function needsOpeningStoryReroll(state: GameState, draft: TurnDraft) {
  if (!openingTimeUnresolved(state, draft)) return false;
  // A missing/unsupported zone needs a geography correction, not a new Story.
  try { return !validStoryOpeningWindow(draft, openingTimeZone(state)); }
  catch (error) {
    if (error instanceof DataError && error.code === 'OPENING_TIME') return false;
    throw error;
  }
}

export function openingTimeContext(state: GameState, input: string) {
  if (!state.openingTimePending) return undefined;
  return { status: 'pending', timeZone: openingTimeZone(state), playerBackground: state.protagonist.background ?? '', playerPreference: input,
    policy: '优先遵守玩家明确的年代、日期、季节和时段。无设定时由本次Story合理安排，不使用设备或模型当前日期。人物履历不等于开局年代，矛盾或含糊设定如实说明，不按现实年份猜测。',
    guideContract: '开局时间结构示例见最终格式提醒。启用变量管理时，正文时间只作参考；由 Variables 确立正式窗口，漏写时可复用合法的正文起止时间。关闭变量管理时须由正文提供合法 time:opening。' };
}
