import { offscreenCreationViolation } from './adventureCity';
import { EntityDependencyError } from './entityDependencyError';
import { participants } from './phoneChat';
import { chatBase } from './phone';
import { worldTaskNpcAllowed } from './npc/worldAccess';
import { eventInteractionCommands } from './events/interactions';
import { validateSceneEventUpdate } from './events/scenePermission';
import { structuredRefs } from './commandRefs';
import { isMomentCommand } from './phoneMoments';
import { maintainSceneTransition, SceneLocationError } from './sceneTransitions';
import type { SkippedUpdate } from './updateSettlement';
import { CommandDataError, DataError, requireData } from './common';
import { projectEntityChanges, type DomainCommand } from './commands';
import type { TurnDraft } from './drafts';
import type { GameState } from './state';
import { commandsForPhase } from './stageCommands';
import { effectiveTurnClock } from './timePreflight';

export function contactIds(state: GameState, declared: readonly string[]) {
  return new Set([...Object.values(state.npc).filter(person => person.onScene).map(person => person.id), ...declared]);
}

export function markStoryPeople(state:GameState, declared:readonly string[], commands:readonly DomainCommand[]) {
  for (const id of [...declared, ...commands.flatMap(c => c.type === 'CreateNpc' ? (state.playMode?.kind !== 'adventure' || c.npc.onScene ? [c.npc.id] : []) : 'npcId' in c ? [c.npcId] : [])]) {
    if (Object.hasOwn(state.npc,id)) state.npc[id].appearedInStory = true;
  }
}

export function checkEntityCommands(state: GameState, draft: TurnDraft, declared: readonly string[], commands: readonly DomainCommand[]) {
  const ids = contactIds(state, [...declared, ...(draft.phoneFreeze ? draft.phonePending ?? [] : []).flatMap(participants)]);
  const allowed = new Set(commandsForPhase('entities', draft.turnKind));
  const people = new Set(Object.keys(state.npc));
  function commandCheck(command: DomainCommand | undefined, valid: boolean, code: string, message: string) {
    if (valid) return;
    const error = new DataError(code, message);
    if (command) throw new CommandDataError(error, commands.indexOf(command), command.type);
    throw error;
  }
  for (const command of commands) commandCheck(command, allowed.has(command.type), 'STAGE_PERMISSION', '人物与实体阶段命令越权');
  if (state.playMode?.kind === 'adventure') for (const command of commands) {
    if (command.type !== 'CreateNpc' || ids.has(command.npc.id)) continue;
    const field = offscreenCreationViolation(state, command.npc);
    commandCheck(command, !field, 'ENTITY_CONTACT_PERMISSION', `未接触人物不能写入该字段：npc.${field}`);
  }
  const base = draft.phoneFreeze && commands.some(command => command.type === 'RecordPhoneMessage') ? chatBase(state, draft.phonePending ?? [], draft.turnId) : state;
  const entities = commands.length ? projectEntityChanges(base, draft.turnId, commands) : declared.length ? structuredClone(state) : state;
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
      commandCheck(command, ids.has(command.npc.id) || objective, 'ENTITY_CONTACT_PERMISSION', '新人物须列入本回合接触名单');
    } else if ('npcId' in command) {
      const mentionOnly = command.type === 'UpdateNpc' && command.changes.appearedInStory === true &&
        Object.keys(command.changes).length === 1 && !command.affinityChange && !command.activeGoals;
      commandCheck(command, people.has(command.npcId), 'ENTITY_PERSON_MISSING', '人物引用不存在');
      commandCheck(command, ids.has(command.npcId) || mentionOnly, 'ENTITY_CONTACT_PERMISSION', '人物不在本回合接触名单中');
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
      if ('npcId' in edit) checkPerson(edit.npcId);
      if (edit.op === 'pair') { checkPerson(edit.value.leftNpcId); checkPerson(edit.value.rightNpcId); }
      if (edit.op === 'child') { checkPerson(edit.value.parentNpcId); checkPerson(edit.value.childNpcId); }
      if (edit.op === 'discloseChild') checkPerson(edit.childNpcId);
    }
  }
  for (const id of declared) requireData(people.has(id), 'ENTITY_CONTACT_MISSING', '接触名单中的人物不存在');
  markStoryPeople(entities, declared, commands);
  return entities;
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
  for (const command of commands) {
    if (!command || typeof command !== 'object' || !('type' in command) || command.type !== 'SaveTask' ||
        !('task' in command) || !command.task || typeof command.task !== 'object' || !('actorRef' in command.task)) continue;
    if (tasks && 'handoff' in command.task) {
      const handoff = command.task.handoff;
      if (handoff && typeof handoff === 'object' && 'fromTaskId' in handoff && typeof handoff.fromTaskId === 'string') {
        const sourceActor = tasks[handoff.fromTaskId]?.actorRef;
        if (sourceActor?.kind === 'npc' && lost.has(sourceActor.id)) throw new EntityDependencyError('isolated_actor_permission');
      }
    }
    const actor = command.task.actorRef;
    if (actor && typeof actor === 'object' && 'kind' in actor && actor.kind === 'npc' &&
        'id' in actor && typeof actor.id === 'string' && lost.has(actor.id)) throw new EntityDependencyError('isolated_actor_permission');
  }
}

function checkSceneEventDependencies(
  state: GameState, draft: TurnDraft, original: GameState, effective: GameState,
  scene: readonly DomainCommand[], lost: ReadonlySet<string>,
) {
  if (!lost.size) return;
  const events = scene.filter(command => command.type === 'SaveEvent').map(command => command.event);
  const affected = events.filter(event => (state.events[event.id] ?? event).actorRefs.some(ref =>
    ref.kind === 'npc' && lost.has(ref.id) && !state.npc[ref.id]?.onScene));
  if (!affected.length) return;
  // The same Story entry receipt can authorize an existing scene event independently of an NPC.
  const records = { ...state.events, ...Object.fromEntries(events.map(event => [event.id, event])) };
  for (const command of eventInteractionCommands(state, draft, records))
    if (command.type === 'SaveEvent') records[command.event.id] = command.event;
  for (const event of affected) {
    try { validateSceneEventUpdate(state, { ...original, events:records }, event, draft.turnId, draft.story); }
    catch (error) { if (error instanceof DataError) continue; throw error; }
    try { validateSceneEventUpdate(state, { ...effective, events:records }, event, draft.turnId, draft.story); }
    catch (error) {
      if (error instanceof DataError && error.code === 'SCENE_PERMISSION') throw new EntityDependencyError('isolated_actor_permission');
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

// A discarded new dossier cannot receive private notes or descriptive updates.
// Keep actions, money, presence, identity reuse and any explicit Story plan on the strict path.
export function allowsOrphanIsolation(draft: TurnDraft) {
  const story = draft.story;
  return Boolean(story && !story.variableGuide.length && !story.variableGuideReferences?.length &&
    !story.variableGuideRawTruncated && /^\s*(?:\[\s*\])?\s*$/u.test(story.variableGuideRaw ?? ''));
}

export function optionalOrphanUpdate(command: DomainCommand, removed: ReadonlySet<string>, draft: TurnDraft) {
  if (!('npcId' in command) || !removed.has(command.npcId) || !allowsOrphanIsolation(draft)) return false;
  if (command.type === 'RecordNpcMemory') return command.memory.visibility === 'npc_private' && !command.addToKnownInformation;
  return command.type === 'UpdateNpc' && !command.affinityChange && !command.activeGoals &&
    Object.keys(command.changes).length === 1 && command.changes.healthText !== undefined;
}

function assertEntityDependencies(removedIds: ReadonlySet<string>, commands: readonly unknown[]) {
  if (!removedIds.size) return;
  for (const command of commands) {
    if (structuredRefs(command).some(id => removedIds.has(id))) throw new EntityDependencyError('isolated_reference');
    if (!command || typeof command !== 'object') continue;
    for (const [field, value] of Object.entries(command)) {
      if (['npc','location','organization','memory','event','task'].includes(field) && value && typeof value === 'object' &&
          'id' in value && typeof value.id === 'string' && removedIds.has(value.id)) throw new EntityDependencyError('isolated_identity');
    }
  }
}

/** Recompute from immutable candidates and the formal save. Only attributable entity failures may be isolated. */
export function effectiveEntityCandidate(state: GameState, draft: TurnDraft, scene: readonly DomainCommand[],
  clock = effectiveTurnClock(state, draft, scene).endAt) {
  const candidate = draft.entities;
  const removedIds = candidate ? rejectedEntityIds(candidate.result) : new Set<string>();
  const lostWorldActors = new Set<string>();
  if (!candidate) return { commands: [] as DomainCommand[], settlement: undefined, removedIds, lostWorldActors };
  const { result, contactedNpcIds } = candidate;
  const original = result.commands;
  const before = checkEntityCommands(state, draft, contactedNpcIds, original);
  assertEntityDependencies(removedIds, scene);
  if (!original.length) return { commands: original, settlement: result.settlement, removedIds, lostWorldActors };
  const skipped = new Map<DomainCommand, SkippedUpdate>();
  const previous = result.settlement?.skipped ?? [];
  function isolate(command: DomainCommand, field: SkippedUpdate['field'], reason: SkippedUpdate['reason']) {
    const index = sourceIndex(command, original.indexOf(command), previous);
    skipped.set(command, { group: 'entities', commandIndex:index, groupIndex:index, category:'person', field, reason });
    if (command.type === 'CreateNpc') removedIds.add(command.npc.id);
    if (command.type === 'RecordNpcMemory') removedIds.add(command.memory.id);
  }
  for (const command of original) {
    const time = command.type === 'CreateNpc' ? command.npc.lastInteractionAt
      : command.type === 'UpdateNpc' ? command.changes.lastInteractionAt
      : command.type === 'RecordPhoneMessage' ? command.at : command.type === 'RecordNpcMemory' ? command.memory.createdAtGameTime : undefined;
    if (time && Date.parse(time) > Date.parse(clock))
      isolate(command, command.type === 'RecordPhoneMessage' ? 'at' : command.type === 'RecordNpcMemory' ? 'createdAtGameTime' : 'lastInteractionAt', 'time');
  }
  const location = scene.reduce((id, command) =>
    command.type === 'UpdateProtagonist' ? command.changes.locationId ?? id : id, state.protagonist.locationId);
  let commands: DomainCommand[];
  for (;;) {
    commands = original.filter(command => !skipped.has(command));
    for (const command of commands) {
      if (optionalOrphanUpdate(command, removedIds, draft)) isolate(command, undefined, 'dependency');
    }
    commands = commands.filter(command => !skipped.has(command));
    assertEntityDependencies(removedIds, [...commands, ...scene]);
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
    if (!source) throw new EntityDependencyError(sources.length ? 'ambiguous_scene_location' : 'unattributed_scene_location');
    isolate(source, 'locationId', 'constraint');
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
