import { z } from 'zod';
import { GameTimeSchema, TextSchema } from '../common';
import { calendarClock, offsetOf } from '../localTime';

const year = z.number().int().min(1).max(9999);
const text = TextSchema.max(200).optional();
export const HistoryPointSchema = z.discriminatedUnion('precision', [
  z.strictObject({ precision: z.literal('instant'), at: GameTimeSchema, text }),
  z.strictObject({ precision: z.literal('day'), date: z.iso.date(), text }),
  z.strictObject({ precision: z.literal('month'), year, month: z.number().int().min(1).max(12), text }),
  z.strictObject({ precision: z.literal('season'), year, season: z.enum(['spring', 'summer', 'autumn', 'winter']), text }),
  z.strictObject({ precision: z.literal('year'), year, text }),
]);
export const HistoryTimeSchema = z.discriminatedUnion('precision', [
  ...HistoryPointSchema.options,
  z.strictObject({ precision: z.literal('range'), from: HistoryPointSchema, to: HistoryPointSchema, text }),
  z.strictObject({ precision: z.literal('unknown'), text: TextSchema.max(200) }),
]);
export type HistoryPoint = z.infer<typeof HistoryPointSchema>;
export type HistoryTime = z.infer<typeof HistoryTimeSchema>;
const seasons = { spring: [3, 5, '春季'], summer: [6, 8, '夏季'], autumn: [9, 11, '秋季'], winter: [12, 12, '冬季'] } as const;
const legacyOffset = 8 * 3_600_000;
const maxOffset = (23 * 60 + 59) * 60_000;
function midnight(y: number, m: number, d: number) {
  const at = new Date(0);
  at.setUTCFullYear(y, m - 1, d);
  return at.getTime();
}

/** Only for checking possible overlap. A fuzzy point carries neither a zone
 * nor a hemisphere. On the legacy clock keep the original calendar contract.
 * Otherwise allow the full ISO offset span (< one day on either side) when
 * comparing a calendar date to an instant. Two civil dates compare as dates.
 * These limits are never displayed or saved as the time of an event. */
type CalendarBasis = 'legacy' | 'unlocated' | 'civil';
export function historyBounds(time: HistoryTime, basis: CalendarBasis = 'legacy'): { earliest: number; latest: number } | undefined {
  if (time.precision === 'unknown') return undefined;
  if (time.precision === 'instant') return { earliest: Date.parse(time.at), latest: Date.parse(time.at) };
  if (time.precision === 'range') return { earliest: historyBounds(time.from, basis)!.earliest, latest: historyBounds(time.to, basis)!.latest };
  const offset = basis === 'legacy' ? legacyOffset : 0;
  const uncertainty = basis === 'unlocated' ? maxOffset : 0;
  const window = (first: number, next: number) =>
    ({ earliest: first - offset - uncertainty, latest: next - offset + uncertainty - 1 });
  if (time.precision === 'day') {
    const [y, m, d] = time.date.split('-').map(Number);
    return window(midnight(y, m, d), midnight(y, m, d + 1));
  }
  const [from, to] = time.precision === 'month' ? [time.month, time.month]
    : time.precision === 'season' && basis === 'legacy' ? seasons[time.season] : [1, 12];
  return window(midnight(time.year, from, 1), midnight(time.year, to + 1, 1));
}

export function possibleHistoryOrder(start: HistoryTime, end: HistoryTime, legacy: boolean) {
  const first = start.precision === 'range' ? start.from : start;
  const last = end.precision === 'range' ? end.to : end;
  const basis = legacy ? 'legacy' : first.precision === 'instant' || last.precision === 'instant' ? 'unlocated' : 'civil';
  const left = historyBounds(first, basis), right = historyBounds(last, basis);
  return !left || !right || left.earliest <= right.latest;
}

export function historyYear(time: HistoryTime) {
  const point = time.precision === 'range' ? time.to : time;
  if (point.precision === 'unknown') return undefined;
  if (point.precision === 'instant') return Number(calendarClock(point.at).slice(0, 4));
  return point.precision === 'day' ? Number(point.date.slice(0, 4)) : point.year;
}

/** Mixed precision keeps the original filing positions relative to fuzzy
 * dates. One shared frame puts equal instants in the same position regardless
 * of their local years. Labels and filters use the record's own calendar. */
export function historyOrder(time: HistoryTime): number[] {
  if (time.precision === 'unknown') return [Infinity];
  if (time.precision === 'range') return [...historyOrder(time.to), 1, ...historyOrder(time.from)];
  if (time.precision === 'instant') {
    const date = new Date(Date.parse(time.at) + legacyOffset);
    return [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCHours(),
      date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds(), 0];
  }
  if (time.precision === 'day') return [...time.date.split('-').map(Number), 24, 0, 0, 0, 0];
  if (time.precision === 'month') return [time.year, time.month, 32, 0, 0, 0, 0, 0];
  if (time.precision === 'season') return [time.year, seasons[time.season][1], 33, 0, 0, 0, 0, 0];
  return [time.year, 13, 0, 0, 0, 0, 0, 0];
}
export function compareHistoryTime(a: HistoryTime, b: HistoryTime) {
  if (a.precision === 'instant' && b.precision === 'instant') return Math.sign(Date.parse(a.at) - Date.parse(b.at));
  const left = historyOrder(a), right = historyOrder(b);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const x = left[i] ?? 0, y = right[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}
export function historyTimeKey(time: HistoryTime): string {
  // Equal instants in different timezone representations share one position; prose is not identity.
  if (time.precision === 'instant') return `instant:${Date.parse(time.at)}`;
  if (time.precision === 'unknown') return 'unknown';
  if (time.precision === 'range') return `range:${historyTimeKey(time.from)}:${historyTimeKey(time.to)}`;
  if (time.precision === 'day') return `day:${time.date}`;
  if (time.precision === 'month') return `month:${time.year}:${time.month}`;
  if (time.precision === 'season') return `season:${time.year}:${time.season}`;
  return `year:${time.year}`;
}
export function historyInstantLabel(recorded: string) {
  const at = calendarClock(recorded);
  const [y, m, d] = at.slice(0, 10).split('-').map(Number);
  const clock = at.slice(11, at.endsWith('Z') ? -1 : -6).replace(/^(\d{2}:\d{2}):00(?:\.0+)?$/, '$1');
  return `${y}年${m}月${d}日 ${clock} UTC${offsetOf(at)}`;
}
export function historyTimeLabel(time: HistoryTime): string {
  if (time.precision === 'unknown') return `时间待考 · ${time.text}`;
  if (time.precision === 'range') return `${historyTimeLabel(time.from)} — ${historyTimeLabel(time.to)}${time.text ? `（${time.text}）` : ''}`;
  let label: string;
  if (time.precision === 'instant') label = historyInstantLabel(time.at);
  else if (time.precision === 'day') label = `${time.date}（时刻未详）`;
  else if (time.precision === 'month') label = `${time.year}年${time.month}月（月内日期未详）`;
  else if (time.precision === 'season') label = `${time.year}年${seasons[time.season][2]}（日期未详）`;
  else label = `${time.year}年（年内日期未详）`;
  return time.text ? `${label} · ${time.text}` : label;
}
