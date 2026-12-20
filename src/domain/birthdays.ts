import { z } from 'zod';
import { GameTimeSchema, requireData } from './common';
import { calendarClock, localCalendar, preflightClock, wallDate, worldCalendarClock } from './localTime';
import type { GameState } from './state';

const dayMs = 24 * 60 * 60 * 1000;

function utcDate(year: number, month: number, day: number) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

function civilDate(clock: string) {
  return localCalendar(calendarClock(clock));
}

const birthMonthDay = {
  month: z.number().int().min(1).max(12),
  day: z.number().int().min(1).max(31),
};
const birthYear = z.number().int().min(1).max(9999);
function validDate(date: { year?: number; month: number; day: number }) {
  // A yearless birthday can be February 29. A complete date must exist that year.
  return utcDate(date.year ?? 2000, date.month, date.day).getUTCDate() === date.day;
}
export const BirthDateSchema = z.strictObject({ year: birthYear.optional(), ...birthMonthDay })
  .refine(validDate, '生日必须是有效的公历日期');
export const CompleteBirthDateSchema = z.strictObject({ year: birthYear, ...birthMonthDay })
  .refine(validDate, '出生日期必须是有效的公历日期');
export type BirthDate = z.infer<typeof BirthDateSchema>;
type Person = { age?: number; birthDate?: BirthDate };
type History = Pick<GameState, 'journal' | 'appliedCommands' | 'timeZone'>;

function beforeBirthday(date: { month: number; day: number }, birthday: BirthDate) {
  return date.month < birthday.month || (date.month === birthday.month && date.day < birthday.day);
}

function anniversaryYear(birthday: BirthDate, clock: string) {
  const date = civilDate(clock);
  return date.year - Number(beforeBirthday(date, birthday));
}

// A westbound crossing can revisit yesterday, or even the preceding day. No two
// ISO offsets differ by 48 hours. Look back only within that window, once for
// everyone in a projection, including turns with multiple SetWorldClock writes.
type Recent = { clock: string; turns: number; receipts: number; latest: string; projectingArrival: boolean };
const recentDates = new WeakMap<History, Recent>();
function recent(clock: string, history: History): Recent {
  const turns = history.journal.length, receipts = history.appliedCommands.length;
  const cached = recentDates.get(history);
  if (cached?.clock === clock && cached.turns === turns && cached.receipts === receipts) return cached;
  const now = Date.parse(clock);
  const result = { clock, turns, receipts, latest: calendarClock(clock), projectingArrival: false };
  let latestWall = wallDate(result.latest).getTime();
  function observe(at: string) {
    if (Date.parse(at) > now) return;
    const wall = wallDate(at).getTime();
    if (wall > latestWall) {
      result.latest = at;
      latestWall = wall;
    }
  }

  const origins = new Map<string, string | undefined>();
  for (let i = turns - 1; i >= 0; i--) {
    const { scene, turnId } = history.journal[i];
    if (!scene) break;
    origins.set(turnId, scene.timeZone);
    if (now - Date.parse(scene.worldClock) >= 2 * dayMs) break;
    observe(worldCalendarClock(scene.worldClock, scene.timeZone));
  }

  // Only an arrival turn can lose an intermediate birthday from its scene.
  // Read the sorted clock suffix, never deserialize evidence or private data.
  let arrivalTurn: string | undefined;
  for (let i = receipts - 1; history.timeZone && i >= 0; i--) {
    const { turnId, fingerprint } = history.appliedCommands[i];
    if (turns && !origins.has(turnId) && turnId !== history.appliedCommands.at(-1)?.turnId) break;
    const arriving = fingerprint.startsWith('{"arrival":');
    if (!arriving && turnId !== arrivalTurn) continue;
    const at = /"type":"SetWorldClock","worldClock":"([^"]+)"}$/.exec(fingerprint.slice(-128))?.[1];
    if (!at || !GameTimeSchema.safeParse(at).success) continue;
    if (now - Date.parse(at) >= 2 * dayMs) break;
    if (arriving) {
      arrivalTurn = turnId;
      // During the private projection the turn's origin has not been journaled.
      if (!origins.has(turnId)) result.projectingArrival = true;
    } else if (!at.endsWith('Z')) {
      observe(origins.has(turnId) ? worldCalendarClock(at, origins.get(turnId)) : at);
    } else if (origins.has(turnId)) {
      // A Z command was an instant input, not the origin's wall time.
      const local = preflightClock(Date.parse(at), origins.get(turnId));
      if (local) observe(local);
    }
  }
  recentDates.set(history, result);
  return result;
}

function birthAge(birthday: BirthDate | undefined, clock?: string) {
  if (birthday?.year === undefined || !clock) return undefined;
  return anniversaryYear(birthday, clock) - birthday.year;
}

function observedBirthday(birthday: BirthDate, clock: string, history?: History) {
  if (!history || daysUntilBirthday(birthday, clock) > 2) return false;
  const seen = recent(clock, history);
  return seen.projectingArrival || anniversaryYear(birthday, seen.latest) > anniversaryYear(birthday, clock);
}

export function personAge(person: Person, worldClock?: string, history?: History) {
  if (history && worldClock) worldClock = worldCalendarClock(worldClock, history.timeZone);
  const age = birthAge(person.birthDate, worldClock);
  if (age !== undefined && person.age === age + 1 && observedBirthday(person.birthDate!, worldClock!, history))
    return person.age;
  return age ?? person.age;
}

/** Fit the exact age on this world date. A leap-day yearless birthday can stay
 * yearless when that age has no matching leap year. Never silently move the day. */
export function withBirthYear(birthday: BirthDate, age?: number, worldClock?: string): BirthDate {
  if (birthday.year !== undefined || age === undefined || !worldClock) return birthday;
  const date = civilDate(worldClock);
  const year = date.year - age - Number(beforeBirthday(date, birthday));
  return year >= 1 && validDate({ ...birthday, year }) ? { ...birthday, year } : birthday;
}

// Stable pseudorandom month/day prevents a migration, retry or undo from rerolling it.
export function birthdayForAge(seed: string, age?: number, worldClock?: string): BirthDate {
  let hash = 2166136261;
  for (const character of seed) hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619);
  const date = utcDate(2001, 1, 1 + (hash >>> 0) % 365);
  return withBirthYear({ month: date.getUTCMonth() + 1, day: date.getUTCDate() }, age, worldClock);
}

export function fillBirthday(person: Person, seed: string, worldClock?: string) {
  person.birthDate = person.birthDate
    ? withBirthYear(person.birthDate, person.age, worldClock)
    : birthdayForAge(seed, person.age, worldClock);
  if (worldClock) {
    const age = birthAge(person.birthDate, worldClock);
    requireData(age === undefined || age >= 0, 'BIRTH_DATE', '出生日期不能晚于当前游戏日期');
    if (age !== undefined) person.age = age;
  }
}

export function refreshBirthday(person: Person, worldClock: string, previousClock?: string, history?: History) {
  const birthday = person.birthDate;
  if (!birthday) return;
  if (history) {
    worldClock = worldCalendarClock(worldClock, history.timeZone);
    if (previousClock) previousClock = worldCalendarClock(previousClock, history.timeZone);
  }
  if (previousClock && person.age !== undefined && Date.parse(worldClock) >= Date.parse(previousClock)) {
    const current = anniversaryYear(birthday, worldClock);
    if (birthday.year === undefined) {
      // A yearless leap day may never resolve to a birth year. Count the observed
      // anniversary once even after crossing the date line and returning.
      const last = anniversaryYear(birthday, history ? recent(previousClock, history).latest : previousClock);
      if (current < last) return;
      person.age += current - last;
    } else if (person.age === current - birthday.year + 1 &&
      (anniversaryYear(birthday, previousClock) > current || observedBirthday(birthday, previousClock, history))) {
      return;
    }
  }
  person.birthDate = withBirthYear(birthday, person.age, worldClock);
  const age = birthAge(person.birthDate, worldClock);
  requireData(age === undefined || age >= 0, 'BIRTH_DATE', '出生日期不能晚于当前游戏日期');
  if (age !== undefined) person.age = age;
}

export function correctBirthday(person: Person, birthday: BirthDate, worldClock: string, history?: History) {
  if (history) worldClock = worldCalendarClock(worldClock, history.timeZone);
  const previousAge = personAge(person, worldClock, history);
  if (person.birthDate?.year === birthday.year && person.birthDate?.month === birthday.month &&
      person.birthDate.day === birthday.day && birthday.year !== undefined && person.age === previousAge) return;
  const next = withBirthYear(birthday, previousAge, worldClock);
  const age = birthAge(next, worldClock);
  const valid = age === undefined || (age >= 0 && (previousAge === undefined || Math.abs(age - previousAge) <= 1));
  // One year accommodates the same birthday's correction across the current date.
  requireData(valid, 'BIRTH_DATE', '生日更正须在当前游戏日期以内，且不能把已知年龄改动超过一岁');
  person.birthDate = next;
  if (age !== undefined) person.age = age;
}

/** In non-leap years February 29 is observed on March 1. */
export function daysUntilBirthday(birthday: BirthDate, worldClock: string, history?: History): number {
  if (history) worldClock = worldCalendarClock(worldClock, history.timeZone);
  const { year, month, day } = civilDate(worldClock);
  const today = utcDate(year, month, day).getTime();
  const anniversary = utcDate(year, birthday.month, birthday.day).getTime();
  let next = anniversary >= today ? year : year + 1;
  const when = () => utcDate(next, birthday.month, birthday.day).getTime();
  if (history && when() > today && when() - today <= 2 * dayMs &&
    anniversaryYear(birthday, recent(worldClock, history).latest) >= next) next++;
  return (when() - today) / dayMs;
}

export function formatBirthDate(birthday: BirthDate) {
  return `${birthday.year === undefined ? '' : birthday.year + '年'}${birthday.month}月${birthday.day}日`;
}
