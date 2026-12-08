import type { GameState } from '../state';
import { terminalEvent } from './lifecycle';

function ongoing(state: GameState) {
  const now = Date.parse(state.worldClock);
  return Object.values(state.events).filter(event => !terminalEvent(event) && Date.parse(event.startAt) <= now);
}

/** Count independent events. Parallel stages of one main event can be nearby in different places. */
export function nearbyEvents(state: GameState, reportedIds?: readonly string[]) {
  const locationId = state.protagonist.locationId;
  const ids = reportedIds ?? (state.nearbyAssessment?.locationId === locationId ? state.nearbyAssessment.eventIds : undefined);
  const selected = ids && new Set(ids);
  const events = ongoing(state).filter(event => selected ? selected.has(event.id) : event.locationId === locationId);
  return {
    locationId, eventIds: events.map(event => event.id),
    count: new Set(events.map(event => event.parentEventId ?? event.id)).size,
    basis: selected ? 'world' as const : 'same_location_only' as const,
  };
}

export function nearbySchedule(state: GameState) {
  const current = nearbyEvents(state);
  const locations = new Map<string, Pick<GameState['locations'][string], 'name' | 'parentId'>>();
  function includePath(id: string | undefined) {
    while (id && !locations.has(id) && state.locations[id]) {
      const { name, parentId } = state.locations[id];
      locations.set(id, { name, parentId });
      id = parentId;
    }
  }
  includePath(current.locationId);
  const events = ongoing(state).map(({ id, parentEventId, title, locationId, locationText }) => {
    includePath(locationId);
    return { id, parentEventId, title, locationId, locationText };
  });
  return { ...current, target: 3, events, locations: Object.fromEntries(locations) };
}
