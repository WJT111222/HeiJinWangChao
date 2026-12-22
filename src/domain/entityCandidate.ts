import { dollVariableResult, effectiveDollDraft } from './systemFlow/dollCommands';
import { EntityDependencyError, type EntityDependencyReason } from './entityDependencyError';
import { participants } from './phoneChat';
import { chatBase } from './phone';
import { worldTaskNpcAllowed } from './npc/worldAccess';
import { eventInteractionCommands } from './events/interactions';
import { validateSceneEventUpdate } from './events/scenePermission';
import { structuredRefs } from './commandRefs';
import { isMomentCommand } from './phoneMoments';
import { maintainSceneTransition, sceneProtagonistLocation, SceneLocationError } from './sceneTransitions';
import type { SkippedUpdate } from './updateSettlement';
import { describeDomainUpdate } from './updateDetails';
import { CommandDataError, DataError, requireData } from './common';
import { projectEntityChanges, type DomainCommand } from './commands';
import type { TurnDraft } from './drafts';
import type { GameState } from './state';
import { commandsForPhase } from './stageCommands';
import { isPhoneContactCommand, phoneRegistrations } from './npc/contacts';
import { effectiveTurnClock } from './timePreflight';
import { isPregnancyChange, pregnancyAfterClock } from './pregnancy';
import { canEnd } from './pureLove/validation';
import { withoutRelationshipWrites } from './pureLove/relationshipWrites';
import type { PartnerSegment, PureLoveCommand } from './pureLove/schema';

export function contactIds(state: GameState, declared: readonly string[]) {
  return new Set([...Object.values(state.npc).filter(person => person.onScene).map(person => person.id), ...declared]);
}

export function markStoryPeople(state:GameState, declared:readonly string[], commands:readonly DomainCommand[]) {
  const registered = phoneRegistrations(commands);
  const appeared = new Set(declared);
  for (const command of commands) {
    if (command.type === 'CreateNpc') {
      const { id, onScene } = command.npc;
      if (onScene || state.playMode?.kind !== 'adventure' && !registered.has(id)) appeared.add(id);
    } else if ('npcId' in command && !isPhoneContactCommand(command)) appeared.add(command.npcId);
  }
  for (const id of appeared) if (Object.hasOwn(state.npc, id)) state.npc[id].appearedInStory = true;
}

export function checkEntityCommands(state: GameState, draft: TurnDraft, declared: readonly string[], commands: readonly DomainCommand[],
  rejectPregnancy?: Parameters<typeof projectEntityChanges>[3]) {
  const ids = contactIds(state, [...declared, ...(draft.phoneFreeze ? draft.phonePending ?? [] : []).flatMap(participants)]);
  const allowed = new Set(commandsForPhase('entities', draft.turnKind, false, false, state.relationshipMode));
  const people = new Set(Object.keys(state.npc));
  const registered = phoneRegistrations(commands);
  function commandCheck(command: DomainCommand | undefined, valid: boolean, code: string, message: string) {
    if (valid) return;
    const error = new DataError(code, message);
    if (command) throw new CommandDataError(error, commands.indexOf(command), command.type);
    throw error;
  }
  for (const command of commands) commandCheck(command, allowed.has(command.type), 'STAGE_PERMISSION', '人物与实体阶段命令越权');
  const base = draft.phoneFreeze && commands.some(command => command.type === 'RecordPhoneMessage') ? chatBase(state, draft.phonePending ?? [], draft.turnId) : state;
  const entities = commands.length ? projectEntityChanges(base, draft.turnId, commands, rejectPregnancy) : declared.length ? structuredClone(state) : state;
  const checkPerson = (id: string, command?: DomainCommand) =>
    commandCheck(command, Object.hasOwn(entities.npc, id), 'ENTITY_PERSON_MISSING', '人物引用不存在');
  const checkLocation = (id: string, command?: DomainCommand) =>
    commandCheck(command, Object.hasOwn(entities.locations, id), 'ENTITY_LOCATION_MISSING', '地点引用不存在');
  requireData(new Set(commands.map(command => command.commandId)).size === commands.length, 'DUPLICATE_COMMAND', '候选命令 ID 重复');
  for (const command of commands) {
    if (command.type === 'CreateNpc') {
      requireData(!people.has(command.npc.id), 'DUPLICATE_ID', '新建人物 ID 重复');
      people.add(command.npc.id);
      const objective = state.playMode?.kind === 'adventure' && !command.npc.onScene;
      const offsceneContact = !command.npc.onScene && registered.has(command.npc.id);
      commandCheck(command, ids.has(command.npc.id) || objective || offsceneContact, 'ENTITY_CONTACT_PERMISSION', '新人物须列入本回合接触名单');
    } else if ('npcId' in command) {
      const mentionOnly = command.type === 'UpdateNpc' && command.changes.appearedInStory === true &&
        Object.keys(command.changes).length === 1 && !command.affinityChange && !command.activeGoals;
      commandCheck(command, people.has(command.npcId), 'ENTITY_PERSON_MISSING', '人物引用不存在');
      commandCheck(command, ids.has(command.npcId) || mentionOnly || isPhoneContactCommand(command), 'ENTITY_CONTACT_PERMISSION', '人物不在本回合接触名单中');
    }
    if (command.type === 'CreateNpc') {
      const person = entities.npc[command.npc.id];
      person.usualLocations?.forEach(ref => checkLocation(ref.locationId));
      if (person.kind === 'special') {
        person.relationshipNetwork?.forEach(ref => { if (ref.npcId) checkPerson(ref.npcId); });
        for (const id of person.offscreenTaskIds) {
          const actor = state.tasks[id]?.actorRef;
          requireData(actor?.kind === 'npc' && actor.id === command.npc.id, 'NOT_FOUND', '场外任务引用或归属无效');
        }
      }
      if (command.npc.locationId) checkLocation(command.npc.locationId, command);
    }
    if (command.type === 'CreateLocation') {
      const seen = new Set([command.location.id]);
      let parent = command.location.parentId;
      while (parent) {
        checkLocation(parent);
        requireData(!seen.has(parent), 'LOCATION_CYCLE', '地点层级存在环');
        seen.add(parent);
        parent = entities.locations[parent].parentId;
      }
    }
    if (command.type === 'CreateOrganization') {
      const org = command.organization;
      org.keyNpcIds.forEach(id => checkPerson(id, command));
      const departments = new Set(org.departments?.map(department => department.id));
      org.departments?.forEach(department => { if (department.headNpcId) checkPerson(department.headNpcId, command); });
      org.members?.forEach(member => {
        checkPerson(member.npcId, command);
        requireData(!member.departmentId || departments.has(member.departmentId), 'NOT_FOUND', '成员所属部门不存在');
      });
      for (const id of org.currentTaskIds) {
        const actor = state.tasks[id]?.actorRef;
        requireData(actor?.kind === 'organization' && actor.id === org.id, 'NOT_FOUND', '组织任务引用或归属无效');
      }
      org.leadership?.forEach(leader => { if (leader.npcId) checkPerson(leader.npcId, command); });
      org.relations?.forEach(ref => requireData(ref.organizationId !== org.id && Object.hasOwn(entities.organizations, ref.organizationId), 'NOT_FOUND', '组织引用不存在'));
    }
    if (command.type === 'UpdateNpc') {
      if (command.changes.locationId) checkLocation(command.changes.locationId, command);
      command.changes.usualLocations?.forEach(ref => checkLocation(ref.locationId, command));
    }
    const relations = command.type === 'PromoteNpc' ? command.profile?.relationshipNetwork
      : command.type === 'UpdateNpc' ? command.changes.relationshipNetwork : undefined;
    if (relations && 'npcId' in command) for (const ref of relations) {
      if (!ref.npcId) continue;
      checkPerson(ref.npcId, command);
      commandCheck(command, ref.npcId !== command.npcId, 'ENTITY_RELATION_SELF', '人物关系不能引用自身');
    }
    if (command.type === 'ApplyHaremChanges') for (const edit of command.changes) {
      if ('npcId' in edit && edit.op !== 'pregnancy') checkPerson(edit.npcId);
      if (edit.op === 'pair') { checkPerson(edit.value.leftNpcId); checkPerson(edit.value.rightNpcId); }
      if (edit.op === 'child') { checkPerson(edit.value.parentNpcId); checkPerson(edit.value.childNpcId); }
      if (edit.op === 'discloseChild') checkPerson(edit.childNpcId);
    }
  }
  for (const id of declared) requireData(people.has(id), 'ENTITY_CONTACT_MISSING', '接触名单中的人物不存在');
  markStoryPeople(entities, declared, commands);
  return entities;
}

export function projectStoredEntities(state: GameState, draft: TurnDraft) {
  const entities = effectiveDollDraft(state, draft).entities;
  if (!entities) return state;
  // The Variables prompt sees the current scene. The saved Entities command is still available for settlement.
  const result = dollVariableResult(state, entities.result, 'entities');
  return checkEntityCommands(state, draft, entities.contactedNpcIds, result.commands);
}

// Persist only the rejected stable reference in the candidate's existing rejection list.
export const isolatedEntityReason = '实体建档已隔离';
export function rejectedEntityIds(result: NonNullable<TurnDraft['entities']>['result']) {
  return new Set(result.rejectedSuggestions.flatMap(row => row.reason === isolatedEntityReason && row.reference ? [row.reference] : []));
}

function sourceIndex(command: DomainCommand, index: number, skipped: readonly SkippedUpdate[]) {
  const match = /^entity-v1:s\d+:c(\d+)$/.exec(command.commandId);
  if (!match) return index;
  let original = Number(match[1]) - 1;
  for (const prior of skipped) if (prior.commandIndex <= original) original++;
  return original;
}

function assertTaskActors(lost: ReadonlySet<string>, commands: readonly unknown[], tasks?: GameState['tasks']) {
  if (!lost.size) return;
  for (const [index, command] of commands.entries()) {
    if (!command || typeof command !== 'object' || !('type' in command) || command.type !== 'SaveTask' ||
        !('task' in command) || !command.task || typeof command.task !== 'object' || !('actorRef' in command.task)) continue;
    if (tasks && 'handoff' in command.task) {
      const handoff = command.task.handoff;
      if (handoff && typeof handoff === 'object' && 'fromTaskId' in handoff && typeof handoff.fromTaskId === 'string') {
        const sourceActor = tasks[handoff.fromTaskId]?.actorRef;
        if (sourceActor?.kind === 'npc' && lost.has(sourceActor.id)) throw new EntityDependencyError('isolated_actor_permission', index);
      }
    }
    const actor = command.task.actorRef;
    if (actor && typeof actor === 'object' && 'kind' in actor && actor.kind === 'npc' &&
        'id' in actor && typeof actor.id === 'string' && lost.has(actor.id)) throw new EntityDependencyError('isolated_actor_permission', index);
  }
}

function checkSceneEventDependencies(
  state: GameState, draft: TurnDraft, original: GameState, effective: GameState,
  scene: readonly DomainCommand[], lost: ReadonlySet<string>,
) {
  if (!lost.size) return;
  const events = scene.flatMap((command, index) => command.type === 'SaveEvent' ? [{ event: command.event, index }] : []);
  const affected = events.filter(({ event }) => (state.events[event.id] ?? event).actorRefs.some(ref =>
    ref.kind === 'npc' && lost.has(ref.id) && !state.npc[ref.id]?.onScene));
  if (!affected.length) return;
  // The same Story entry receipt can authorize an existing scene event independently of an NPC.
  const records = { ...state.events, ...Object.fromEntries(events.map(({ event }) => [event.id, event])) };
  for (const command of eventInteractionCommands(state, draft, records))
    if (command.type === 'SaveEvent') records[command.event.id] = command.event;
  for (const { event, index } of affected) {
    try { validateSceneEventUpdate(state, { ...original, events:records }, event, draft.turnId, draft.story); }
    catch (error) { if (error instanceof DataError) continue; throw error; }
    try { validateSceneEventUpdate(state, { ...effective, events:records }, event, draft.turnId, draft.story); }
    catch (error) {
      if (error instanceof DataError && error.code === 'SCENE_PERMISSION') throw new EntityDependencyError('isolated_actor_permission', index);
      throw error;
    }
  }
}

export function assertWorldEntityDependencies(effective: ReturnType<typeof effectiveEntityCandidate>, commands: readonly unknown[], tasks: GameState['tasks']) {
  // Social posts and reactions have no formal-world dependents. The World
  // projector isolates a reference to a missing NPC like any other bad post.
  assertEntityDependencies(effective.removedIds, commands.filter(command =>
    !(command && typeof command === 'object' && 'type' in command && isMomentCommand(command.type))));
  assertTaskActors(effective.lostWorldActors, commands, tasks);
}

function entityDependency(removedIds: ReadonlySet<string>, command: unknown): EntityDependencyReason | undefined {
  if (!removedIds.size || !command || typeof command !== 'object') return;
  const required = 'type' in command && command.type === 'ApplyHaremChanges' && 'changes' in command && Array.isArray(command.changes)
    ? { ...command, changes: command.changes.filter(edit => !isPregnancyChange(edit)) } : command;
  if (structuredRefs(required).some(id => removedIds.has(id))) return 'isolated_reference';
  for (const [field, value] of Object.entries(command)) {
    if (['npc','location','organization','memory','event','task'].includes(field) && value && typeof value === 'object' &&
        'id' in value && typeof value.id === 'string' && removedIds.has(value.id)) return 'isolated_identity';
  }
}

function assertEntityDependencies(removedIds: ReadonlySet<string>, commands: readonly unknown[]) {
  if (!removedIds.size) return;
  for (const [index, command] of commands.entries()) {
    const reason = entityDependency(removedIds, command);
    if (reason) throw new EntityDependencyError(reason, index);
  }
}

function latePartnerRecord(change: PureLoveCommand['changes'][number], clock: string) {
  if (change.op === 'pregnancy') return pregnancyAfterClock(change.value, Date.parse(clock));
  const at = 'occurredAt' in change ? change.occurredAt : 'obtainedAt' in change ? change.obtainedAt
    : 'bornAt' in change ? change.bornAt : undefined;
  return !!at && Date.parse(at) > Date.parse(clock);
}

// The original batch has already passed checkEntityCommands. Only follow dependencies
// lost during scene review, never re-link a change to another write for the same NPC.
function remainingPartnerChanges(state: GameState, command: PureLoveCommand,
  removedIds: ReadonlySet<string>, lostWrites: ReadonlySet<string>, clock: string) {
  const love = state.pureLove;
  let active: Pick<PartnerSegment, 'id' | 'npcId' | 'status'> | undefined =
    love?.activeSegmentId ? love.segments[love.activeSegmentId] : undefined;
  const missing = new Set<string>();
  const missingEvents = new Set<string>(), missingChildren = new Set<string>();
  return command.changes.filter(change => {
    const { segmentId, npcId } = change;
    if (missing.has(segmentId) || entityDependency(removedIds, change)) return false;
    // Only the effective clock is known here. Ignore a correction or disclosure
    // if this turn's corresponding initial entry could not be recorded.
    const late = latePartnerRecord(change, clock);
    if (change.op === 'timeline' || change.op === 'correctTimeline') {
      const key = JSON.stringify([segmentId, change.id]);
      if (change.op === 'timeline' && late) missingEvents.add(key);
      if (missingEvents.has(key)) return false;
    }
    if ('childNpcId' in change) {
      if (change.op === 'child') {
        if (late) missingChildren.add(change.childNpcId);
        else missingChildren.delete(change.childNpcId);
      }
      if (missingChildren.has(change.childNpcId)) return false;
    }
    if (!('relationshipCommandId' in change)) return !late;
    const lost = lostWrites.has(change.relationshipCommandId);
    if (change.op === 'end') {
      if (lost || active?.id !== segmentId || !canEnd(active.status, change.reason)) return false;
      active = undefined;
    } else {
      // A failed upgrade leaves an existing archive usable. A failed creation
      // leaves no segment for its records, and a failed ending may still occupy the slot.
      const same = active?.id === segmentId;
      if (lost || (active && (same ? active.status === change.status
        : active.npcId === npcId || !canEnd(active.status, 'replaced')))) {
        if (!same) missing.add(segmentId);
        return false;
      }
      active = { id: segmentId, npcId, status: change.status };
    }
    return true;
  });
}

// Losing the marriage update can also invalidate a later divorce. If any of
// those transitions share a description, replay without that entire group.
function reviewPartnerChanges(state: GameState, command: PureLoveCommand,
  removedIds: ReadonlySet<string>, skipped: ReadonlyMap<DomainCommand, SkippedUpdate>, clock: string) {
  const lostWrites = new Set([...skipped.keys()].map(c => c.commandId));
  for (;;) {
    const changes = remainingPartnerChanges(state, command, removedIds, lostWrites, clock);
    const kept = new Set(changes);
    const links = new Map<string, string>();
    for (const change of command.changes)
      if ('relationshipCommandId' in change && !kept.has(change)) links.set(change.relationshipCommandId, change.npcId);
    const shared = changes.find(change => 'relationshipCommandId' in change && links.has(change.relationshipCommandId));
    if (!shared || !('relationshipCommandId' in shared)) return { changes, links };
    lostWrites.add(shared.relationshipCommandId);
  }
}

/** Recompute from immutable candidates and the formal save. Only attributable entity failures may be isolated. */
export function effectiveEntityCandidate(state: GameState, draft: TurnDraft, scene: readonly DomainCommand[],
  clock = effectiveTurnClock(state, draft, scene).endAt) {
  const candidate = effectiveDollDraft(state, draft).entities;
  const removedIds = candidate ? rejectedEntityIds(candidate.result) : new Set<string>();
  const lostWorldActors = new Set<string>();
  if (!candidate) return { commands: [] as DomainCommand[], settlement: undefined, removedIds, lostWorldActors };
  const location = sceneProtagonistLocation(state, scene);
  const result = dollVariableResult(state, candidate.result, 'entities', location);
  const { contactedNpcIds } = candidate;
  const original = result.commands;
  const rejectedHaremPregnancies = new Set<string>();
  const before = checkEntityCommands(state, draft, contactedNpcIds, original,
    (id, index) => rejectedHaremPregnancies.add(`${id}/${index}`));
  assertEntityDependencies(removedIds, scene);
  if (!original.length) return { commands: original, settlement: result.settlement, removedIds, lostWorldActors };
  const skipped = new Map<DomainCommand, SkippedUpdate>();
  const previous = result.settlement?.skipped ?? [];
  function isolate(command: DomainCommand, field: SkippedUpdate['field'], reason: SkippedUpdate['reason'],
    partial = false, path: string | undefined = field) {
    const index = sourceIndex(command, original.indexOf(command), previous);
    const rule = reason === 'time' ? 'after_scene_clock' : reason === 'constraint' ? 'npc_scene_location' : 'isolated_reference';
    const detail = { ...describeDomainUpdate(state, command, command.type), ...(path ? { fields: [path], path } : {}), rule, partial };
    skipped.set(command, { group: 'entities', commandIndex:index, groupIndex:index, category:'person', field, reason, detail });
    if (command.type === 'CreateNpc') removedIds.add(command.npc.id);
    if (command.type === 'CreateLocation') removedIds.add(command.location.id);
    if (command.type === 'CreateOrganization') removedIds.add(command.organization.id);
    if (command.type === 'RecordNpcMemory') removedIds.add(command.memory.id);
  }
  for (const command of original) {
    const time = command.type === 'CreateNpc' ? command.npc.lastInteractionAt
      : command.type === 'UpdateNpc' ? command.changes.lastInteractionAt
      : command.type === 'RecordPhoneMessage' ? command.at : command.type === 'RecordNpcMemory' ? command.memory.createdAtGameTime : undefined;
    if (time && Date.parse(time) > Date.parse(clock))
      isolate(command, command.type === 'RecordPhoneMessage' ? 'at' : command.type === 'RecordNpcMemory' ? 'createdAtGameTime' : 'lastInteractionAt', 'time');
  }
  const partner = original.find(command => command.type === 'ApplyPureLoveChanges');
  const latePartner = partner?.changes.some(change => latePartnerRecord(change, clock));
  let rejectedLinks: ReadonlyMap<string, string> | undefined;
  let commands: DomainCommand[];
  for (;;) {
    commands = original.filter(command => !skipped.has(command));
    const dependent = commands.filter(command => command !== partner && entityDependency(removedIds, command));
    if (dependent.length) {
      dependent.forEach(command => isolate(command, undefined, 'dependency'));
      continue;
    }
    assertEntityDependencies(removedIds, scene);
    if (partner && (latePartner || skipped.size || removedIds.size)) {
      const { changes, links } = reviewPartnerChanges(state, partner, removedIds, skipped, clock);
      rejectedLinks = links;
      if (changes.length !== partner.changes.length) {
        if (changes.length) commands[commands.indexOf(partner)] = { ...partner, changes };
        else commands = commands.filter(command => command !== partner);
      }
    }
    const entities = skipped.size ? checkEntityCommands(state, draft, contactedNpcIds.filter(id => !removedIds.has(id)), commands) : before;
    const projection = { ...entities, protagonist: { ...entities.protagonist, locationId:location }, npc: structuredClone(entities.npc) };
    let invalid: string | undefined;
    try {
      maintainSceneTransition(state, projection, commands);
      invalid = Object.values(projection.npc).find(person => person.onScene && person.locationId && person.locationId !== location)?.id;
    } catch (error) {
      if (!(error instanceof SceneLocationError)) throw error;
      invalid = error.npcId;
    }
    if (!invalid) {
      if (skipped.size) {
        const prior = { ...before, protagonist: projection.protagonist, npc: structuredClone(before.npc) };
        try { maintainSceneTransition(state, prior, original); }
        catch (error) { if (!(error instanceof SceneLocationError)) throw error; }
        const lostSceneActors = new Set<string>();
        for (const person of Object.values(prior.npc)) {
          if (worldTaskNpcAllowed(prior, draft, person.id) && !worldTaskNpcAllowed(projection, draft, person.id))
            lostWorldActors.add(person.id);
          if (person.onScene && !projection.npc[person.id]?.onScene) lostSceneActors.add(person.id);
        }
        assertTaskActors(lostSceneActors, scene);
        checkSceneEventDependencies(state, draft, prior, projection, scene, lostSceneActors);
      }
      break;
    }
    // At an unchanged scene an already-present person's repeated true is not a transition.
    // A move or an intervening departure makes presence an independent cause again.
    const repeatedPresence = location === state.protagonist.locationId && state.npc[invalid]?.onScene &&
      state.npc[invalid].locationId === location &&
      !commands.some(command => command.type === 'UpdateNpc' && command.npcId === invalid && command.changes.onScene === false);
    const sources = commands.filter(command => command.type === 'CreateNpc' && command.npc.id === invalid ||
      command.type === 'UpdateNpc' && command.npcId === invalid && (command.changes.locationId !== undefined || !repeatedPresence && command.changes.onScene === true));
    // Earlier writes to the same location field do not determine the final location.
    // Keep distinct sources (creation or explicit presence) ambiguous. After removing
    // the final writer, recompute all constraints against the remaining commands.
    const onlyLocationWrites = sources.every(command => command.type === 'UpdateNpc' && (repeatedPresence || command.changes.onScene !== true));
    const source = sources.length === 1 || onlyLocationWrites ? sources.at(-1) : undefined;
    if (source) isolate(source, 'locationId', 'constraint');
    else if (sources.length) sources.forEach(command => isolate(command, 'locationId', 'constraint'));
    else throw new EntityDependencyError('unattributed_scene_location');
  }
  if (partner && !commands.includes(partner))
    isolate(partner, undefined, latePartner ? 'time' : 'dependency', commands.some(c => c.type === 'ApplyPureLoveChanges'));
  for (const harem of commands) if (harem.type === 'ApplyHaremChanges') {
    const now = Date.parse(clock);
    const late = harem.changes.some(edit => edit.op === 'pregnancy' && pregnancyAfterClock(edit.value, now));
    const changes = harem.changes.filter((edit, index) => edit.op !== 'pregnancy' ||
      (!rejectedHaremPregnancies.has(`${harem.commandId}/${index}`) && !removedIds.has(edit.npcId) && !pregnancyAfterClock(edit.value, now)));
    if (changes.length !== harem.changes.length) {
      isolate(harem, undefined, late ? 'time' : 'dependency', changes.length > 0, 'pregnancy');
      commands = commands.flatMap(command => command !== harem ? [command] : changes.length ? [{ ...harem, changes }] : []);
    }
  }
  // Finish location review on the original command objects so the settlement
  // can attribute every removed field to its actual source statement.
  if (rejectedLinks?.size) {
    const retained = withoutRelationshipWrites(state, commands, rejectedLinks, []);
    for (const command of commands) {
      if (command.type !== 'UpdateNpc' || rejectedLinks.get(command.commandId) !== command.npcId) continue;
      isolate(command, undefined, 'dependency', retained.some(c => c.commandId === command.commandId), 'relationshipText');
    }
    commands = retained;
  }
  const settlement = skipped.size ? { ...result.settlement, accepted: commands.length,
    skipped: [...previous, ...skipped.values()].sort((a,b) => a.commandIndex - b.commandIndex) } : result.settlement;
  return { commands: commands.map(command => command.type === 'RecordNpcMemory'
    ? { ...command, memory: { ...command.memory, createdAtGameTime:clock } } : command), settlement, removedIds, lostWorldActors };
}

export function sceneAndEntityCommands(draft: TurnDraft, scene: readonly DomainCommand[], effective: ReturnType<typeof effectiveEntityCandidate>) {
  if (!draft.entities) return [...scene];
  const created = new Map(draft.entities.result.commands.flatMap(command => command.type === 'CreateOrganization'
    ? [[command.organization.id, command.organization] as const] : []));
  for (const command of scene) {
    if (command.type === 'UpdateOrganization') {
      const initial = created.get(command.organizationId);
      requireData(!initial || Object.keys(command.changes).every(field => !Object.hasOwn(initial, field)),
        'STAGE_PERMISSION', '现场阶段不能覆盖本回合新组织已写入的字段');
    }
    if (command.type === 'RecordOrgRelation' && created.has(command.organizationId))
      requireData(command.faction?.action === 'bind' && command.relation === created.get(command.organizationId)!.protagonistRelation,
        'STAGE_PERMISSION', '现场阶段不能覆盖本回合新组织已记录的主角关系');
  }
  const clocks = scene.filter(c => c.type === 'SetWorldClock');
  return [...clocks, ...effective.commands, ...scene.filter(c => c.type !== 'SetWorldClock')];
}
