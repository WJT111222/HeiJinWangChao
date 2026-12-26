import { z } from 'zod';
import { TimeZoneIdSchema } from './cities/international';
import { CountSchema, GameTimeSchema, IdSchema, requireData } from './common';
import { openingCityTimeZone } from './openingCity';
import { formatInstant, isSupportedTimeZone, matchesTimeZone, offsetOf, preflightClock } from './localTime';
import type { DomainCommand } from './commands';
import type { GameState } from './state';

export const ArrivalSchema = z.strictObject({
  timeZone: TimeZoneIdSchema, locationId: IdSchema, elapsedSeconds: CountSchema.optional(),
});
export const ClockInputSchema = z.union([GameTimeSchema, ArrivalSchema.extend({ at: GameTimeSchema })]);

type Clock = Extract<DomainCommand, { type: 'SetWorldClock' }>;

/** Use only confirmed geographic ancestors. A hierarchy may be incomplete
 * during projection, before the ordinary location checks have run. */
export function locationZone(state: Pick<GameState, 'locations' | 'openingCityProfile'>, id: string, useCityIdentity = false): string | undefined {
  let cityZone: string | undefined;
  const visited = new Set<string>();
  while (Object.hasOwn(state.locations, id) && !visited.has(id)) {
    const place = state.locations[id];
    if (place.timeZone) return place.timeZone;
    if (useCityIdentity) cityZone ??= openingCityTimeZone(id, state.openingCityProfile);
    if (!place.parentId) break;
    visited.add(id);
    id = place.parentId;
  }
  return cityZone;
}

/** A legacy city's confirmed identity can supply geographic context without writing it to the save. */
export function currentSceneZone(state: GameState) {
  return state.timeZone ?? locationZone(state, state.protagonist.locationId, true) ??
    openingCityTimeZone(state.openingCityId, state.openingCityProfile);
}

export function stationaryClockValue<T>(value: T) {
  return value && typeof value === 'object' && 'at' in value && typeof value.at === 'string' ? value.at : value;
}

export function readClockInput(value: unknown, stationary: boolean) {
  return ClockInputSchema.safeParse(stationary ? stationaryClockValue(value) : value);
}

/** Keep confirmed zone changes and existing valid arrivals. An ordinary
 * legacy move within one zone continues to use the saved clock convention. */
export function normalizeClockInput(state: GameState, input: z.output<typeof ClockInputSchema>,
  destination: string, locations: GameState['locations']) {
  if (typeof input === 'string') return input;
  if (destination === state.protagonist.locationId) return input.at;

  const origin = currentSceneZone(state);
  const target = locationZone({ locations, openingCityProfile: state.openingCityProfile }, destination, !state.timeZone);
  if ((target ?? input.timeZone) !== origin) return input;
  if (origin === input.timeZone && input.locationId === destination && matchesTimeZone(input.at, input.timeZone) &&
      (input.elapsedSeconds === undefined || Date.parse(input.at) - Date.parse(state.worldClock) === input.elapsedSeconds * 1000))
    return input;
  return input.at;
}

// Project derived records without rewriting the candidate or its replay fingerprint.
// Unsupported zones still fail the authoritative check below, with the source index.
export function projectedClock(at: string, zone?: string, arrival?: Clock['arrival']) {
  if (!at.endsWith('Z')) return at;
  if (arrival) return at.replace(/Z$/, '+00:00');
  return zone ? preflightClock(Date.parse(at), zone) ?? at : at;
}

// Normal turns advance time. Explicit player corrections retain the existing edit
// semantics (including fixing a clock set too far ahead), never a travel command.
export function confirmedClock(state: GameState, at: string, arrival?: Clock['arrival']) {
  requireData(Date.parse(at) >= Date.parse(state.worldClock), 'TIME_REVERSED', '游戏时间不可倒退');
  return localClockValue(state, at, arrival);
}

export function correctedClock(state: GameState, at: string) {
  return localClockValue(state, at);
}

// Legacy string commands can carry a UTC instant (Z). Explicit local offsets and
// structured arrivals are wall-time claims and must match the rules at that instant.
function localClockValue(state: GameState, at: string, arrival?: Clock['arrival']) {
  const ms = Date.parse(at);
  const zone = arrival?.timeZone ?? state.timeZone;
  if (!arrival && at === state.worldClock) return at;
  if (!zone) {
    // Old drafts can retain an arbitrary ISO suffix. Their calendar and preflight
    // use +08, while legacy clients can also advance with Z or the original offset.
    requireData(at.endsWith('Z') || at.endsWith('+08:00') || (!state.worldClock.endsWith('Z') && offsetOf(at) === offsetOf(state.worldClock)),
      'TIME_OFFSET', '旧档请沿用已确认的偏移，跨区需同时提供实际抵达地点和时区。');
    return at;
  }
  requireData(isSupportedTimeZone(zone), 'TIME_ZONE', '无法使用该时区，请核对地区或更新浏览器后重试。');
  if (!arrival && at.endsWith('Z')) return formatInstant(ms, zone);
  requireData(matchesTimeZone(at, zone), 'TIME_OFFSET', '当地时间或偏移与所在地时区不符，请核对夏令时与日期。');
  return at.replace(/Z$/, '+00:00');
}

// Scene and clock are projected on the same private copy. Only the exact place
// with a confirmed geography is anchored, never a name, an itinerary or a vehicle en route.
export function confirmSceneZone(before: GameState, scene: GameState, commands: readonly DomainCommand[]) {
  const from = before.protagonist.locationId, to = scene.protagonist.locationId;
  const clocks = commands.filter(command => command.type === 'SetWorldClock');
  const arrivals = clocks.filter(command => command.arrival);
  const arrival = arrivals[0]?.arrival;
  // A legacy save may first acquire a zone on its way out. Anchor the
  // original city by its stable identity for the return, without re-dating it.
  const origin = before.openingCityId;
  if (arrival && origin && scene.locations[origin] && !scene.locations[origin].timeZone) {
    const zone = openingCityTimeZone(origin, before.openingCityProfile);
    if (zone) scene.locations[origin].timeZone = zone;
  }
  const endpoint = scene.locations[to];
  if (arrival) {
    requireData(arrivals.length === 1 && arrivals[0] === clocks.at(-1) && from !== to &&
      to === arrival.locationId && endpoint && scene.timeZone === arrival.timeZone,
      'TRAVEL_LOCATION', '实际抵达须与本回合最终主角地点、时区和时钟一起确认。');
    requireData(arrival.elapsedSeconds === undefined ||
      Date.parse(scene.worldClock) - Date.parse(before.worldClock) === arrival.elapsedSeconds * 1000,
      'TRAVEL_DURATION', '抵达时刻与本回合实际耗时不符。');
  }
  const destination = to !== from ? locationZone(scene, to, !!arrival && !before.timeZone) : undefined;
  if (destination) {
    requireData(destination === (scene.timeZone ?? currentSceneZone(before)), 'TRAVEL_LOCATION', '目的地已有时区，请一并提供正确抵达时钟。');
    // Entering an explicitly zoned endpoint must keep its zone consistent with the saved scene.
    if (!scene.timeZone && endpoint?.timeZone) scene.timeZone = endpoint.timeZone;
  }
  if (before.turnNumber === 0 && before.timeZone && scene.locations[from])
    scene.locations[from].timeZone ??= before.timeZone;
  if (arrival && endpoint) endpoint.timeZone = arrival.timeZone;
}
