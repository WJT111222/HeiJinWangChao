import type { z } from 'zod';
import type { ClockInputSchema } from '../../domain/travelTime';
import { createSystemConfig, initializeSystem } from '../../domain/systemFlow/templates';
import type { SaveRepository } from '../../services/storage/saveRepository';
import { event, game } from './game';
import { completeDraft, submission } from './turn';
import { variableTextEnvelope } from './variableReply';

export const departure = '2026-12-20T14:00:00+08:00';
export const arrival = {
  at: '2026-12-20T10:00:00-08:00', locationId: 'la',
  timeZone: 'America/Los_Angeles', elapsedSeconds: 12 * 3600,
};

/** An already settled opening. Each subsequent action is a regular turn. */
export async function seedTravel(repo: SaveRepository, start = departure, edition: 'v2' | 'v3' = 'v3') {
  const system = initializeSystem(createSystemConfig('checkin'));
  system.pointSources.push({ kind: 'periodic', intervalHours: 24, points: 3 });
  system.tasks.push({
    id: 'lax', kind: 'checkin', goal: '洛杉矶签到', condition: '在约定时段到场',
    locationId: 'la', issuedAt: start, status: 'active',
    startsAt: '2026-12-20T09:30:00-08:00', deadline: '2026-12-20T10:30:00-08:00',
    reward: { points: 7, deliveries: [{ kind: 'money', currencyId: 'CNY', account: 'onlineBalance', amount: 500 }] },
  });
  const state = Object.assign(game(), {
    worldClock: start, timeZone: 'Asia/Shanghai', openingCityId: 'beijing', system,
    locations: {
      beijing: { id: 'beijing', name: '北京' }, cabin: { id: 'cabin', name: '机舱' },
      la: { id: 'la', name: '洛杉矶' },
      kiritimati: { id: 'kiritimati', name: '基里蒂马蒂' },
      kathmandu: { id: 'kathmandu', name: '加德满都' }, kolkata: { id: 'kolkata', name: '加尔各答' },
    },
  });
  state.protagonist.locationId = 'beijing';
  state.economy.balances.USD = { cash: 4321, onlineBalance: 8765 };
  state.events.ticket = {
    ...event('ticket'), title: '领取机票', locationId: 'beijing', visibility: 'known',
    startAt: '2026-12-20T13:35:00+08:00', estimatedEndAt: '2026-12-20T13:45:00+08:00',
    status: 'resolved', resolvedAt: '2026-12-20T13:45:00+08:00', resolutionText: '机票已交付',
    sourceTurnIds: ['initial-save-a'],
  };
  await repo.create(state, edition);
  const draft = await completeDraft(repo, {
    narrative: '林舟拿着刚取好的机票，坐在北京的候机厅。', summary: '已领取机票。',
    variables: { commands: [], rejectedSuggestions: [], unresolved: [] },
    world: { worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] },
  });
  return repo.commitTurn(submission(draft, ''));
}

export function travelReply(clock: z.input<typeof ClockInputSchema>, locationId?: string, extra?: string) {
  const lines = ['set worldClock = ' + JSON.stringify(clock)];
  if (locationId) lines.push('set protagonist.locationId = ' + JSON.stringify(locationId));
  if (extra) lines.push(extra);
  return variableTextEnvelope('<命令>\n' + lines.join('\n') + '\n</命令>');
}
