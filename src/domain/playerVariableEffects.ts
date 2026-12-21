import { personAge, refreshBirthday, withBirthYear, type BirthDate } from './birthdays';
import { resolveOpeningCurrency } from './economy/opening';
import type { TurnDraft } from './drafts';
import { detachLocationReferences } from './locationRemoval';
import { cancelUnassignedTask } from './npc/lifecycle';
import { setNpcImportance } from './npc/profiles';
import { detachNpcReferences } from './npc/removal';
import { SpecialProfileSchema } from './npc/schema';
import { openingTimeZone, parseOpeningTimeFact, pendingOpeningClock } from './openingTime';
import { worldCalendarClock } from './localTime';
import { correctedClock } from './travelTime';
import { resolvePartnerOpeningClock } from './pureLove/apply';
import { appendGroup, groupAudience, type GroupThread } from './phoneGroup';
import { eventCacheVersion } from './phoneTopic';
import { changesBetween, variableRecord } from './playerVariables';
import { followProtagonist } from './sceneTransitions';
import type { GameState } from './state';
import { systemDollId } from './systemFlow/doll';
import { resolveOpeningShopClock } from './systemFlow/openingClock';
import { isProtagonistOnly } from './systemFlow/publicity';
import type { ImportantItem } from './items/schema';

const same = (a: unknown, b: unknown) => changesBetween(a, b).length === 0;
const profileKeys = Object.keys(SpecialProfileSchema.shape);

/** A partial change to kind can be staged without manually moving the profile between tables. */
export function preparePlayerNpcEdits(before: GameState, candidate: unknown) {
  if (!variableRecord(candidate) || !variableRecord(candidate.npc)) return;
  const npc = candidate.npc;
  const archives = variableRecord(candidate.dormantNpcProfiles) ? candidate.dormantNpcProfiles : undefined;
  if (variableRecord(candidate.harem) && variableRecord(candidate.harem.members)) {
    for (const [id, member] of Object.entries(candidate.harem.members)) {
      const person = npc[id];
      if (!before.harem?.members[id] && variableRecord(member) && variableRecord(person))
        member.identityKey = person.identityKey;
    }
  }
  for (const [id, row] of Object.entries(npc)) {
    if (!variableRecord(row)) continue;
    const old = before.npc[id];
    if (!old) {
      if (row.kind === 'special')
        for (const [key, value] of Object.entries({ detailedBackground: '', activeGoals: [], habits: [], longTermMemories: [], offscreenTaskIds: [], profilePending: true }))
          if (!Object.hasOwn(row, key)) row[key] = value;
      continue;
    }
    const preference = row.importancePreference;
    const choice = row.kind !== old.kind ? row.kind : preference !== old.importancePreference ? preference : undefined;
    if (choice !== 'ordinary' && choice !== 'special') continue;
    const matchingProfile = { ...old };
    if (choice === 'special') {
      if (typeof row.age === 'number') matchingProfile.age = row.age;
      if (row.gender === 'female' || row.gender === 'male' || row.gender === 'unknown') matchingProfile.gender = row.gender;
    }
    const basis = { ...before, npc: { ...before.npc, [id]: matchingProfile } };
    const transitioned = setNpcImportance(basis, id, old.identityKey, choice);
    const target = transitioned.npc[id];
    row.kind = target.kind;
    row.importancePreference = target.importancePreference;
    if (choice === 'ordinary' && old.kind === 'special') {
      const archive = transitioned.dormantNpcProfiles![id];
      const liveProfiles = variableRecord(candidate.dormantNpcProfiles) ? candidate.dormantNpcProfiles : (candidate.dormantNpcProfiles = {});
      const profile: Record<string, unknown> = { ...archive.profile };
      for (const key of profileKeys) {
        if (Object.hasOwn(row, key)) profile[key] = row[key];
        delete row[key];
      }
      liveProfiles[id] = { ...archive, profile };
    } else if (choice === 'special' && old.kind === 'ordinary') {
      const override = archives?.[id];
      const profile = variableRecord(override) && variableRecord(override.profile) ? override.profile : {};
      const restored: Record<string, unknown> = target;
      for (const key of profileKeys) {
        if (!Object.hasOwn(row, key) && (Object.hasOwn(profile, key) || Object.hasOwn(restored, key)))
          row[key] = Object.hasOwn(profile, key) ? profile[key] : restored[key];
      }
      if (archives) delete archives[id];
    }
  }
}

type BirthFields = { age?: number; birthDate?: BirthDate };
function adjustBirth(previous: BirthFields | undefined, person: BirthFields, history: GameState, clock?: string, oldClock?: string) {
  const ageChanged = previous?.age !== person.age;
  const birthdayChanged = !same(previous?.birthDate, person.birthDate);
  const birthday = person.birthDate;
  if (!birthday || (!ageChanged && !birthdayChanged && clock === oldClock)) return;
  if (ageChanged && !birthdayChanged) {
    person.birthDate = withBirthYear({ month: birthday.month, day: birthday.day }, person.age, clock);
    return;
  }
  if (!clock) return;
  if (ageChanged && birthdayChanged && birthday.year !== undefined && person.age !== undefined && personAge({ birthDate: birthday }, clock) !== person.age)
    throw new Error('年龄与完整生日在当前游戏时间下不一致。请调整两者，或省略出生年以按年龄推算。');
  refreshBirthday(person, clock, !ageChanged && !birthdayChanged ? oldClock : undefined, history);
}

function removed<T>(before: Record<string, T>, after: Record<string, T>) {
  return Object.keys(before).filter(id => !Object.hasOwn(after, id));
}

function settleActorRemovals(before: GameState, state: GameState, draft?: TurnDraft) {
  const deletedNpcs = removed(before.npc, state.npc).sort();
  // A removed person can still be referenced by another person's record and archived memories.
  for (const id of deletedNpcs) state.npc[id] = structuredClone(before.npc[id]);
  for (const id of deletedNpcs) detachNpcReferences(state, id, draft, { playerEdit: true });
  const deletedLocations = removed(before.locations, state.locations);
  for (const id of deletedLocations) state.locations[id] = structuredClone(before.locations[id]);
  for (const id of deletedLocations) detachLocationReferences(state, id, { playerEdit: true });

  const organizations = new Set(removed(before.organizations, state.organizations));
  if (!organizations.size) return;
  const keepActor = (ref: { kind: string; id: string }) => ref.kind !== 'organization' || !organizations.has(ref.id);
  for (const org of Object.values(state.organizations))
    if (org.relations) org.relations = org.relations.filter(row => !organizations.has(row.organizationId));
  if (state.protagonistFaction && organizations.has(state.protagonistFaction.organizationId)) delete state.protagonistFaction;
  for (const task of Object.values(state.tasks)) if (task.actorRef && !keepActor(task.actorRef)) {
    delete task.actorRef;
    cancelUnassignedTask(task);
  }
  for (const event of Object.values(state.events)) event.actorRefs = event.actorRefs.filter(keepActor);
  for (const event of Object.values(state.retiredEvents)) if (event.detail) event.detail.actorRefs = event.detail.actorRefs.filter(keepActor);
  for (const row of state.timeline) {
    if (row.sourceRef && !keepActor(row.sourceRef)) delete row.sourceRef;
    row.actorRefs = row.actorRefs.filter(keepActor);
  }
  for (const row of state.journal) row.relatedActorRefs = row.relatedActorRefs.filter(keepActor);
  for (const row of [
    ...Object.values(state.items), ...Object.values(state.economy.vehicles),
    ...Object.values(state.economy.properties), ...Object.values(state.economy.otherAssets),
  ]) if (row.ownerRef && !keepActor(row.ownerRef)) delete row.ownerRef;
  for (const row of [
    ...state.memories.short, ...state.memories.medium, ...state.memories.long,
    ...Object.values(state.memories.npcSummaries).flat(),
    ...Object.values(state.npc).flatMap(person => person.memories),
    ...(state.memories.formerNpcMemories ?? []).flatMap(old => [...old.memories, ...old.summaries]),
  ]) row.affectedEntityRefs = row.affectedEntityRefs.filter(keepActor);
}

function settleRecordRemovals(before: GameState, state: GameState) {
  const tasks = new Set(removed(before.tasks, state.tasks));
  const keepTask = (id: string) => !tasks.has(id);
  if (tasks.size) {
    for (const person of Object.values(state.npc))
      if (person.kind === 'special') person.offscreenTaskIds = person.offscreenTaskIds.filter(keepTask);
    for (const { profile } of Object.values(state.dormantNpcProfiles ?? {})) profile.offscreenTaskIds = profile.offscreenTaskIds.filter(keepTask);
    for (const org of Object.values(state.organizations)) org.currentTaskIds = org.currentTaskIds.filter(keepTask);
    for (const task of Object.values(state.tasks)) if (task.handoff && !keepTask(task.handoff.fromTaskId)) delete task.handoff;
  }
  const events = new Set(removed({ ...before.events, ...before.retiredEvents }, { ...state.events, ...state.retiredEvents }));
  const keepEvent = (id: string) => !events.has(id);
  for (const event of [...Object.values(state.events), ...Object.values(state.retiredEvents)]) {
    if (tasks.size) event.linkedTaskIds = event.linkedTaskIds.filter(keepTask);
    if (events.size && event.predecessorEventIds) event.predecessorEventIds = event.predecessorEventIds.filter(keepEvent);
  }
  for (const task of Object.values(state.tasks)) if (task.linkedEventId && !keepEvent(task.linkedEventId)) delete task.linkedEventId;
  for (const topic of state.phone.topics) if (topic.eventId && !keepEvent(topic.eventId)) {
    delete topic.eventId;
    delete topic.eventVersion;
  }
  const keptHistory = new Set(state.timeline.map(row => row.id));
  const history = new Set(before.timeline.filter(row => !keptHistory.has(row.id)).map(row => row.id));
  for (const row of state.timeline) {
    if (row.eventId && !keepEvent(row.eventId)) delete row.eventId;
    if (!history.size) continue;
    row.relatedEntryIds = row.relatedEntryIds.filter(id => !history.has(id));
    if (row.chronicle?.relations) row.chronicle.relations = row.chronicle.relations.filter(relation => !history.has(relation.entryId));
  }
  const debts = new Set(removed(before.economy.debts, state.economy.debts));
  const assets = new Set(removed({ ...before.economy.properties, ...before.economy.vehicles, ...before.economy.otherAssets },
    { ...state.economy.properties, ...state.economy.vehicles, ...state.economy.otherAssets }));
  for (const debt of Object.values(state.economy.debts)) if (assets.size)
    debt.collateralAssetIds = debt.collateralAssetIds.filter(id => !assets.has(id));
  for (const property of Object.values(state.economy.properties)) if (property.mortgageDebtId && debts.has(property.mortgageDebtId))
    delete property.mortgageDebtId;
}

function settleTaskLinks(before: GameState, state: GameState) {
  const prior = { ...before.retiredEvents, ...before.events }, events = { ...state.retiredEvents, ...state.events };
  const changedTasks = new Set(Object.values(state.tasks)
    .filter(task => task.linkedEventId !== before.tasks[task.id]?.linkedEventId).map(task => task.id));
  for (const event of Object.values(events)) {
    const nextIds = new Set(event.linkedTaskIds);
    for (const id of prior[event.id]?.linkedTaskIds ?? [])
      if (!nextIds.has(id) && !changedTasks.has(id) && state.tasks[id]?.linkedEventId === event.id)
        delete state.tasks[id].linkedEventId;
  }
  for (const event of Object.values(events)) {
    const previousIds = new Set(prior[event.id]?.linkedTaskIds ?? []);
    for (const id of event.linkedTaskIds)
      if (!previousIds.has(id) && !changedTasks.has(id) && state.tasks[id] && !state.tasks[id].linkedEventId)
        state.tasks[id].linkedEventId = event.id;
  }
  for (const id of changedTasks) {
    const from = before.tasks[id]?.linkedEventId, to = state.tasks[id].linkedEventId;
    if (from && events[from]) events[from].linkedTaskIds = events[from].linkedTaskIds.filter(taskId => taskId !== id);
    if (to && events[to] && !events[to].linkedTaskIds.includes(id)) events[to].linkedTaskIds.push(id);
  }
  const ownedByNpc = (id: string, taskId: string) => {
    const former = before.tasks[taskId]?.actorRef, now = state.tasks[taskId]?.actorRef;
    return former?.kind !== 'npc' || former.id !== id || (now?.kind === 'npc' && now.id === id);
  };
  for (const person of Object.values(state.npc)) if (person.kind === 'special')
    person.offscreenTaskIds = person.offscreenTaskIds.filter(id => ownedByNpc(person.id, id));
  for (const archive of Object.values(state.dormantNpcProfiles ?? {}))
    archive.profile.offscreenTaskIds = archive.profile.offscreenTaskIds.filter(id => ownedByNpc(archive.id, id));
  for (const org of Object.values(state.organizations))
    org.currentTaskIds = org.currentTaskIds.filter(id => {
      const former = before.tasks[id]?.actorRef, now = state.tasks[id]?.actorRef;
      return former?.kind !== 'organization' || former.id !== org.id || (now?.kind === 'organization' && now.id === org.id);
    });
}

function syncJournalSummaries(before: GameState, state: GameState) {
  const previous = new Map(before.journal.map(row => [row.turnId, row.story.summary]));
  const edited = new Map(state.journal.filter(row => row.story.summary.trim() && row.story.summary !== previous.get(row.turnId))
    .map(row => [row.turnId, row.story.summary]));
  for (const entry of state.memories.short) if (edited.has(entry.id) && entry.sourceTurnIds.length === 1
    && entry.sourceTurnIds[0] === entry.id && entry.visibility === 'player_known' && entry.text === previous.get(entry.id)) {
    entry.text = edited.get(entry.id)!;
  }
}

function settleEquipment(before: GameState, state: GameState) {
  const owner = (ref: { kind: string; id: string } | undefined) => ref?.kind === 'protagonist' && ref.id === state.protagonist.id;
  const wear = state.protagonist.currentWear, previous = before.protagonist.currentWear;
  const slots = {
    topItemId: 'top', bottomItemId: 'bottom', shoesItemId: 'shoes',
    primaryWeaponItemId: 'weapon', secondaryWeaponItemId: 'weapon',
  } as const;
  function stillEquipped(id: string, category: ImportantItem['category']) {
    const item = state.items[id];
    return item?.category === category && owner(item.ownerRef);
  }
  for (const slot of Object.keys(slots) as (keyof typeof slots)[]) {
    const id = wear[slot];
    if (id && id === previous[slot] && !stillEquipped(id, slots[slot])) delete wear[slot];
  }
  wear.accessoryItemIds = wear.accessoryItemIds.filter(id =>
    !previous.accessoryItemIds.includes(id) || stillEquipped(id, 'accessory'));
  if (wear.currentVehicleAssetId && wear.currentVehicleAssetId === previous.currentVehicleAssetId
    && !owner(state.economy.vehicles[wear.currentVehicleAssetId]?.ownerRef)) delete wear.currentVehicleAssetId;
}

function settleContacts(before: GameState, state: GameState) {
  const old = new Set(before.contactNpcIds), next = new Set(state.contactNpcIds);
  for (const person of Object.values(state.npc)) {
    const id = person.id, prior = before.npc[id]?.phoneContact;
    if (!same(person.phoneContact, prior)) {
      if (person.phoneContact?.status === 'known' || person.phoneContact?.status === 'invalid') next.add(id);
      else next.delete(id);
    } else if (old.has(id) !== next.has(id)) {
      if (!next.has(id)) delete person.phoneContact;
      else if (!person.phoneContact || person.phoneContact.status === 'unknown')
        person.phoneContact = { ...person.phoneContact, status: 'known' };
    }
  }
  state.contactNpcIds = [...next];
}

function settlePhoneGroups(before: GameState, state: GameState) {
  if (same(before.phone.groups, state.phone.groups)) return;
  const groups: Record<string, GroupThread> = {};
  for (const [id, group] of Object.entries(state.phone.groups ?? {})) {
    const old = before.phone.groups?.[id];
    for (const row of group.history) {
      if (row.action.type === 'create') {
        if (!old || group.name !== old.name) row.action.name = group.name;
        if (!old || group.category !== old.category) row.action.category = group.category;
      }
      row.audience = groupAudience(groups[id], row.action);
      appendGroup(groups, row, row.turnId, state.npc, true);
    }
  }
  if (state.phone.groups) state.phone.groups = groups;
}

function settleSystemBindings(before: GameState, state: GameState) {
  const id = systemDollId(before);
  const old = before.system?.specialFeatures.doll, next = state.system?.specialFeatures.doll;
  if (id && old && next && state.npc[id]) {
    const person = state.npc[id], previous = before.npc[id];
    if (previous) {
      if (next.name !== old.name && person.name === previous.name) person.name = next.name;
      if (next.appearance !== old.appearance && person.appearance === previous.appearance) person.appearance = next.appearance;
      if (next.personality !== old.personality && person.temperament === previous.temperament) person.temperament = next.personality;
    }
  }
  const prior = before.system;
  const system = state.system;
  if (!system || !prior) return;
  const stats = new Set(system.stats.map(stat => stat.id));
  for (const oldStat of prior.stats)
    if (!stats.has(oldStat.id)) delete system.conversionRemainders[oldStat.id];
}

// Older snapshots may contain references that became advisory after a migration.
// Editing another property does not make those legacy snapshots unreadable.
function checkEditedReferences(before: GameState, state: GameState) {
  const checkLocation = (id: string | undefined, prior: string | undefined, message: string) => {
    if (id && !Object.hasOwn(state.locations, id) && (id !== prior || Object.hasOwn(before.locations, id))) throw new Error(message);
  };
  const oldTasks = new Map(before.system?.tasks.map(task => [task.id, task]));
  for (const task of state.system?.tasks ?? []) {
    const previous = oldTasks.get(task.id);
    checkLocation(task.locationId, previous?.locationId, '系统任务地点不存在。');
    const people = [task.npcId, ...task.participantNpcIds ?? []].filter(id => id !== undefined);
    const oldPeople = new Set([previous?.npcId, ...previous?.participantNpcIds ?? []]);
    if (people.some(id => !Object.hasOwn(state.npc, id) && (!oldPeople.has(id) || Object.hasOwn(before.npc, id))))
      throw new Error('系统任务引用的人物不存在。');
    for (const [index, delivery] of task.reward.deliveries.entries()) if (delivery.kind === 'asset') {
      const old = previous?.reward.deliveries[index];
      checkLocation(delivery.locationId, old?.kind === 'asset' ? old.locationId : undefined, '系统任务奖励地点不存在。');
    }
  }
  const oldProducts = new Map(before.system?.shop.products.map(product => [product.id, product.delivery]));
  for (const product of state.system?.shop.products ?? []) if (product.delivery.kind === 'asset') {
    const old = oldProducts.get(product.id);
    checkLocation(product.delivery.locationId, old?.kind === 'asset' ? old.locationId : undefined, '商城资产地点不存在。');
  }
  const oldTopics = new Map(before.phone.topics.map(topic => [topic.id, topic.eventId]));
  for (const topic of state.phone.topics)
    if (topic.eventId && topic.eventId !== oldTopics.get(topic.id)
      && !state.events[topic.eventId] && !state.retiredEvents[topic.eventId]) throw new Error('手机话题引用的事件不存在。');
}

export function applyPlayerVariableChanges(before: GameState, input: GameState, draft?: TurnDraft): GameState {
  let state = input;
  const clockChanged = state.worldClock !== before.worldClock;
  if (clockChanged && state.openingTimePending) {
    const zone = openingTimeZone(state);
    state.worldClock = parseOpeningTimeFact({ startAt: state.worldClock, endAt: state.worldClock }, zone).startAt;
    if (zone) state.timeZone = zone;
    delete state.openingTimePending;
    resolveOpeningCurrency(state, []);
    state = resolveOpeningShopClock(state, pendingOpeningClock);
    if (state.pureLove) resolvePartnerOpeningClock(state);
  } else if (clockChanged) state.worldClock = correctedClock(before, state.worldClock);
  const clock = state.openingTimePending ? undefined : worldCalendarClock(state.worldClock, state.timeZone);
  const oldClock = before.openingTimePending ? undefined : worldCalendarClock(before.worldClock, before.timeZone);
  adjustBirth(before.protagonist, state.protagonist, state, clock, oldClock);
  for (const [id, person] of Object.entries(state.npc)) {
    const old = before.npc[id];
    adjustBirth(old, person, state, clock, oldClock);
    if (old && person.affinity !== old.affinity && person.affinityConfirmed === old.affinityConfirmed) person.affinityConfirmed = true;
    if (before.protagonist.locationId !== state.protagonist.locationId && old?.onScene
      && person.locationId === old.locationId && !isProtagonistOnly(person)) person.onScene = false;
    if (person.onScene && !old?.onScene && person.locationId === old?.locationId)
      person.locationId = state.protagonist.locationId;
  }
  settleSystemBindings(before, state);
  followProtagonist(state);
  settleActorRemovals(before, state, draft);
  settleRecordRemovals(before, state);
  settleTaskLinks(before, state);
  syncJournalSummaries(before, state);
  settleEquipment(before, state);
  settleContacts(before, state);
  settlePhoneGroups(before, state);
  for (const topic of state.phone.topics) {
    if (topic.eventId !== before.phone.topics.find(old => old.id === topic.id)?.eventId) {
      if (topic.eventId && state.events[topic.eventId]) topic.eventVersion = eventCacheVersion(state.events[topic.eventId]);
      else delete topic.eventVersion;
    }
  }
  if (state.contactNpcIds.some(id => isProtagonistOnly(state.npc[id]))
    || Object.values(state.npc).some(person => isProtagonistOnly(person) && person.phoneContact))
    throw new Error('仅主角可见的人物不会登记为手机联系人。');
  if (clockChanged || before.protagonist.locationId !== state.protagonist.locationId
    || !same(before.locations, state.locations) || !same(before.events, state.events)) delete state.nearbyAssessment;
  checkEditedReferences(before, state);
  return state;
}
