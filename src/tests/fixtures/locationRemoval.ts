import { initializeSystem, createSystemConfig } from '../../domain/systemFlow/templates';
import { event, purchase, task } from './game';
import { phoneGame } from './phone';

export function locationRemovalGame() {
  const state = phoneGame();
  state.saveId = 'save-a';
  state.locations.study = { id: 'study', name: '书房', parentId: 'chongqing' };
  state.locations.yard = { id: 'yard', name: '旧院', parentId: 'chongqing' };
  state.locations['yard-room'] = { id: 'yard-room', name: '院内小屋', parentId: 'yard' };
  state.locations.village = { id: 'village', name: '旧村' };
  state.locations['village-room'] = { id: 'village-room', name: '村口房屋', parentId: 'village' };
  state.locations['unused-stop'] = { id: 'unused-stop', name: '废弃车站' };
  state.locations['checkin-hall'] = { id: 'checkin-hall', name: '签到大厅' };
  state.protagonist.locationId = 'study';
  for (const person of Object.values(state.npc)) if (person.onScene) person.locationId = 'study';
  const colleague = state.npc.colleague;
  colleague.onScene = false;
  colleague.locationId = 'village';
  colleague.usualLocations = [
    { locationId: 'village', role: 'home', knownToProtagonist: true },
    { locationId: 'yard', role: 'work', knownToProtagonist: false },
  ];
  state.npc.old.onScene = false;
  state.npc.old.locationId = 'yard';
  const item = purchase();
  if (item.type !== 'PurchaseItem') throw new Error('Invalid fixture item');
  state.items.shirt = { ...item.item, locationId: 'yard' };
  state.economy.properties.flat.locationId = 'village';
  state.economy.vehicles.car.locationId = 'yard';
  const plannedAt = '2026-10-19T08:00:00+08:00';
  state.events.visit = { ...event('visit'), title: '巡访旧村', startAt: plannedAt, estimatedEndAt: plannedAt, locationId: 'village',
    locationText: '郊外', continuation: { direction: 'protagonist', reason: '旧约', entry: { channel: '当面', cue: '约好见面', locationId: 'yard' } } };
  state.events.other = { ...event('other'), title: '旧院收件', startAt: plannedAt, estimatedEndAt: plannedAt, locationId: 'yard', sourceTurnIds: ['evening'],
    entryIntent: 'notification', protagonistEntry: { id: 'entry-old', sourceTurnId: 'evening',
      queuedAt: state.worldClock, channel: '当面', cue: '曾收到消息', locationId: 'village',
      status: 'acknowledged', handledTurnId: 'evening', textEvidence: '收到。' } };
  const { title, startAt, actorRefs, visibility, impact } = event('old-event');
  state.retiredEvents['old-event'] = { id: 'old-event', status: 'resolved', retiredAt: state.worldClock,
    sourceTurnIds: ['evening'], linkedTaskIds: [], predecessorEventIds: [],
    detail: { title, startAt, actorRefs, visibility, impact, locationId: 'yard' } };
  state.tasks.delivery = { ...task('delivery'), locationId: 'yard' };
  state.timeline.push({ id: 'noticed', title: '旧院见闻', summary: '在旧院看到修屋。', sourceTurnId: 'evening',
    locationId: 'yard', knowledgeKind: 'established', actorRefs: [], relatedEntryIds: [], recordedAt: state.worldClock });
  state.journal[0].scene!.locationId = 'village';
  Object.values(state.organizations)[0].protagonistKnown = [{ id: 'holding', category: 'holding', text: '旧院的据点',
    source: '实地查看', learnedAt: state.worldClock, knowledgeKind: 'observed', locationId: 'yard' }];
  state.nearbyAssessment = { locationId: 'yard', eventIds: ['other'] };
  state.system = initializeSystem(createSystemConfig('checkin'));
  const checkin = { kind: 'checkin' as const, goal: '历史签到', condition: '到场', startsAt: state.worldClock,
    issuedAt: state.worldClock, deadline: '2027-01-01T08:00:00+08:00', reward: { points: 0, deliveries: [] } };
  state.system.tasks.push({ ...checkin, id: 'old-checkin', status: 'completed', locationId: 'village' });
  state.system.tasks.push({ ...checkin, id: 'pending-checkin', status: 'active', locationId: 'checkin-hall' });
  state.system.shop.products.push({ id: 'garage', name: '车库', description: '历史车库', price: 1,
    delivery: { kind: 'asset', name: '车库', assetKind: 'property', locationId: 'village' } });
  return state;
}
