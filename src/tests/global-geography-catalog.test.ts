import { readFile } from 'node:fs/promises';
import { afterEach, expect, it, vi } from 'vitest';
import * as compression from '../compat/inflate';
import { confirmManualCity, InternationalCitySchema } from '../domain/cities/international';
import { customCitySeed, openingCityContext, openingCityScope } from '../domain/openingCity';
import { InternationalCatalog } from '../services/geography/catalog';

function deployedCatalog() {
  vi.stubGlobal('fetch', async (path: string) =>
    new Response(await readFile('public' + new URL(path, 'https://localhost').pathname)));
  return new InternationalCatalog();
}

afterEach(() => { vi.unstubAllGlobals(); });

it('目录原始时区按地区分片及稳定 ID 读取，不使用同名城市或存档覆盖值', async () => {
  const catalog = deployedCatalog();
  const signal = new AbortController().signal;
  const reads = vi.spyOn(globalThis, 'fetch');
  for (const [id, country, division, zone] of [
    ['5391959', 'US', 'CA', 'America/Los_Angeles'], ['5128581', 'US', 'NY', 'America/New_York'],
    ['1850147', 'JP', '40', 'Asia/Tokyo'], ['2643743', 'GB', 'ENG', 'Europe/London'],
  ]) {
    await expect(catalog.defaultTimeZone('geo-gn-' + id, country, division, signal)).resolves.toBe(zone);
  }
  const calls = reads.mock.calls.length;
  expect(calls).toBeLessThanOrEqual(9); // manifest and at most two matching pages per region in this edition
  await expect(catalog.defaultTimeZone('geo-gn-5391959', 'US', 'CA', signal)).resolves.toBe('America/Los_Angeles');
  expect(reads.mock.calls).toHaveLength(calls);
  await expect(catalog.defaultTimeZone('geo-gn-5391959', 'JP', '40', signal)).resolves.toBeUndefined();
  await expect(catalog.defaultTimeZone('geo-gn-999999999', 'US', 'CA', signal)).resolves.toBeUndefined();
  reads.mockRestore();
});

it('目录行缺少时区时保持未知，加载失败不会推测默认值', async () => {
  const catalog = deployedCatalog();
  const signal = new AbortController().signal;
  await catalog.countries();
  const row = [6691831, 'Vatican City', null, null, null, []];
  const decoder = vi.spyOn(compression, 'inflateBounded').mockResolvedValueOnce(new TextEncoder().encode(JSON.stringify([row])));
  try {
    await expect(catalog.defaultTimeZone('geo-gn-6691831', 'VA', undefined, signal)).resolves.toBeUndefined();
    expect((await catalog.search({ countryCode: 'VA' })).items[0].geography.timeZone).toBeUndefined();
  } finally { decoder.mockRestore(); }
  vi.stubGlobal('fetch', async () => new Response(null, { status: 503 }));
  await expect(new InternationalCatalog().defaultTimeZone('geo-gn-5391959', 'US', 'CA', signal)).rejects.toThrow(/暂时无法读取/);
});

it('真实分片覆盖七个上游洲代码，国内范围只有原目录入口', async () => {
  const catalog = deployedCatalog();
  const countries = await catalog.countries();
  expect(countries).toHaveLength(242);
  expect([...new Set(countries.map(row => row.continent))].sort()).toEqual(['AF', 'AN', 'AS', 'EU', 'NA', 'OC', 'SA']);
  for (const code of ['CN', 'HK', 'MO', 'TW']) {
    expect(countries.some(country => country.code === code)).toBe(false);
    expect((await catalog.search({ countryCode: code })).items).toEqual([]);
  }
  expect((await catalog.countries('梵蒂岡', 'EU')).map(region => region.code)).toEqual(['VA']);
  expect(await catalog.divisions('VA')).toEqual([]);
  const { items, hasMore } = await catalog.search({ countryCode: 'VA' });
  expect(hasMore).toBe(false);
  expect(items[0]).toMatchObject({ id: 'geo-gn-6691831', name: 'Vatican City', region: 'Vatican' });
  expect(items[0].geography).not.toHaveProperty('admin1');
});

it.each([
  ['DE', 'München', 2867714], ['DE', '慕尼黑', 2867714], ['BR', '聖保羅', 3448439],
  ['BR', '圣保罗', 3448439], ['BR', ' SÃO-Paulo ', 3448439], ['JP', '東 京', 1850147],
  ['NZ', 'AUCKLAND', 2193733], ['KE', 'Nairobi', 184745], ['GS', 'Grytviken', 3426466],
] as const)('按 %s 地区和已有名称 %s 找到同一稳定身份', async (countryCode, query, id) => {
  const { items } = await deployedCatalog().search({ countryCode, query });
  const city = items.find(item => item.id === 'geo-gn-' + id);
  expect(InternationalCitySchema.parse(city)).toMatchObject({ geography: {
    country: { code: countryCode }, source: 'geonames', dataVersion: '3.0.2',
  } });
});

it('同名聚落按地区区分，别名不挤占分页名额，重叠的行政区跨页仍按真实分片偏移读取', async () => {
  const catalog = deployedCatalog();
  const { items } = await catalog.search({ query: 'Sydney' });
  expect(items.filter(city => city.name === 'Sydney').map(city => [city.geography.country.code, city.id]))
    .toEqual(expect.arrayContaining([['AU', 'geo-gn-2147714'], ['CA', 'geo-gn-6354908']]));
  const filter = { countryCode: 'US', admin1Code: 'CA' };
  const pages = await catalog.search({ ...filter, offset: 990, limit: 30 });
  expect(pages.items).toHaveLength(30);
  expect(pages.items.every(city => city.geography.admin1?.name === 'California')).toBe(true);
  const prefix = { ...filter, query: 'San' };
  const first = await catalog.search({ ...prefix, limit: 10 });
  const next = await catalog.search({ ...prefix, offset: 10, limit: 10 });
  const both = await catalog.search(prefix);
  expect(both.items).toEqual([...first.items, ...next.items]);
  expect(new Set(both.items.map(city => city.id)).size).toBe(20);
  expect(both.hasMore).toBe(true);
  await expect(catalog.search({ offset: -1 })).rejects.toThrow(RangeError);
  await expect(catalog.search({ limit: 0 })).rejects.toThrow(RangeError);
  expect((await catalog.search({ query: '…' })).items).toEqual([]);
});

it('最长主名称和东京的实际地理快照可脱离索引，模型材料仅保留展示字段', async () => {
  const catalog = deployedCatalog();
  const long = await catalog.search({ countryCode: 'PH', query: 'Pamayanang University' });
  const city = InternationalCitySchema.parse(long.items[0]);
  expect(city.name).toHaveLength(79);
  const { items, aliases } = await catalog.search({ countryCode: 'JP', query: '东京' });
  const index = items.findIndex(item => item.id === 'geo-gn-1850147');
  const { id, ...profile } = items[index];
  expect(aliases[index]).toContain('東京');
  expect(profile.geography).toMatchObject({ coordinates: { latitude: 35.6895, longitude: 139.69171 }, timeZone: 'Asia/Tokyo' });
  const state = { openingCityId: id, openingCityProfile: profile };
  expect(openingCityContext(state)).toStrictEqual({ name: 'Tokyo', region: profile.region, source: '玩家自选城市' });
  expect(openingCityScope(state)).toBe('international');
  expect(openingCityScope({ openingCityId: 'shanghai' })).toBe('china');
  expect(openingCityScope({ openingCityId: 'cn-320500', openingCityProfile: { name: '苏州', region: '江苏' } })).toBe('china');
  expect(openingCityScope({ openingCityId: null })).toBeUndefined();
  expect(customCitySeed(id)).toBe(1801910292);
  expect(customCitySeed('geo-gn-3451190')).toBe(1344017825);
  expect(customCitySeed('cn-320500')).toBe(320500);
});

it('手填同名地点须各自确认，缺项保持未知，不猜测坐标、时区、币种或目录身份', () => {
  const entry = { country: { code: 'JP', name: 'Japan' }, name: 'Tokyo', localName: '東京' };
  const city = confirmManualCity(entry);
  expect(city.id).toMatch(/^geo-local-/);
  expect(city.id).not.toBe(confirmManualCity(entry).id);
  const previous = { ...entry, coordinates: { latitude: 57.813, longitude: -21.113 } };
  expect(confirmManualCity(previous).geography).not.toHaveProperty('coordinates');
  expect(confirmManualCity({ country: { code: 'AQ', name: 'Antarctica' }, name: 'McMurdo Station' })
    .geography.country.code).toBe('AQ');
  expect(city.geography).toStrictEqual({ country: entry.country, localName: '東京', source: 'manual', dataVersion: '1' });
  expect(InternationalCitySchema.parse(JSON.parse(JSON.stringify(city)))).toStrictEqual(city);
  expect(() => confirmManualCity({ ...entry, timeZone: 'Unknown/Zone' })).toThrow();
  for (const name of ['', ' ', '失效\uFFFD名', '城'.repeat(257)]) {
    expect(() => confirmManualCity({ ...entry, name })).toThrow();
  }
  for (const code of ['CN', 'TW', 'HK', 'MO', 'ZZ', 'XX']) {
    expect(() => confirmManualCity({ ...entry, country: { code, name: '国内' } })).toThrow();
  }
});
