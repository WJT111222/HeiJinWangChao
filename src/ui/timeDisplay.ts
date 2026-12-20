import { calendarClock, localCalendar, offsetOf } from '../domain/localTime';

export function gameCalendar(time: string, timeZone?: string) {
  return localCalendar(calendarClock(time, timeZone));
}

// Keep the compact +08 domestic layout. Distinguish other offsets, including both sides of a DST fold.
export function offsetLabel(time: string, timeZone?: string) {
  const offset = offsetOf(calendarClock(time, timeZone));
  return offset === '+08:00' ? '' : ' UTC' + offset;
}

export function dateTime(time: string, timeZone?: string) {
  const { year, month, day, hour, minute } = gameCalendar(time, timeZone);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}/${pad(month)}/${pad(day)} ${pad(hour)}:${pad(minute)}${offsetLabel(time, timeZone)}`;
}
