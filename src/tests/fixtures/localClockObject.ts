import { game, story } from './game';

export const zone = 'Asia/Shanghai';
export const start = '2026-10-18T09:50:00+08:00';
export const home = 'shikumen_residence';
export const later = '2026-10-18T09:54:00+08:00';
export const samples = [
  { at: later, timeZone: zone, locationId: 'shanghai' },
  { at: '2026-10-18T09:56:00+08:00', timeZone: zone, locationId: home },
  { at: later, timeZone: zone, locationId: home, elapsedSeconds: 720 },
];

export function localClockGame() {
  const state = game();
  state.worldClock = start;
  state.timeZone = zone;
  state.turnNumber = 1;
  state.openingCityId = 'shanghai';
  state.protagonist.locationId = home;
  state.journal.push({ turnId: 'old', revision: 0, story, relatedActorRefs: [] });
  state.locations = {
    shanghai: { id: 'shanghai', name: '上海', timeZone: zone },
    [home]: { id: home, name: '石库门住宅', parentId: 'shanghai' },
    room: { id: 'room', name: '书房', parentId: home },
    suzhou: { id: 'suzhou', name: '苏州', timeZone: zone },
    ny: { id: 'ny', name: '纽约', timeZone: 'America/New_York' },
    terminal: { id: 'terminal', name: '候机楼', parentId: 'ny' },
    unknown: { id: 'unknown', name: '未确认时区的站点' },
  };
  return state;
}

export const reportedClock = { at: '2026-10-18T09:55:00+08:00', timeZone: zone, locationId: home, elapsedSeconds: 780 };

export function legacyClockGame() {
  const state = localClockGame();
  delete state.timeZone;
  delete state.locations.shanghai.timeZone;
  state.worldClock = '2026-10-18T09:42:00+08:00';
  return state;
}
