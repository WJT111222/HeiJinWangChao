import { expect, it } from 'vitest';
import { HistoryTimeSchema, historyBounds, historyTimeKey, historyTimeLabel, historyYear } from '../domain/history/time';
import type { HistoryTime } from '../domain/history/time';
import { historyProjection } from '../domain/history/projection';
import { chronicle, historyEntry } from './fixtures/historyV2';
const entry = (id: string, time: HistoryTime) => historyEntry(id, chronicle(id, time));

it('所有类别先统一排序，后补2021年令2022年主角节点同步后移', () => {
  const a = entry('a', { precision: 'year', year: 2020 }), b = entry('b', { precision: 'year', year: 2022 });
  const c = entry('c', { precision: 'year', year: 2021 });
  c.chronicle = { ...c.chronicle!, category: 'world', scope: 'region', scopeText: '社区', basis: 'historical_event', endTime: { precision: 'year', year: 2021 } };
  expect(historyProjection([b, a]).slots.map(x => x.entries[0].id)).toEqual(['a', 'b']);
  expect(historyProjection([b, c, a]).slots.map(x => x.entries[0].id)).toEqual(['a', 'c', 'b']);
});
it('月、季、年各自排在对应精确记录之后；冬季不跨年', () => {
  const data: [string, HistoryTime][] = [
    ['jan', { precision: 'day', date: '2021-01-02' }],
    ['may-day', { precision: 'day', date: '2021-05-31' }], ['may', { precision: 'month', year: 2021, month: 5 }],
    ['spring', { precision: 'season', year: 2021, season: 'spring' }],
    ['aug', { precision: 'month', year: 2021, month: 8 }], ['summer', { precision: 'season', year: 2021, season: 'summer' }],
    ['nov', { precision: 'month', year: 2021, month: 11 }], ['autumn', { precision: 'season', year: 2021, season: 'autumn' }],
    ['dec-time', { precision: 'instant', at: '2021-12-31T23:59:59+08:00' }], ['dec-day', { precision: 'day', date: '2021-12-31' }],
    ['dec', { precision: 'month', year: 2021, month: 12 }], ['winter', { precision: 'season', year: 2021, season: 'winter', text: '那年冬天' }],
    ['year', { precision: 'year', year: 2021 }], ['next', { precision: 'day', date: '2022-01-01' }], ['unknown', { precision: 'unknown', text: '大学时期' }],
  ];
  const records = [...data].reverse().map(([id, time]) => entry(id, time)), before = structuredClone(records);
  const projected = historyProjection(records);
  expect(projected.slots.map(s => s.entries[0].id)).toEqual(data.map(([id]) => id));
  expect(projected.slots.find(s => s.entries[0].id === 'winter')).toMatchObject({ year: 2021 });
  expect(projected.slots.find(s => s.entries[0].id === 'winter')?.label).not.toContain('2022');
  expect(records).toEqual(before); expect(records.find(r => r.id === 'winter')?.occurredAt).toBeUndefined();
});
it('同一实际时刻跨时区表示共用槽位、保留独立人物与世界节点', () => {
  const a = entry('a', { precision: 'instant', at: '2021-06-02T08:00:00+08:00' });
  const b = entry('b', { precision: 'instant', at: '2021-06-02T00:00:00Z' });
  const c = entry('c', { precision: 'instant', at: '2021-06-02T09:00:00+08:00' });
  const slots = historyProjection([c,b,a]).slots;
  expect(slots).toHaveLength(2); expect(slots[0].entries.map(e => e.id)).toEqual(['a','b']);
});
it('未知日期不声称同时发生；旧史料不自动升级', () => {
  const a = entry('a', { precision: 'unknown', text: '青年时期' }), b = entry('b', { precision: 'unknown', text: '童年' });
  const old = { ...entry('legacy', { precision: 'year', year: 2021 }), chronicle: undefined };
  const result = historyProjection([a,b,old]); expect(result.slots).toHaveLength(2); expect(result.records).toEqual([old]);
});
it('时间范围以结束精度的尾部定位，保留完整起止精度且不制造日期', () => {
  const time: HistoryTime = { precision: 'range', from: { precision: 'year', year: 2020 }, to: { precision: 'month', year: 2021, month: 5 }, text: '建设期间' };
  const data = [entry('range', time), entry('may', { precision: 'month', year: 2021, month: 5 }), entry('june', { precision: 'day', date: '2021-06-01' })];
  expect(historyProjection(data).slots.map(s=>s.entries[0].id)).toEqual(['may','range','june']);
  expect(historyTimeLabel(time)).toContain('建设期间'); expect(time.from.precision).toBe('year');
});
it.each([
  { precision: 'day', date: '2021-02-29' }, { precision: 'month', year: 2021, month: 13 },
  { precision: 'year', year: 0 }, { precision: 'season', year: 2021, season: 'rainy' },
  { precision: 'unknown' }, { precision: 'instant', at: '2021-01-01' },
])('非法历法或结构拒绝：%j', raw => expect(HistoryTimeSchema.safeParse(raw).success).toBe(false));
it('冬季比较区间仅在当年12月，标签和原始数据不隐含真实日期', () => {
  const time: HistoryTime = { precision: 'season', year: 2021, season: 'winter' };
  const before = structuredClone(time);
  expect(historyTimeKey(time)).toBe('season:2021:winter');
  expect(historyBounds(time)).toEqual({ earliest: Date.parse('2021-12-01T00:00:00+08:00'), latest: Date.parse('2021-12-31T23:59:59.999+08:00') });
  expect(historyTimeLabel(time)).toBe('2021年冬季（日期未详）');
  expect(time).toEqual(before);
});
it.each([
  ['spring', '2021-03-01', '2021-05-31'], ['summer', '2021-06-01', '2021-08-31'],
  ['autumn', '2021-09-01', '2021-11-30'], ['winter', '2021-12-01', '2021-12-31'],
] as const)('%s的比较区间包含整季，而不是显示尾部或全年', (season, first, last) => {
  const time: HistoryTime = { precision: 'season', year: 2021, season };
  expect(historyBounds(time)).toEqual({ earliest: Date.parse(`${first}T00:00:00+08:00`), latest: Date.parse(`${last}T23:59:59.999+08:00`) });
});
it.each([[2020, 29], [2021, 28], [2000, 29], [1900, 28]] as const)('%i年二月比较区间遵守闰年规则', (year, last) => {
  expect(historyBounds({ precision: 'month', year, month: 2 })).toEqual({
    earliest: Date.parse(`${year}-02-01T00:00:00+08:00`), latest: Date.parse(`${year}-02-${last}T23:59:59.999+08:00`),
  });
});
it('万条混合类别仅按同一排序、相同输入顺序变化不影响结果', () => {
  const rows = Array.from({length:10000},(_,i)=>entry(`h-${i}`,{precision:'day',date:`2021-${String(i%12+1).padStart(2,'0')}-${String(i%28+1).padStart(2,'0')}`}));
  const a=historyProjection(rows), b=historyProjection([...rows].reverse());
  expect(a.slots.map(s=>s.entries.map(e=>e.id))).toEqual(b.slots.map(s=>s.entries.map(e=>e.id)));
  expect(a.slots.flatMap(s=>s.entries)).toHaveLength(10000);
});
it('未知日期不混合不同事实，同一重大事实的双视角仍共享待考位置',()=>{
 const a=entry('a',{precision:'unknown',text:'年代未详'}),b=entry('b',{precision:'unknown',text:'年代未详'});
 b.chronicle={...a.chronicle!,category:'world',scope:'world',scopeText:'各地',basis:'historical_event',endTime:{precision:'unknown',text:'结束年份待考'}};
 const unrelated=entry('c',{precision:'unknown',text:'年代未详'});
 const slots=historyProjection([a,b,unrelated]).slots;
 expect(slots).toHaveLength(2);expect(slots[0].entries.map(e=>e.id)).toEqual(['a','b']);
});

it('精确纪事与普通史料按实际发生时刻排序，保留当地钟面、原偏移和重复小时', () => {
  const times = [
    ['fall-first', '2026-11-01T01:30:00-07:00', '2026年11月1日 01:30 UTC-07:00'],
    ['fall-second', '2026-11-01T01:30:00-08:00', '2026年11月1日 01:30 UTC-08:00'],
    ['beijing', '2026-12-20T14:00:00+08:00', '2026年12月20日 14:00 UTC+08:00'],
    ['la', '2026-12-20T10:00:00-08:00', '2026年12月20日 10:00 UTC-08:00'],
    ['year-end', '2026-12-31T23:59:59.975-08:00', '2026年12月31日 23:59:59.975 UTC-08:00'],
  ];
  const sources = times.map(([id, at]) => entry(id, { precision: 'instant', at })).reverse();
  const records = times.map(([id, occurredAt]) => ({ ...historyEntry(id), chronicle: undefined, occurredAt })).reverse();
  const before = structuredClone(sources);
  const result = historyProjection(sources);
  expect(result.slots.map(slot => slot.label)).toEqual(times.map(row => row[2]));
  expect(result.slots.at(-1)?.year).toBe(2026);
  expect(historyProjection(records).records.map(row => row.id)).toEqual(times.map(([id]) => id));
  expect(sources).toEqual(before);
});

it('区间两端各用当时偏移，同一瞬间的不同表示仍同组', () => {
  const time: HistoryTime = { precision: 'range',
    from: { precision: 'instant', at: '2026-12-20T14:00:00+08:00' },
    to: { precision: 'instant', at: '2026-12-20T10:00:00-08:00' } };
  expect(historyTimeLabel(time)).toBe('2026年12月20日 14:00 UTC+08:00 — 2026年12月20日 10:00 UTC-08:00');
  expect(historyTimeKey(time)).toBe(historyTimeKey({ ...time, to: { precision: 'instant', at: '2026-12-20T18:00:00Z' } }));
});

it('二期 Z 沿用旧日历的钟面、跨年筛选和模糊归档位置，同一瞬间的显式 UTC 仍用自身年份', () => {
  const legacy = { precision: 'instant', at: '2021-12-31T16:30:00.125Z' } as const;
  const utc = { precision: 'instant', at: '2021-12-31T16:30:00.125+00:00' } as const;
  const range = { precision: 'range', from: { precision: 'year', year: 2021 }, to: legacy } as const;
  const entries = [entry('a', legacy), entry('b', utc), entry('c', { precision: 'instant', at: '2022-01-01T00:30:00.125+08:00' }),
    entry('range', range), entry('year', range.from), entry('day', { precision: 'day', date: '2022-01-01' })];
  const before = structuredClone(entries);
  const { slots } = historyProjection(entries);
  expect(slots.map(slot => slot.entries.map(row => row.id))).toEqual([['year'], ['a', 'b', 'c'], ['range'], ['day']]);
  expect(slots[1]).toMatchObject({ year: 2022, label: '2022年1月1日 00:30:00.125 UTC+08:00' });
  expect(slots[2].label).toContain(slots[1].label);
  expect(slots[2].year).toBe(2022);
  expect(historyTimeLabel(utc)).toBe('2021年12月31日 16:30:00.125 UTC+00:00');
  expect(historyYear(utc)).toBe(2021);
  expect(historyTimeLabel({ precision: 'instant', at: '2026-10-18T00:00:00Z' })).toBe('2026年10月18日 08:00 UTC+08:00');
  expect(entries).toEqual(before);
});

it.each([
  ['2026-05-18T16:00:00Z', '2026年5月19日 00:00 UTC+08:00'],
  ['2024-02-29T16:00:00Z', '2024年3月1日 00:00 UTC+08:00'],
  ['1988-07-01T15:30:00Z', '1988年7月1日 23:30 UTC+08:00'],
])('旧纪事 %s 按固定东八区展示日期，保留原始时刻键', (at, expected) => {
  const point = { precision: 'instant', at } as const;
  expect(historyProjection([entry('legacy', point)]).slots[0]).toMatchObject({
    key: 'instant:' + Date.parse(at), label: expected, year: Number(expected.slice(0, 4)),
  });
});
