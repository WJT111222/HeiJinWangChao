import { isCustomCityId, openingCity, openingCityIdentity } from '../../domain/openingCity';
import { gameCalendar, offsetLabel } from '../timeDisplay';
import type { GameState } from '../../domain/state';
import type { OfficialCityKey as OfficialKey } from '../../domain/openingCity';
import { mixHexColor } from '../appearanceColor';

export type AtmosphereWeather = 'clear' | 'rain' | 'snow' | 'fog';
type Appearance = 'day' | 'night';
type SkyFrame = readonly [hour: number, top: string, mid: string, horizon: string, lights: number];

const skyFrames = {
  night: [
    [0, '#04060a', '#070a0e', '#0b1016', .55],
    [5, '#0a0e18', '#1a1a26', '#3a2a34', .45],
    [6.5, '#1a2232', '#4a4250', '#b06a48', .2],
    [8, '#24323f', '#33424c', '#5e6a6c', .05],
    [12, '#2c3d4b', '#3b4c57', '#6a777b', 0],
    [16, '#283641', '#3b4650', '#7a6c5c', .05],
    [18, '#1e1c28', '#4a3038', '#c0623a', .5],
    [19.5, '#0c0e18', '#1c1826', '#4a2c34', .9],
    [22, '#06080c', '#0a0e12', '#10161a', 1],
    [24, '#04060a', '#070a0e', '#0b1016', .55],
  ],
  day: [
    [0, '#283450', '#33405c', '#4a5670', .8],
    [5, '#5e6a88', '#8a8a9e', '#cfa594', .5],
    [6.5, '#9fb1c4', '#cdbfb8', '#f0c49a', .2],
    [8, '#bcd0dc', '#d4dfe4', '#ebe8de', 0],
    [12, '#b2cde0', '#cfe0ea', '#eef2ee', 0],
    [16, '#bccbd4', '#d6dcdc', '#efdfc4', 0],
    [18, '#a596ac', '#d7a99c', '#f2b07c', .3],
    [19.5, '#56607e', '#7f7590', '#c48c80', .7],
    [22, '#303c56', '#3c4862', '#56607a', .9],
    [24, '#283450', '#33405c', '#4a5670', .8],
  ],
} satisfies Record<Appearance, readonly SkyFrame[]>;

const weatherOptics = {
  clear: { gray: '#8a9196', tint: 0, visibility: 1, lights: 0 },
  rain: { gray: '#7d878d', tint: .55, visibility: 0, lights: .3 },
  snow: { gray: '#c9cfd3', tint: .5, visibility: 0, lights: .2 },
  fog: { gray: '#a7aeb0', tint: .6, visibility: .3, lights: .2 },
};

type WeatherSeal = '晴' | '阴' | '雨' | '雪' | '雾';

function classifyWeather(text: string): readonly [weather: AtmosphereWeather, seal: WeatherSeal] {
  switch (text.match(/[晴阴云雨雪雾霾]/)?.[0]) {
    case '阴':
    case '云':
      return ['clear', '阴'];
    case '雨':
      return ['rain', '雨'];
    case '雪':
      return ['snow', '雪'];
    case '雾':
    case '霾':
      return ['fog', '雾'];
    default:
      return ['clear', '晴'];
  }
}

export function deriveAtmosphere(state: Pick<GameState, 'openingCityId' | 'openingCityProfile' | 'openingTimePending' | 'worldClock' | 'timeZone' | 'weatherText'>) {
  const clock = state.openingTimePending ? undefined : gameCalendar(state.worldClock, state.timeZone);
  const hour = clock ? clock.hour + clock.minute / 60 : 21;
  const time = hour < 5 || hour >= 23 ? 'late' : hour < 7 ? 'dawn' : hour < 17 ? 'day' : hour < 19 ? 'dusk' : 'night';
  const [weather, weatherSeal] = classifyWeather(state.weatherText);
  const city: OfficialKey | 'custom' | 'other' = openingCityIdentity(state)?.key ?? 'other';
  return { city, time, weather, weatherSeal, hour } as const;
}

function interpolateSky(appearance: Appearance, hour: number) {
  const frames: readonly SkyFrame[] = skyFrames[appearance];
  const endIndex = frames.findIndex(([time]) => time >= hour);
  const [endHour, nextTop, nextMid, nextHorizon, nextLights] = frames[endIndex];
  if (endHour === hour) return { skyTop: nextTop, skyMid: nextMid, skyHorizon: nextHorizon, lights: nextLights };

  const [startHour, top, mid, horizon, lights] = frames[endIndex - 1];
  const progress = (hour - startHour) / (endHour - startHour);
  return {
    skyTop: mixHexColor(top, nextTop, progress),
    skyMid: mixHexColor(mid, nextMid, progress),
    skyHorizon: mixHexColor(horizon, nextHorizon, progress),
    lights: lights + (nextLights - lights) * progress,
  };
}

/** Presentation only: effect switches are independent of the saved time and weather text. */
export function deriveSky(
  atmosphere: Pick<ReturnType<typeof deriveAtmosphere>, 'hour' | 'weather'>,
  { appearance, weatherEffects, timeEffects }: { appearance: Appearance; weatherEffects: boolean; timeEffects: boolean },
) {
  const night = appearance === 'night';
  const hour = timeEffects ? Math.max(0, Math.min(24, atmosphere.hour)) : night ? 22 : 12;
  const weather = weatherEffects ? atmosphere.weather : 'clear';
  const optics = weatherOptics[weather];
  const frame = interpolateSky(appearance, hour);
  const gray = night ? mixHexColor(optics.gray, '#000000', .62) : optics.gray;
  const lights = timeEffects ? Math.min(1, frame.lights + optics.lights) : night ? 1 : 0;

  const sunProgress = (hour - 6) / 12.5;
  const sunInSky = timeEffects && optics.visibility > 0 && sunProgress >= 0 && sunProgress < 1;
  const sunElevation = sunInSky ? Math.sin(sunProgress * Math.PI) : 0;
  const sunColor = weather === 'fog' ? '#f4f1e6' : mixHexColor('#fff6dc', '#ffb070', Math.max(0, 1 - sunElevation * 2.2));

  const moonHour = hour < 6 ? hour + 24 : hour;
  const moonProgress = (moonHour - 18.5) / 11.5;
  const moonInSky = timeEffects && optics.visibility > 0 && moonProgress >= 0 && moonProgress < 1;
  const starsVisible = timeEffects && weather === 'clear' && (hour > 19.2 || hour < 5.5);

  return {
    weather,
    skyTop: mixHexColor(frame.skyTop, gray, optics.tint),
    skyMid: mixHexColor(frame.skyMid, gray, optics.tint),
    skyHorizon: mixHexColor(frame.skyHorizon, gray, optics.tint * .8),
    lights,
    sun: sunInSky ? { elevation: sunElevation, opacity: optics.visibility, color: sunColor } : null,
    moon: moonInSky ? { elevation: Math.sin(moonProgress * Math.PI), opacity: optics.visibility * .95 } : null,
    starsOpacity: starsVisible ? lights : 0,
  };
}

// Keep the scene label tied to the actual clock, regardless of visual settings.
export function timeOfDayLabel(state: Pick<GameState, 'worldClock' | 'timeZone' | 'openingTimePending'>) {
  if (state.openingTimePending) return undefined;
  const hour = gameCalendar(state.worldClock, state.timeZone).hour;
  return hour < 5 || hour >= 23 ? '深夜' : hour < 7 ? '黎明' : hour < 9 ? '早晨'
    : hour < 12 ? '上午' : hour < 13 ? '中午' : hour < 17 ? '下午'
    : hour < 19 ? '黄昏' : '夜晚';
}
// Text only: never used to derive visual identity. Stop before a national root.
export function locationText(locations: GameState['locations'], id: string) {
  const chain: GameState['locations'][string][] = [], seen = new Set<string>();
  let node = locations[id];
  while (node && !seen.has(node.id) && node.id !== 'china') {
    seen.add(node.id); chain.unshift(node);
    if (!node.parentId) break;
    node = locations[node.parentId];
  }
  const city = chain.find(n => openingCity(n.id) || isCustomCityId(n.id)) ?? (chain.length > 1 ? chain[0] : undefined);
  return { name: locations[id]?.name ?? '地点未确认', path: chain.slice(0, -1).map(n => n.name).join(' › '), city: city?.name };
}

const CN = '零一二三四五六七八九';
export function cn(n: number): string {
  if (n < 10) return CN[n];
  if (n < 20) return '十' + (n % 10 ? CN[n % 10] : '');
  if (n < 100) return CN[n / 10 | 0] + '十' + (n % 10 ? CN[n % 10] : '');
  if (n >= 1000) return String(n); // Keep headings usable beyond the design's 999-turn range.
  const h = n / 100 | 0, r = n % 100;
  return CN[h] + '百' + (r === 0 ? '' : r < 10 ? '零' + CN[r] : (r < 20 ? '一' : '') + cn(r));
}
export function dx(n: number) {
  const letters: Record<string, string> = { 一: '壹', 二: '贰', 三: '叁', 四: '肆', 五: '伍', 六: '陆', 七: '柒', 八: '捌', 九: '玖', 十: '拾', 百: '佰', 零: '零' };
  return cn(n).replace(/[一二三四五六七八九十百零]/g, c => letters[c]);
}
export function sceneTime(time: string, timeZone?: string) {
  const c = gameCalendar(time, timeZone);
  return `${cn(c.month)}月${cn(c.day)}日 · ${c.weekday} · ${cn(c.hour)}时${c.minute ? cn(c.minute) + '分' : '整'}${offsetLabel(time, timeZone)}`;
}
