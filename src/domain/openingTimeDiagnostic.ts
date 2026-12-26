import type { OpeningTimeFailureReason } from './openingTime';
import { storyRuleNames } from './storyDiagnostics';
import { offsetOf, wallDate, wallTimeCandidates } from './localTime';

export interface OpeningTimeIssue {
  timeRule: OpeningTimeFailureReason;
  expectedOffset?: string;
  receivedOffset?: string;
}

// Called only after the normal validator rejects the value. Never normalize an
// invalid date, or turn an unavailable historical offset into a guessed one.
export function invalidOpeningValue(value: unknown): OpeningTimeFailureReason {
  if (typeof value !== 'string') return 'opening_format';
  const date = /^(\d{4}-\d{2}-\d{2})[T ]/.exec(value)?.[1];
  if (date) {
    const parsed = new Date(date + 'T00:00:00Z');
    if (!Number.isFinite(parsed.getTime()) || !parsed.toISOString().startsWith(date)) return 'opening_calendar';
  }
  return 'opening_format';
}

export function openingOffsetIssue(at: string, zone?: string): OpeningTimeIssue {
  const receivedOffset = offsetOf(at);
  const { candidates, complete } = wallTimeCandidates(wallDate(at).getTime(), zone);
  if (!complete) return { timeRule: 'opening_timezone', receivedOffset };
  if (!candidates.length) return { timeRule: 'opening_gap', receivedOffset };
  // A repeated wall time can have two correct offsets. Only display a unique answer.
  return { timeRule: 'opening_offset', receivedOffset,
    ...(candidates.length === 1 ? { expectedOffset: offsetOf(candidates[0]) } : {}) };
}

type OpeningMessage = Omit<OpeningTimeIssue, 'timeRule'> & {
  reason: OpeningTimeFailureReason;
  clockSource: 'story' | 'variables' | 'none';
  useVariableStage: boolean;
};

export function openingTimeMessage(d: OpeningMessage) {
  const reason = d.reason === 'opening_duplicate' && d.clockSource === 'variables' ? '开局时间命令过多，只需提供起点和终点'
    : d.reason === 'opening_format' ? '开局时间格式无法识别'
    : d.reason === 'opening_timezone' ? '无法核实开局日期的当地时区与偏移'
    : d.reason === 'opening_json' ? '开局时间数据的 JSON 格式有误'
    : storyRuleNames[d.reason];
  switch (d.reason) {
    case 'opening_context': case 'opening_geography': case 'opening_zone_missing': case 'opening_zone_invalid':
      return `【开局时间】${reason}。请检查开局城市及时间设置。`;
    case 'opening_zone_unsupported':
      return `【开局时间】${reason}。请核对时区标识，或更新浏览器后重试。`;
    case 'opening_legacy':
      return `【开局时间】${reason}。请检查旧存档的时间设置，或提交问题反馈。`;
    case 'opening_candidate': case 'opening_unknown':
      return `【开局时间】${reason}。正文已保留，请重试当前阶段或提交问题反馈。`;
  }
  const offsets = d.reason === 'opening_offset' && d.expectedOffset && d.receivedOffset
    ? `该日期当地应使用 UTC${d.expectedOffset}，收到的是 UTC${d.receivedOffset}。` : '';
  if (!d.useVariableStage)
    return `【开局时间】${reason}。${offsets}正文已保留，请重新生成开局正文，或启用主角与现场补算时间。`;
  if (d.clockSource === 'story')
    return `【开局时间】正文中的时间无法沿用。${reason}。${offsets}请重新生成开局正文。`;
  if (d.reason === 'opening_missing')
    return '【主角与现场】未能确定开局时间。正文已保留，请重试当前阶段，或重新生成开局正文。';
  return `【主角与现场】${reason}。${offsets}请重试当前阶段。`;
}
