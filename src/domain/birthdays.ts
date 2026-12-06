import { z } from 'zod';
import { requireData } from './common';

const chinaOffsetMs = 8 * 60 * 60 * 1000;
const dayMs = 24 * 60 * 60 * 1000;

function utcDate(year: number, month: number, day: number) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

function civilDate(clock: string) {
  const date = new Date(Date.parse(clock) + chinaOffsetMs);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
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

function beforeBirthday(date: { month: number; day: number }, birthday: BirthDate) {
  return date.month < birthday.month || (date.month === birthday.month && date.day < birthday.day);
}

function birthAge(birthday: BirthDate | undefined, clock?: string) {
  if (birthday?.year === undefined || !clock) return undefined;
  const date = civilDate(clock);
  return date.year - birthday.year - Number(beforeBirthday(date, birthday));
}

export function personAge(person: Person, worldClock?: string) {
  return birthAge(person.birthDate, worldClock) ?? person.age;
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

export function refreshBirthday(person: Person, worldClock: string, previousClock?: string) {
  const birthday = person.birthDate;
  if (!birthday) return;
  // A known age with an unresolved year (such as a yearless leap-day birthday)
  // still advances on each observed anniversary.
  if (birthday.year === undefined && person.age !== undefined && previousClock) {
    const before = civilDate(previousClock);
    const after = civilDate(worldClock);
    person.age += after.year - before.year + Number(beforeBirthday(before, birthday)) - Number(beforeBirthday(after, birthday));
  }
  person.birthDate = withBirthYear(birthday, person.age, worldClock);
  const age = birthAge(person.birthDate, worldClock);
  requireData(age === undefined || age >= 0, 'BIRTH_DATE', '出生日期不能晚于当前游戏日期');
  if (age !== undefined) person.age = age;
}

export function correctBirthday(person: Person, birthday: BirthDate, worldClock: string) {
  const previousAge = personAge(person, worldClock);
  const next = withBirthYear(birthday, previousAge, worldClock);
  const age = birthAge(next, worldClock);
  const valid = age === undefined || (age >= 0 && (previousAge === undefined || Math.abs(age - previousAge) <= 1));
  // One year accommodates the same birthday's correction across the current date.
  requireData(valid, 'BIRTH_DATE', '生日更正须在当前游戏日期以内，且不能把已知年龄改动超过一岁');
  person.birthDate = next;
  if (age !== undefined) person.age = age;
}

/** In non-leap years February 29 is observed on March 1. */
export function daysUntilBirthday(birthday: BirthDate, worldClock: string): number {
  const { year, month, day } = civilDate(worldClock);
  const today = utcDate(year, month, day).getTime();
  const anniversary = utcDate(year, birthday.month, birthday.day).getTime();
  return ((anniversary >= today ? anniversary : utcDate(year + 1, birthday.month, birthday.day).getTime()) - today) / dayMs;
}

export function formatBirthDate(birthday: BirthDate) {
  return `${birthday.year === undefined ? '' : birthday.year + '年'}${birthday.month}月${birthday.day}日`;
}
