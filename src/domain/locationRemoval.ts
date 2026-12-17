import { requireData } from './common';
import type { GameState } from './state';
import type { SystemDelivery } from './systemFlow/schema';

export function locationRemovalReason(state: GameState, id: string, { playerEdit = false } = {}) {
  if (!Object.hasOwn(state.locations, id)) return '此地点已不存在。';
  const current = state.protagonist.locationId;
  if (id === current) return '主角当前所在地点不可删除。';
  for (let parent = state.locations[current]?.parentId; !playerEdit && parent; parent = state.locations[parent]?.parentId)
    if (id === parent) return '主角所在地点的上级地点不可删除。';

  const pendingTask = state.system?.tasks.some(task => task.status === 'active' &&
    (task.locationId === id || task.reward.deliveries.some(delivery => delivery.kind === 'asset' && delivery.locationId === id)));
  const openEntry = Object.values(state.events).some(event => {
    const entry = event.protagonistEntry;
    return (entry?.status === 'pending' || entry?.status === 'presented') &&
      (event.locationId === id || entry.locationId === id ||
        (event.continuation?.direction === 'protagonist' && event.continuation.entry.locationId === id));
  });
  if (pendingTask || openEntry) return '此地点涉及待结算操作，请先完成或取消相关操作。';
}

export function detachLocationReferences(state: GameState, id: string, { playerEdit = false } = {}) {
  const reason = locationRemovalReason(state, id, { playerEdit });
  requireData(!reason, 'LOCATION_REMOVAL', reason ?? '');
  const { parentId, name } = state.locations[id];

  for (const location of Object.values(state.locations)) {
    if (location.parentId !== id) continue;
    if (parentId) location.parentId = parentId;
    else delete location.parentId;
  }

  const relocate = (record?: { locationId?: string }) => {
    if (record?.locationId !== id) return false;
    if (parentId) record.locationId = parentId;
    else delete record.locationId;
    return true;
  };
  for (const npc of Object.values(state.npc)) {
    if (relocate(npc) && !parentId) npc.onScene = false;
    if (npc.usualLocations?.some(place => place.locationId === id))
      npc.usualLocations = npc.usualLocations.flatMap(place =>
        place.locationId !== id ? [place] : parentId ? [{ ...place, locationId: parentId }] : []);
  }
  for (const records of [state.items, state.economy.properties, state.economy.vehicles, state.tasks])
    for (const record of Object.values(records)) relocate(record);
  for (const organization of Object.values(state.organizations))
    for (const entry of organization.protagonistKnown ?? []) relocate(entry);
  for (const entry of state.timeline) relocate(entry);

  const rememberPlace = (event: { locationText?: string }) => {
    if (!parentId && !event.locationText?.includes(name))
      event.locationText = event.locationText ? `${event.locationText}（${name}）` : name;
  };
  for (const event of Object.values(state.events)) {
    const eventMoved = relocate(event);
    const entryMoved = relocate(event.protagonistEntry);
    const continuationMoved = event.continuation?.direction === 'protagonist' && relocate(event.continuation.entry);
    if (eventMoved || entryMoved || continuationMoved) rememberPlace(event);
  }
  for (const { detail } of Object.values(state.retiredEvents))
    if (detail && relocate(detail)) rememberPlace(detail);

  for (const { scene } of state.journal)
    if (scene && relocate(scene)) scene.locationAtTurn ??= { id, name };
  // A location-specific assessment does not carry over to a broader area.
  if (state.nearbyAssessment?.locationId === id) delete state.nearbyAssessment;
  // Observations stay in their original episodes, never relocated to the parent.
  for (const { activity } of Object.values(state.pureLove?.segments ?? {}))
    if (activity?.observedLocationId === id) delete activity.observedLocationId;

  const relocateDelivery = (delivery: SystemDelivery) => {
    if (delivery.kind === 'asset') relocate(delivery);
  };
  for (const task of state.system?.tasks ?? []) {
    relocate(task);
    for (const delivery of task.reward.deliveries) relocateDelivery(delivery);
  }
  for (const product of state.system?.shop.products ?? []) relocateDelivery(product.delivery);

  delete state.locations[id];
}
