import { cnCitySource } from './cnCitySource';
import { specialAdministrativeRegions } from './specialAdministrativeRegions';
import { taiwanCountiesAndCities, taiwanRegion, taiwanSearchText } from './taiwanCountiesAndCities';

/** 自定义开局城市的稳定身份：`cn-` 加六位目录代码。显示名可能重名，代码不会。 */
export const customCityIdPattern = /^cn-\d{6}$/u;
export type CnCityLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export const cnCityLevelName = ['直辖市', '地级市', '县级市', '特别行政区', '直辖市', '市', '县'] as const;
const taiwanLevels = { municipality: 4, city: 5, county: 6 } as const;
export interface CnCity {
  id: string;
  code: string;
  name: string;
  province: string;
  level: CnCityLevel;
  /** 县级市所属的地级行政区（「省直辖」表示省直管），其他级别为空。 */
  parent?: string;
}

let parsed: { cities: readonly CnCity[]; byId: ReadonlyMap<string, CnCity>; provinces: readonly string[] } | undefined;
function catalog() {
  if (parsed) return parsed;
  const cities: CnCity[] = [];
  for (const [province, encoded] of cnCitySource)
    for (const item of encoded.split(';')) {
      const [code, name, level, parent] = item.split('|');
      cities.push({ id: `cn-${code}`, code, name, province, level: Number(level) as CnCityLevel, ...(parent ? { parent } : {}) });
    }
  for (const { code, name } of specialAdministrativeRegions)
    cities.push({ id: `cn-${code}`, code, name, province: name, level: 3 });
  for (const [countyCode, name, kind] of taiwanCountiesAndCities) {
    // 9 字头是游戏目录的独立号段，后五位完整保留县市代码（含前导零）。
    const code = `9${countyCode}`;
    cities.push({ id: `cn-${code}`, code, name, province: taiwanRegion, level: taiwanLevels[kind] });
  }
  parsed = { cities, byId: new Map(cities.map(city => [city.id, city])),
    provinces: [...cnCitySource.map(([province]) => province), ...specialAdministrativeRegions.map(region => region.name), taiwanRegion] };
  return parsed;
}

export const cnProvinces = () => catalog().provinces;
export const cnCitiesIn = (province: string) => catalog().cities.filter(city => city.province === province);
export const findCnCity = (id: string | null | undefined) => id ? catalog().byId.get(id) : undefined;

/** 存档里保存的地区文字：地级市写省份，县级市写「省份 · 上级」，直辖市写「直辖市」。 */
export function cnCityRegion(city: CnCity) {
  if (city.province === taiwanRegion) return `${city.province} · ${cnCityLevelName[city.level]}`;
  if (city.level === 0 || city.level === 3) return cnCityLevelName[city.level];
  return city.level === 2 && city.parent ? `${city.province} · ${city.parent}` : city.province;
}

/** 搜城市名或省份名。城市名开头匹配优先，其次是包含；输入省份名时列出该省全部城市。 */
export function searchCnCities(query: string, limit = 40): CnCity[] {
  const raw = query.trim();
  const text = raw.replace(/(?:特别行政区|自治区|省|市)$/u, '');
  if (!text) return [];
  const { cities } = catalog();
  const taiwanText = taiwanSearchText(raw.replace(/(?:地区|地區|省)$/u, ''));
  const starts: CnCity[] = [], contains: CnCity[] = [], province: CnCity[] = [];
  for (const city of cities) {
    const taiwan = city.province === taiwanRegion;
    const name = taiwan ? taiwanSearchText(city.name) : city.name;
    const needle = taiwan ? taiwanText : text;
    if (name.startsWith(needle)) starts.push(city);
    else if (name.includes(needle)) contains.push(city);
    else if (city.province === needle) province.push(city);
  }
  return [...starts, ...contains, ...province].slice(0, limit);
}
