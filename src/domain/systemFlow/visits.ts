import type { DomainCommand } from '../commands';
import type { GameState } from '../state';
import type { SystemVisit } from './rules';

/** Only accepted scene writes can prove a visit. The compiler normally moves all clock writes
 * to the front for final-state validation; its stable source indices retain the actual
 * ordering of clock and location statements. Old/programmatic candidates use execution order.
 */
export function systemTaskVisits(base: GameState, projected: GameState, commands: readonly DomainCommand[]): SystemVisit[] {
  const route = commands.filter(command => command.type === 'SetWorldClock'
    || (command.type === 'UpdateProtagonist' && command.changes.locationId !== undefined));
  const sourceIndices = route.map(command => /^text-v1:s\d+:c(\d+)$/.exec(command.commandId)?.[1]);
  const ordered = sourceIndices.every(index => index !== undefined)
    ? route.map((command, i) => ({ command, index: Number(sourceIndices[i]) })).sort((a, b) => a.index - b.index).map(row => row.command)
    : route;
  // Structured arrival is one observation at the endpoint, regardless of the
  // source order. Travel time alone proves no stay at either end of the trip.
  const arrival = commands.find(command => command.type === 'SetWorldClock' && command.arrival);
  const destination = arrival?.type === 'SetWorldClock' ? arrival.arrival?.locationId : undefined;
  let clock = base.worldClock;
  const visits: SystemVisit[] = [{ locationId: base.protagonist.locationId, from: clock, until: clock }];
  for (const command of ordered) {
    if (command.type === 'SetWorldClock') {
      if (command.arrival) continue;
      clock = command.worldClock;
      visits[visits.length - 1].until = clock;
    } else if (command.type === 'UpdateProtagonist' && command.changes.locationId) {
      if (command.changes.locationId === destination) continue;
      visits.push({ locationId: command.changes.locationId, from: clock, until: clock });
    }
  }
  if (destination) visits.push({ locationId: destination, from: projected.worldClock, until: projected.worldClock });
  // A transient invalid location cannot satisfy a check-in even if the final location is valid.
  return visits.filter(visit => Object.hasOwn(projected.locations, visit.locationId));
}
