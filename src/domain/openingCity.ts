import { z } from 'zod';
import type { GameState } from './state';
import { customCityIdPattern, findCnCity } from './cities/catalog';
import { internationalProfileFields, isInternationalCityId } from './cities/international';
import { internationalCurrencyWindows } from './cities/currency';
import { specialAdministrativeRegions } from './cities/specialAdministrativeRegions';
import { taiwanRegion } from './cities/taiwanCountiesAndCities';
import { builtInCurrencies, sameDefinition, taiwanDollar, type Currency } from './economy/money';

/**
 * 官方开局城市。键是存档身份（openingCityId），key 是美术资源键；二者都不能改名。
 * code 是统计用区划代码，用于把自定义城市目录里的同一座城市映射回官方身份。
 * intro 是官方城市介绍，随版本提供，进入生成上下文；不写进存档。
 * english 后半与 label 首项是城市别称，只用于界面展示，不进入生成上下文。
 * 长沙「夜城」是黑金王朝采用的游戏化别称，不代表现实中的正式别称。
 */
export const openingCities = {
  chongqing: { key: 'cq', name: '重庆', english: 'CHONGQING · 山城', code: '500000', region: '直辖市', label: '山城 · 江岸与街巷',
    intro: '长江与嘉陵江交汇，山地街区、跨江交通与立体城市空间交织。制造业、商贸与社区生活相邻，出行距离不能只看地图上的直线。' },
  shanghai: { key: 'sh', name: '上海', english: 'SHANGHAI · 魔都', code: '310000', region: '直辖市', label: '海派 · 街区与都市',
    intro: '金融、航运与专业服务汇集，老街区和新商务区共存。轨道交通连接广阔城区，住房、通勤与职场节奏构成日常生活的重要背景。' },
  harbin: { key: 'hrb', name: '哈尔滨', english: 'HARBIN · 冰城', code: '230100', region: '黑龙江', label: '北国 · 工业与生活',
    intro: '松花江畔的东北城市，拥有工业和高校基础，街区建筑保留多重历史痕迹。四季温差明显，冬季气候会实际影响出行与工作安排。' },
  guangzhou: { key: 'gz', name: '广州', english: 'GUANGZHOU · 羊城', code: '440100', region: '广东', label: '岭南 · 商贸与人情',
    intro: '珠江沿岸的商贸中心，制造业、专业市场与现代服务业联系紧密。老城街巷、城中村和新城并存，粤语文化与多元迁入人口共同塑造城市生活。' },
  beijing: { key: 'bj', name: '北京', english: 'BEIJING · 帝都', code: '110000', region: '直辖市', label: '帝都 · 权力 · 人脉 · 底蕴',
    intro: '古老皇城与现代都市交相辉映，机关、高校、科研机构与企业总部汇聚于此。胡同深处是寻常百姓的生活，繁华长街之上则交织着资源、人脉与机遇。' },
  hangzhou: { key: 'hz', name: '杭州', english: 'HANGZHOU · 钱塘', code: '330100', region: '浙江', label: '钱塘 · 江南 · 科技 · 新贵',
    intro: '西湖烟雨与钱塘潮声之间，传统江南风韵与数字经济相互交融。电商、科技与创业资本在这里蓬勃发展，古老街巷与新兴产业园区见证着无数人的起落。' },
  changsha: { key: 'cs', name: '长沙', english: 'CHANGSHA · 夜城', code: '430100', region: '湖南', label: '夜城 · 霓虹 · 娱乐 · 烟火',
    intro: '湘江穿城而过，岳麓山与橘子洲遥相呼应。传媒娱乐、餐饮消费与年轻文化赋予城市旺盛的生命力。每当夜幕降临，霓虹亮起，街头巷尾的故事才刚刚开始。' },
  sanya: { key: 'sy', name: '三亚', english: 'SANYA · 鹿城', code: '460200', region: '海南', label: '鹿城 · 海风 · 度假 · 奢华',
    intro: '椰林、碧海与绵延的海岸线构成南国都市的底色。高端酒店、旅游产业与本地社区并存，季节性的旅居人口带来财富与机遇。繁华海湾之外，也有属于普通人的平凡人生。' },
} as const;
export type OfficialCityId = keyof typeof openingCities;
export const officialCityIds = Object.keys(openingCities) as OfficialCityId[];
export type OfficialCityKey = (typeof openingCities)[OfficialCityId]['key'];

/** 国内与国际快照共用介绍长度规则。 */
export const openingCityIntroLimit = 400;
/** 城市介绍的统一字数：去掉首尾空白后按 Unicode 字符计，一个 Emoji 记 1。存档、创角校验与 AI 补全都只用这一个口径。 */
export const cityIntroLength = (text: string) => Array.from(text.trim()).length;
export const cityIntroTooLong = (text: string) => cityIntroLength(text) > openingCityIntroLimit;
const domesticProfile = z.strictObject({
  name: z.string().trim().min(1).max(20),
  region: z.string().trim().min(1).max(40),
  intro: z.string().trim().min(1).refine(text => !cityIntroTooLong(text), `城市介绍不超过 ${openingCityIntroLimit} 字`).optional(),
});
export const OpeningCityProfileSchema = z.union([
  domesticProfile,
  z.strictObject({ ...internationalProfileFields, intro: domesticProfile.shape.intro }),
]);
export type OpeningCityProfile = z.infer<typeof OpeningCityProfileSchema>;
export const isCustomCityId = (id: string | null | undefined): id is string =>
  !!id && (customCityIdPattern.test(id) || isInternationalCityId(id));
export function matchesCityProfile(id: string | null | undefined, profile: OpeningCityProfile): id is string {
  return !!id && ('geography' in profile ? isInternationalCityId(id, profile.geography.source) : customCityIdPattern.test(id));
}
/** v1: FNV-1a over stable ASCII IDs, reduced to the skyline generator's positive seed range. */
export function customCitySeed(id: string) {
  if (customCityIdPattern.test(id)) return Number(id.slice(3)) || 7;
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return 1 + (hash >>> 0) % 2147483645;
}
export const officialCityForCode = (code: string) => officialCityIds.find(id => openingCities[id].code === code);

// Same legacy suffix rule as home/saveCity. Never inspect protagonist.locationId.
// 只有原四城的旧存档会缺 openingCityId；新城市与自定义城市从创建起就带身份。
const legacyCities = ['chongqing', 'shanghai', 'harbin', 'guangzhou'] as const;
export function normalizeOpeningCity(state: GameState): GameState {
  if (state.openingCityId !== undefined) return state;
  const title = state.title.trim();
  const city = legacyCities.find(id => title.endsWith(`· ${openingCities[id].name}`) || title.endsWith(`·${openingCities[id].name}`));
  return { ...state, openingCityId: city ?? null };
}

export function openingCity(id: string | null | undefined) {
  return id && Object.hasOwn(openingCities, id) ? openingCities[id as OfficialCityId] : undefined;
}

export type OpeningCityIdentity =
  | { kind: 'official'; id: OfficialCityId; key: OfficialCityKey; name: string; english: string; region: string; intro: string }
  | { kind: 'custom'; id: string; key: 'custom'; name: string; english: string; region: string; intro?: string; seal: string; seed: number };

/** 官方城市按配置解析；自定义城市需要身份与存档快照同时有效，否则按未知城市处理。 */
export function openingCityIdentity(state: { openingCityId?: string | null; openingCityProfile?: OpeningCityProfile }): OpeningCityIdentity | undefined {
  const official = openingCity(state.openingCityId);
  if (official) return { kind: 'official', id: state.openingCityId as OfficialCityId, key: official.key, name: official.name,
    english: official.english, region: official.region, intro: official.intro };
  const profile = state.openingCityProfile;
  if (!profile || !matchesCityProfile(state.openingCityId, profile)) return undefined;
  return { kind: 'custom', id: state.openingCityId, key: 'custom', name: profile.name, english: `CUSTOM · ${profile.region}`,
    region: profile.region, ...(profile.intro ? { intro: profile.intro } : {}), seal: Array.from(profile.name)[0] ?? '城',
    seed: customCitySeed(state.openingCityId) };
}

/** 开局归属由稳定身份派生。未识别的老档继续保留原配置。 */
export function openingCityScope(state: Parameters<typeof openingCityIdentity>[0]) {
  const identity = openingCityIdentity(state);
  if (identity) return isInternationalCityId(identity.id) ? 'international' : 'china';
}

export function openingCurrencySuggestion(id: string | null | undefined): Currency | undefined {
  const region = specialAdministrativeRegions.find(region => `cn-${region.code}` === id);
  if (region) return builtInCurrencies[region.currencyId];
  if (findCnCity(id)?.province === taiwanRegion) return taiwanDollar;
}

/** New openings only. Use a confirmed identity or snapshot, never a display name. */
export function openingCityTimeZone(id: string | null | undefined, profile?: OpeningCityProfile) {
  if (openingCity(id)) return 'Asia/Shanghai';
  if (profile && 'geography' in profile && matchesCityProfile(id, profile)) return profile.geography.timeZone;
  const city = findCnCity(id);
  if (!city) return undefined;
  if (city.code === '810000') return 'Asia/Hong_Kong';
  if (city.code === '820000') return 'Asia/Macau';
  if (city.province === taiwanRegion) return 'Asia/Taipei';
  return 'Asia/Shanghai';
}

/** 生成上下文只投影只读开局背景，当前位置走地点引用。 */
export function openingCityContext(state: Parameters<typeof openingCityIdentity>[0] & {
  openingInitializationPending?: boolean; openingTimePending?: boolean; economy?: Pick<GameState['economy'], 'currencies'>;
}, forVariables = false) {
  const city = openingCityIdentity(state);
  if (!city) return undefined;
  const profile = state.openingCityProfile;
  let currencyHint: string | undefined;
  let currencyWindows: ReturnType<typeof internationalCurrencyWindows> | undefined;
  if (state.openingInitializationPending) {
    if (profile && 'geography' in profile) {
      const suggestion = !state.openingTimePending && profile.geography.currencySuggestion;
      const existing = suggestion && state.economy?.currencies[suggestion.id];
      if (suggestion && (!existing || sameDefinition(existing, suggestion)))
        currencyHint = `${suggestion.id}（precision=${suggestion.precision}）`;
      if (state.openingTimePending && forVariables)
        currencyWindows = internationalCurrencyWindows(profile.geography.country.code, state.economy?.currencies);
    } else currencyHint = openingCurrencySuggestion(city.id)?.id;
  }
  return { name: city.name, region: city.region, source: city.kind === 'official' ? '官方城市' : '玩家自选城市',
    ...(city.intro ? { intro: city.intro } : {}),
    ...(currencyWindows ? { currencyWindows } : {}),
    ...(currencyHint ? { currencySuggestion: `未指定币种的当地开局金额可用 ${currencyHint}。玩家明确的币种和资产设定优先。按已确认的事实初始化账户。` } : {}) };
}
