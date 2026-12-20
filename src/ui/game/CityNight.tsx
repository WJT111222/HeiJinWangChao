import type { ReactNode } from 'react';
import { useMemo } from 'react';
import type { GameState } from '../../domain/state';
import { openingCityIdentity } from '../../domain/openingCity';
import { gameCalendar, offsetLabel } from '../timeDisplay';
import { CITY_TICKET_META, CUSTOM_CITY_TINT, customSkyline, skyline } from '../home/skyline';
import { cn, dx, deriveAtmosphere, type deriveSky, locationText, sceneTime, timeOfDayLabel } from './atmosphere';
import { SceneDetails } from './SceneDetails';

type Atmosphere = ReturnType<typeof deriveAtmosphere>;
type Sky = ReturnType<typeof deriveSky>;

export function CityAtmosphere({ atmosphere, weather, compact }: { atmosphere: Atmosphere; weather: Sky['weather']; compact: boolean }) {
  return <div className="atmo" data-city={atmosphere.city} data-time={atmosphere.time} data-wx={weather} aria-hidden="true">
    {weather !== 'clear' && <div className={`wx wx-${weather}`} />}
    {!compact && weather === 'rain' && <div className="atmosphere-wet" />}
  </div>;
}

/** Desktop only. The artwork sits outside the scrolling reader. */
export function CitySkyline({ state, sky, hour, day, timeEffects }: {
  state: GameState; sky: Sky; hour: number; day: boolean; timeEffects: boolean;
}) {
  const identity = openingCityIdentity(state);
  const city = identity?.key, seed = identity?.kind === 'custom' ? identity.seed : 0;
  const windowLight = day ? Math.round(sky.lights * 10) / 10 : 0;
  const fireworks = (hour < 6 || hour >= 18.5) && sky.lights > .5;
  const settledSnow = sky.weather === 'snow';
  const svg = useMemo(() => {
    if (!city) return '';
    const tint = city === 'custom' ? CUSTOM_CITY_TINT : CITY_TICKET_META[city].tint;
    const options = { fit: 'meet' as const, daylight: day ? { tint, windowLight } : undefined, moon: false, fireworks, settledSnow };
    return city === 'custom' ? customSkyline(seed, '', options) : skyline(city, '', false, options);
  }, [city, seed, day, windowLight, fireworks, settledSnow]);
  return <div className="city-skyline" aria-hidden="true">
    {timeEffects && <div className="stars" style={{ opacity: sky.starsOpacity }} />}
    <div className="skyline-art">
      {sky.sun && <span className="city-orb sun" style={{ bottom: `${sky.sun.elevation * 62}%`, opacity: sky.sun.opacity, color: sky.sun.color }} />}
      {sky.moon && <span className="city-orb moon" style={{ bottom: `${sky.moon.elevation * 62}%`, opacity: sky.moon.opacity }} />}
      {svg && <div className="skyline-svg" dangerouslySetInnerHTML={{ __html: svg }} />}
    </div>
  </div>;
}

export function CityBar({ state, phone, actions }: { state: GameState; phone?: ReactNode; actions?: ReactNode }) {
  const city = openingCityIdentity(state), atmo = deriveAtmosphere(state);
  const place = locationText(state.locations, state.protagonist.locationId);
  const calendar = state.openingTimePending ? undefined : gameCalendar(state.worldClock, state.timeZone);
  const clock = calendar ? `${String(calendar.hour).padStart(2, '0')}:${String(calendar.minute).padStart(2, '0')}` : '--:--';
  const date = calendar ? `${calendar.year}/${calendar.month}/${calendar.day} ${calendar.weekday}` : '开局时间待确认';
  return <header className="bar glass" aria-label="城市与当前场景">
    <div className="bar-city"><span className="seal" aria-hidden="true">黑</span><div><h1 title={city?.name ?? '城市长夜'}>{city?.name ?? '城市长夜'}</h1><small title={city?.english ?? 'A CITY. A TURNING POINT.'}>{city?.english ?? 'A CITY. A TURNING POINT.'}</small></div></div>
    <div className="bar-main">
      <div className="where" title={[place.path, place.name].filter(Boolean).join(' › ')}><span className="path">{place.path || '当前地点'}</span><span className="name">{place.name}</span></div>
      <div className="clock" title={`${date} ${clock}${calendar ? offsetLabel(state.worldClock, state.timeZone) : ''}${calendar && state.timeZone ? ' · ' + state.timeZone : ''}`}><time dateTime={calendar ? state.worldClock : undefined}>{clock}</time><div className="date"><span>{date}</span>{calendar && <span className="tod">{timeOfDayLabel(state)}</span>}</div></div>
      {phone}
      <SceneDetails weatherText={state.weatherText} environmentText={state.environmentText} weatherSeal={atmo.weatherSeal} />
      {actions}
    </div>
  </header>;
}

/** 门牌上的小印：杭州的「杭」、自定义城市的城市首字；三亚只用它画落日，其他城市不显示。 */
function chapterMark(state: GameState) {
  const city = openingCityIdentity(state);
  return city?.kind === 'custom' ? city.seal : city?.key === 'hz' ? '杭' : '';
}

export function CityChapter({ number, state, scene, status = 'settled', desktop }: {
  number: number; state: GameState; scene?: GameState['journal'][number]['scene'];
  status?: 'settled' | 'draft' | 'preview'; desktop: boolean;
}) {
  const place = scene?.locationAtTurn ? { name: scene.locationAtTurn.name, city: '' }
    : scene?.locationId && state.locations[scene.locationId] ? locationText(state.locations, scene.locationId) : undefined;
  const calendar = !desktop && scene ? gameCalendar(scene.worldClock, scene.timeZone) : undefined;
  return <header className="chapter" data-state={status}>
    <span className="plate" aria-hidden="true">
      <span className="p-frost" /><span className="p-mark">{chapterMark(state)}</span><span className="p-num" data-dx={`第${dx(number)}回`}>{number}</span>
      <span><span className="p-cn">第{cn(number)}回</span><span className="p-sub">TURN {String(number).padStart(3, '0')}</span></span>
      <span className="p-rail"><i /><b /><i className="on" /><b /><i /></span>
    </span>
    <h2 className="chapter-heading">第 {number} 回合</h2>
    {deriveAtmosphere(state).city === 'other' && <span className="plain-chapter" aria-hidden="true">第{cn(number)}回</span>}
    <span className="c-sub" aria-hidden={desktop?true:undefined} data-st={status === 'preview' ? '预览' : '草稿'}>
      {scene ? desktop ? <>{sceneTime(scene.worldClock, scene.timeZone)}{place && <> · {place.city && place.city !== place.name && <><b>{place.city}</b> · </>}{place.city === place.name ? <b>{place.name}</b> : place.name}</>}</> : <>
        {calendar && `${calendar.year}/${calendar.month}/${calendar.day} · ${calendar.weekday} · ${String(calendar.hour).padStart(2,'0')}:${String(calendar.minute).padStart(2,'0')}${offsetLabel(scene.worldClock, scene.timeZone)}`}
        {place&&<span className="l2">{place.city&&place.city!==place.name&&<><b>{place.city}</b> · </>}{place.name}</span>}
      </> : '时间地点未记录'}
    </span>
  </header>;
}
