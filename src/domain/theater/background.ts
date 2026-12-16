import { contextMessage } from '../../prompts/contextMessage';
import type { ActorRef } from '../common';
import { householdContext } from '../harem/projection';
import { haremGenderPreference } from '../harem/schema';
import { npcKnowledgeKind } from '../memories/schema';
import { initialCompanionIds, isInitialCompanion } from '../npc/initialCompanions';
import type { NPC } from '../npc/schema';
import { openingCityContext } from '../openingCity';
import { selectedTalent } from '../protagonist/customTalent';
import type { GameState } from '../state';
import type { TheaterBackground } from './record';

// 只挑选关联人物，不决定出场。关系网按正式引用展开；无引用的姓名只作检索线索。
function cast(state: GameState, theme: string) {
  const people = Object.values(state.npc);
  const ids = new Set([...initialCompanionIds(state), ...state.contactNpcIds]);
  const names = new Set<string>();
  const mentioned = (name?: string) => !!name && theme.includes(name);
  for (const person of people) {
    if (person.kind === 'special') {
      ids.add(person.id);
      for (const relation of person.relationshipNetwork ?? []) {
        if (relation.npcId) ids.add(relation.npcId);
        else names.add(relation.name);
      }
    }
    if (person.onScene || person.locationId === state.protagonist.locationId ||
        [person.id, person.name, ...person.aliases, person.identity].some(mentioned)) ids.add(person.id);
  }
  for (const person of people) {
    if ([person.name, ...person.aliases].some(name => names.has(name))) ids.add(person.id);
  }
  for (const member of Object.keys(state.harem?.members ?? {})) ids.add(member);
  for (const child of state.harem?.children ?? []) ids.add(child.childNpcId);
  // 只展开主要人物的直接关联，避免按存档遍历顺序递归扩大范围。
  const principals = new Set(ids).add(state.protagonist.id);
  const related = (actors: ActorRef[]) => actors.some(actor => principals.has(actor.id));
  const includeActors = (actors: ActorRef[]) => {
    for (const actor of actors) if (actor.kind === 'npc') ids.add(actor.id);
  };
  for (const person of people) {
    for (const memory of person.memories) {
      if (principals.has(person.id)) includeActors(memory.affectedEntityRefs);
      else if (related(memory.affectedEntityRefs)) ids.add(person.id);
    }
  }
  for (const { relatedActorRefs } of state.journal) {
    if (related(relatedActorRefs)) includeActors(relatedActorRefs);
  }
  for (const org of Object.values(state.organizations)) {
    if (org.id === state.protagonistFaction?.organizationId || mentioned(org.name) || org.keyNpcIds.some(id => principals.has(id))) {
      for (const id of org.keyNpcIds) ids.add(id);
      for (const member of org.members ?? []) ids.add(member.npcId);
      for (const leader of org.leadership ?? []) if (leader.npcId) ids.add(leader.npcId);
    }
  }
  for (const event of Object.values(state.events)) {
    if (event.visibility === 'known' && (mentioned(event.title) || related(event.actorRefs) ||
        event.locationId === state.protagonist.locationId)) {
      includeActors(event.actorRefs);
    }
  }
  return people.filter(person => ids.has(person.id));
}

function character(state: GameState, person: NPC) {
  const companion = isInitialCompanion(state, person.id);
  const profiles = state.initialCompanionProfiles;
  const original = profiles && Object.hasOwn(profiles, person.id) ? profiles[person.id] : undefined;
  const summaries = state.memories.npcSummaries;
  // 创角资料只补与当前档案不同的旧值，不重复发送相同长文本，也不推测旧档缺失的资料。
  const creation = original && {
    name: original.name, identity: original.identity, relationshipText: original.relationshipText, ...original.profile,
  };
  const differences = creation && Object.entries(creation).filter(([key, value]) => {
    if (Array.isArray(value)) return value.length !== person.skills.length || value.some((skill, i) => skill !== person.skills[i]);
    return value !== undefined && value !== person[key as keyof typeof creation];
  });
  return {
    id: person.id, name: person.name, aliases: person.aliases, gender: person.gender, age: person.age,
    birthDate: person.birthDate, identity: person.identity, appearance: person.appearance, health: person.healthText,
    personality: person.temperament, background: person.background, skills: person.skills,
    onScene: person.onScene, locationId: person.locationId, usualLocations: person.usualLocations,
    protagonistOnly: person.protagonistOnly,
    initialCompanion: companion || undefined, atCreation: differences?.length ? Object.fromEntries(differences) : undefined,
    affinity: companion && !person.affinityConfirmed ? null : person.affinity,
    relationship: person.relationshipText, addressing: person.addressing, lastInteractionAt: person.lastInteractionAt,
    knownInformation: person.knownInformation,
    memories: person.memories.map(memory => ({
      time: memory.createdAtGameTime, text: memory.text, source: memory.knowledgeSource,
      knowledgeKind: npcKnowledgeKind(memory), visibility: memory.visibility, actors: memory.affectedEntityRefs,
    })),
    summaries: Object.hasOwn(summaries, person.id) ? summaries[person.id].map(summary => ({
      time: summary.createdAtGameTime, text: summary.text, knowledgeKind: summary.npcProvenance?.knowledgeKind,
      visibility: summary.visibility, actors: summary.affectedEntityRefs,
    })) : undefined,
    ...(person.kind === 'special' ? {
      detailedBackground: person.detailedBackground, activeGoals: person.activeGoals, habits: person.habits,
      relationshipNetwork: person.relationshipNetwork, privateProfile: person.privateProfile,
    } : {}),
  };
}

function history(state: GameState) {
  const byTurn = new Map(state.journal.map(({ turnId, story }) => [turnId, story.summary]));
  const summaries = (['short', 'medium', 'long'] as const).flatMap(layer => state.memories[layer]
    .filter(memory => memory.visibility === 'player_known' &&
      !(memory.sourceTurnIds.length === 1 && byTurn.get(memory.sourceTurnIds[0]) === memory.text))
    .map(memory => ({ layer, time: memory.createdAtGameTime, text: memory.text, actors: memory.affectedEntityRefs })));
  return {
    summaries,
    history: state.journal.map(({ story, scene }, index) => ({
      turn: index + 1, time: scene?.worldClock, place: scene?.locationAtTurn?.name ?? (scene?.locationId && state.locations[scene.locationId]?.name),
      narrative: story.narrative, summary: story.summary,
    })),
    timeline: state.timeline.map(({ title, summary, occurredAt, occurredTimeText, knowledgeKind, sourceText, actorRefs, chronicle }) => ({
      title, summary, occurredAt, occurredTimeText, knowledgeKind, sourceText, actorRefs,
      chronicle: chronicle && { time: chronicle.time, endTime: chronicle.endTime, location: chronicle.locationText,
        nature: chronicle.nature, narrative: chronicle.narrative, process: chronicle.process, results: chronicle.results, impacts: chronicle.impacts },
    })),
  };
}

// 独立文学素材，只读正式记录。主线的召回窗口、生成规则、命令、结算与请求数据不进入背景。
export function theaterBackground(state: GameState, theme: string): TheaterBackground {
  const hero = state.protagonist;
  const time = state.openingTimePending ? null : state.worldClock;
  const talent = selectedTalent(hero);
  const household = state.harem && householdContext(state.harem, state.npc, true, theme, state);
  const context = contextMessage({
    source: { turn: state.turnNumber, time },
    haremGenderPreference: haremGenderPreference(state),
    protagonist: {
      id: hero.id, name: hero.name, age: hero.age, gender: hero.gender, birthDate: hero.birthDate,
      profession: hero.profession, professionDescription: hero.professionDescription,
      professionLongTermImpact: hero.professionLongTermImpact, publicStatus: hero.publicStatus, legalStatus: hero.legalStatus,
      personality: hero.personality, appearance: hero.appearance, background: hero.background, skills: hero.skills,
      health: hero.healthText, emotion: hero.emotionText, locationId: hero.locationId, currentWear: hero.currentWear,
      talent: talent && { name: talent.name, coreDomain: talent.coreDomain, introduction: talent.introduction,
        mechanismName: talent.mechanismName, mechanism: talent.mechanism, longTermImpact: talent.longTermImpact,
        boundary: hero.customTalent?.boundary },
      faction: state.protagonistFaction ?? state.openingFaction,
    },
    world: {
      openingCity: openingCityContext(state), cityWorldview: state.playMode?.kind === 'adventure' ? state.playMode.cityWorldview : undefined,
      location: state.locations[hero.locationId]?.name, locations: Object.values(state.locations),
      weather: state.weatherText, environment: state.environmentText,
    },
    characters: cast(state, theme).map(person => character(state, person)),
    household: household && { ...household, members: household.members.map(({ npcId, statusValue, plan }) =>
      ({ npcId, statusValue, plan })) },
    items: Object.values(state.items).map(({ id, name, ownerRef, description, itemDetails, conditionText }) =>
      ({ id, name, ownerRef, description, itemDetails, conditionText })),
    vehicle: hero.currentWear.currentVehicleAssetId && state.economy.vehicles[hero.currentWear.currentVehicleAssetId]?.name,
    organizations: Object.values(state.organizations).map(({ currentTaskIds, ...organization }) => {
      void currentTaskIds;
      return organization;
    }),
    events: Object.values(state.events).filter(event => event.visibility === 'known').map(event => ({
      title: event.title, actors: event.actorRefs, status: event.status, startAt: event.startAt, resolvedAt: event.resolvedAt,
      place: event.locationText ?? (event.locationId && state.locations[event.locationId]?.name),
      background: event.backgroundText, goal: event.goalText, development: event.developmentPhase,
      result: event.resolutionText, resultKnowledge: event.resultKnowledge,
    })),
    pastEvents: Object.values(state.retiredEvents).flatMap(({ detail }) => detail?.visibility === 'known' ? [{
      title: detail.title, actors: detail.actorRefs, startAt: detail.startAt, resolvedAt: detail.resolvedAt,
      result: detail.resolutionText, resultKnowledge: detail.resultKnowledge,
    }] : []),
    ...history(state),
  }, 'THEATER_BACKGROUND');
  return { turn: state.turnNumber, revision: state.revision, schemaVersion: state.schemaVersion, time, protagonist: hero.name, context };
}
