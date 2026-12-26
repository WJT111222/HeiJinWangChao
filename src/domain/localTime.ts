import { GameTimeSchema, requireData } from './common';

const legacyOffset = '+08:00';
const day = 86_400_000;
const suffix = /(?:Z|[+-]\d{2}:\d{2})$/;

export function offsetOf(time: string): string {
  GameTimeSchema.parse(time);
  return time.endsWith('Z') ? '+00:00' : time.slice(-6);
}

/** Calendar arithmetic only. The UTC getters read the recorded wall fields without looking up today's zone rules. */
export function wallDate(time: string): Date {
  return new Date(GameTimeSchema.parse(time).replace(suffix, 'Z'));
}

export function localCalendar(time: string) {
  const local = wallDate(time);
  return { year: local.getUTCFullYear(), month: local.getUTCMonth() + 1, day: local.getUTCDate(),
    hour: local.getUTCHours(), minute: local.getUTCMinutes(), second: local.getUTCSeconds(),
    weekday: ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][local.getUTCDay()] };
}

// Keep only the current formatter. Its rules are consulted at each story instant, never cached as a fixed offset.
let last: { zone: string; formatter: Intl.DateTimeFormat } | undefined;
function formatterFor(zone: string) {
  if (last && last.zone === zone) return last.formatter;
  // Match the geography contract. Some engines also accept numeric offsets or ambiguous abbreviations.
  if (typeof zone !== 'string' || (zone !== 'UTC' && !zone.includes('/'))) return;
  try {
    const formatter = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' });
    if (formatter.resolvedOptions().timeZoneName !== 'longOffset' || !formatter.formatToParts) return;
    last = { zone, formatter };
    return formatter;
  } catch { return; }
}

export function isSupportedTimeZone(zone: string): boolean {
  return !!formatterFor(zone);
}

function offsetAt(ms: number, zone: string): string | undefined {
  const name = formatterFor(zone)?.formatToParts(ms).find(part => part.type === 'timeZoneName')?.value.replace('−', '-');
  // Historical local mean time can include seconds. Never round it to fit the ISO ±HH:mm schema.
  if (name === 'GMT' || name === 'UTC') return '+00:00';
  return name?.match(/^(?:GMT|UTC)([+-]\d{2}:\d{2})$/)?.[1];
}

/** Check a new candidate at its own instant. The two sides of a fold carry different offsets. */
export function matchesTimeZone(time: string, zone: string): boolean {
  return GameTimeSchema.safeParse(time).success && offsetAt(Date.parse(time), zone) === offsetOf(time);
}

function wallStamp(ms: number) {
  const date = new Date(ms);
  const year = date.getUTCFullYear();
  if (!Number.isFinite(year) || year < 1 || year > 9999) return;
  return date.toISOString().replace(/(?:\.000)?Z$/, '');
}

function atOffset(ms: number, offset: string) {
  const minutes = (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4))) * (offset[0] === '-' ? -1 : 1);
  const stamp = wallStamp(ms + minutes * 60_000);
  return stamp && stamp + offset;
}

/** The old world clock accepted any ISO offset but used a fixed +08 calendar.
 * Only a world clock with known provenance can be interpreted this way. */
export function worldCalendarClock(time: string, timeZone?: string): string {
  if (timeZone !== undefined || time.endsWith(legacyOffset)) return time;
  return atOffset(Date.parse(time), legacyOffset) ?? time;
}

/** Standalone records carry their own offsets. Only legacy Z needs a projection. */
export function calendarClock(time: string, timeZone?: string): string {
  return time.endsWith('Z') ? worldCalendarClock(time, timeZone) : time;
}

/** Missing zone is the legacy save path only. Failed projections leave the advisory target unknown. */
export function preflightClock(ms: number, zone?: string): string | undefined {
  if (!Number.isSafeInteger(ms) || !Number.isFinite(new Date(ms).getTime())) return;
  const offset = zone === undefined ? legacyOffset : offsetAt(ms, zone);
  return offset && atOffset(ms, offset);
}

export function formatInstant(ms: number, zone: string): string {
  const time = typeof zone === 'string' && preflightClock(ms, zone);
  requireData(time, 'TIME_ZONE', '当前环境无法按该时区和故事日期生成合法的带偏移时间，请核对地区、日期与时区支持。');
  return time;
}

/** Advisory preflight. A wall time with no offset must have one unique round trip, including on DST days. */
export function wallTimeCandidates(wallMs: number, zone?: string) {
  const stamp = wallStamp(wallMs);
  if (!stamp) return { candidates: [], complete: false };
  if (zone === undefined) return { candidates: [stamp + legacyOffset], complete: true };
  // Probe both sides of a possible transition without assuming its size (e.g. Lord Howe or Apia).
  const offsets = new Set([wallMs - day, wallMs, wallMs + day].map(ms => offsetAt(ms, zone)));
  const candidates: string[] = [];
  for (const offset of offsets) {
    if (offset && offsetAt(Date.parse(stamp + offset), zone) === offset) candidates.push(stamp + offset);
  }
  return { candidates, complete: !offsets.has(undefined) };
}

export function resolveWallTime(wallMs: number, zone?: string): string | undefined {
  const { candidates } = wallTimeCandidates(wallMs, zone);
  if (candidates.length === 1) return candidates[0];
}
