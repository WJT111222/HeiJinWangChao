import { describe, expect, it } from 'vitest';
import { calendarClock, formatInstant, isSupportedTimeZone, localCalendar, matchesTimeZone, offsetOf } from '../domain/localTime';
import { timePreflight } from '../domain/timePreflight';
import { timeState } from './fixtures/time';

const hour = 3_600_000;
const ny = 'America/New_York';
const plan = (worldClock: string, action: string, timeZone = ny) =>
  timePreflight({ ...timeState(), worldClock, timeZone }, action);

describe('当地钟面、保存偏移与 IANA 规则', () => {
  it('北京至洛杉矶再返回，钟面回拨四小时，往返各实际经过十二小时', () => {
    const start = '2026-12-20T14:00:00+08:00';
    const arrival = formatInstant(Date.parse(start) + 12 * hour, 'America/Los_Angeles');
    expect(arrival).toBe('2026-12-20T10:00:00-08:00');
    expect(Date.parse(arrival) - Date.parse(start)).toBe(12 * hour);
    expect(formatInstant(Date.parse(arrival) + 12 * hour, 'Asia/Shanghai')).toBe('2026-12-21T14:00:00+08:00');
  });

  it.each([
    ['UTC', '2026-12-31T10:00:00.125+00:00', '星期四'],
    ['Europe/London', '2026-12-31T10:00:00.125+00:00', '星期四'],
    ['America/St_Johns', '2026-12-31T06:30:00.125-03:30', '星期四'],
    ['Asia/Kolkata', '2026-12-31T15:30:00.125+05:30', '星期四'],
    ['Asia/Kathmandu', '2026-12-31T15:45:00.125+05:45', '星期四'],
    ['Asia/Tokyo', '2026-12-31T19:00:00.125+09:00', '星期四'],
    ['Australia/Sydney', '2026-12-31T21:00:00.125+11:00', '星期四'],
    ['Pacific/Chatham', '2026-12-31T23:45:00.125+13:45', '星期四'],
    ['Pacific/Kiritimati', '2027-01-01T00:00:00.125+14:00', '星期五'],
    ['Pacific/Honolulu', '2026-12-31T00:00:00.125-10:00', '星期四'],
  ])('同一时刻在 %s 的实际日期、当地星期与毫秒往返', (zone, expected, weekday) => {
    const instant = Date.parse('2026-12-31T10:00:00.125Z');
    expect(isSupportedTimeZone(zone)).toBe(true);
    const clock = formatInstant(instant, zone);
    expect(clock).toBe(expected);
    expect(Date.parse(clock)).toBe(instant);
    expect(matchesTimeZone(clock, zone)).toBe(true);
    expect(localCalendar(clock).weekday).toBe(weekday);
    expect(offsetOf(clock)).toBe(expected.slice(-6));
  });

  it('旧档 Z 按固定东八区读日历，明确 UTC 的新钟面不受影响，历史偏移永不重算', () => {
    const z = '1988-07-02T15:30:00Z', saved = '1988-07-02T23:30:00+08:00';
    expect(offsetOf(z)).toBe('+00:00');
    expect(matchesTimeZone(z, 'UTC')).toBe(true);
    expect(calendarClock(z, 'UTC')).toBe(z);
    expect(calendarClock(z)).toBe(saved);
    expect(calendarClock(saved, 'America/Los_Angeles')).toBe(saved);
    expect(localCalendar(saved)).toEqual({ year: 1988, month: 7, day: 2, weekday: '星期六', hour: 23, minute: 30, second: 0 });
    expect(matchesTimeZone(saved, 'Asia/Shanghai')).toBe(false);
    expect(formatInstant(Date.parse(saved), 'Asia/Shanghai')).toBe('1988-07-03T00:30:00+09:00');
    expect(timePreflight({ ...timeState(), worldClock: z }, '等待一小时').targetAt).toBe('1988-07-03T00:30:00+08:00');
  });

  it.each(['Invalid/City', '', '+05:45', 'CST'])('时区 %s 无法确认时不回退到设备或开局时区', zone => {
    const clock = '2026-12-20T10:00:00-08:00';
    expect(isSupportedTimeZone(zone)).toBe(false);
    expect(matchesTimeZone(clock, zone)).toBe(false);
    expect(() => formatInstant(Date.parse(clock), zone)).toThrow(expect.objectContaining({ code: 'TIME_ZONE' }));
    expect(plan(clock, '等一小时', zone).resolution).toBe('unknown');
  });

  it('拒绝不合法日期、无偏移时刻与不能表示的历史秒级偏移', () => {
    for (const time of ['2026-02-29T12:34:56-05:00', '2026-03-05T12:34:56', '2026-03-05T24:00:00-05:00']) {
      expect(matchesTimeZone(time, ny)).toBe(false);
      expect(() => localCalendar(time)).toThrow();
    }
    expect(matchesTimeZone('1890-01-01T12:00:00+05:41', 'Asia/Kathmandu')).toBe(false);
    expect(() => formatInstant(Date.parse('1890-01-01T00:00:00Z'), 'Asia/Kathmandu')).toThrow('时区');
    expect(() => formatInstant(NaN, 'UTC')).toThrow('时区');
  });
});

describe('时间预检分别处理当地日历和实际经过时间', () => {
  it.each([
    ['2026-03-07T08:00:00-05:00', '2026-03-08T08:00:00-04:00', '2026-03-08T09:00:00-04:00', 23],
    ['2026-10-31T08:00:00-04:00', '2026-11-01T08:00:00-05:00', '2026-11-01T07:00:00-05:00', 25],
  ] as const)('%s 等到明早八点与等二十四小时', (start, tomorrow, later, elapsed) => {
    expect(plan(start, '睡到明早8点').targetAt).toBe(tomorrow);
    expect(Date.parse(tomorrow) - Date.parse(start)).toBe(elapsed * hour);
    expect(plan(start, '等待二十四小时').targetAt).toBe(later);
    expect(plan(start, '睡到次日早上').endWindow).toEqual({
      from: tomorrow.replace('T08:', 'T06:'), to: tomorrow.replace('T08:', 'T12:'),
    });
  });

  it('春季缺口无法通过任一偏移补齐，实际经过一小时可以跨越缺口', () => {
    const start = '2026-03-08T01:30:00-05:00';
    for (const offset of ['-05:00', '-04:00']) {
      const missing = '2026-03-08T02:30:00' + offset;
      expect(matchesTimeZone(missing, ny)).toBe(false);
      expect(plan(start, '等到' + missing).resolution).toBe('unknown');
    }
    expect(plan(start, '等到2:30').resolution).toBe('unknown');
    expect(plan(start, '等到2026年3月8日02:30').resolution).toBe('unknown');
    expect(plan(start, '等待一小时').targetAt).toBe('2026-03-08T03:30:00-04:00');
  });

  it('秋季两次 01:30 相差一小时，显式偏移消除歧义', () => {
    const start = '2026-11-01T00:30:00-04:00';
    const first = '2026-11-01T01:30:00-04:00', second = '2026-11-01T01:30:00-05:00';
    expect(plan(start, '等到1:30').resolution).toBe('unknown');
    expect(plan(start, '等到2026-11-01 01:30').resolution).toBe('unknown');
    for (const target of [first, second]) {
      expect(matchesTimeZone(target, ny)).toBe(true);
      expect(plan(start, '等到' + target).targetAt).toBe(target);
    }
    expect(plan(first, '等待一小时').targetAt).toBe(second);
    expect(plan(second, '等到' + first).resolution).toBe('unknown');
  });

  it('同一小时回拨后的事件按真实先后排序，不改事件及存档', () => {
    const state = { ...timeState(true), worldClock: '2026-11-01T01:40:00-04:00', timeZone: ny };
    state.events.visitor.startAt = '2026-11-01T01:50:00-04:00';
    state.events.other = { ...state.events.visitor, id: 'other', startAt: '2026-11-01T01:05:00-05:00' };
    const before = structuredClone(state);
    expect(timePreflight(state, '等待半小时').candidates.map(event => event.id)).toEqual(['visitor', 'other']);
    expect(state).toEqual(before);
  });

  it('豪勋爵岛的半小时夏令时跳变与萨摩亚被跳过的整日', () => {
    const zone = 'Australia/Lord_Howe';
    expect(plan('2026-04-05T01:20:00+11:00', '等到1:45', zone).resolution).toBe('unknown');
    expect(plan('2026-04-05T01:45:00+11:00', '等半小时', zone).targetAt).toBe('2026-04-05T01:45:00+10:30');
    expect(plan('2026-10-04T01:40:00+10:30', '等到2:10', zone).resolution).toBe('unknown');
    const apia = '2011-12-29T08:00:00-10:00';
    expect(plan(apia, '等到明早8点', 'Pacific/Apia').resolution).toBe('unknown');
    expect(plan(apia, '等24小时', 'Pacific/Apia').targetAt).toBe('2011-12-31T08:00:00+14:00');
  });

  it.each([
    ['2026-02-08T20:00:00-05:00', ny, '2026-03-08T00:00:00-05:00', '2026-03-08T23:59:59.999-04:00'],
    ['2026-10-01T08:00:00-04:00', ny, '2026-11-01T00:00:00-04:00', '2026-11-01T23:59:59.999-05:00'],
    ['2028-01-31T23:15:00-05:00', ny, '2028-02-29T00:00:00-05:00', '2028-02-29T23:59:59.999-05:00'],
    ['0099-12-31T01:00:00Z', 'UTC', '0100-01-31T00:00:00+00:00', '0100-01-31T23:59:59.999+00:00'],
  ])('%s 的一个月后按目标日分别确定首尾偏移', (start, zone, from, to) => {
    expect(plan(start, '跳过一个月', zone).endWindow).toEqual({ from, to });
  });
});
