import { calendarClock, localCalendar, offsetOf, worldCalendarClock } from '../domain/localTime';

// A record on its own retains its offset. World clocks and scenes pass the
// save's timeZone explicitly, including undefined for a pre-local-time save.
type ClockBasis = [] | [timeZone: string | undefined];
function displayClock(time: string, basis: ClockBasis) {
  return basis.length ? worldCalendarClock(time, basis[0]) : calendarClock(time);
}

export function gameCalendar(time: string, ...basis: ClockBasis) {
  return localCalendar(displayClock(time, basis));
}

// Keep the compact +08 domestic layout. Distinguish other offsets, including both sides of a DST fold.
export function offsetLabel(time: string, ...basis: ClockBasis) {
  const offset = offsetOf(displayClock(time, basis));
  return offset === '+08:00' ? '' : ' UTC' + offset;
}

export function dateTime(time: string, ...basis: ClockBasis) {
  const { year, month, day, hour, minute } = gameCalendar(time, ...basis);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}/${pad(month)}/${pad(day)} ${pad(hour)}:${pad(minute)}${offsetLabel(time, ...basis)}`;
}
