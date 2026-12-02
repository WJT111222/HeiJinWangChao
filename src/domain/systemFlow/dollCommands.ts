import type { DomainCommand } from '../commands';
import { structuredRefs } from '../commandRefs';
import type { TurnDraft } from '../drafts';
import type { GameState } from '../state';
import type { SkippedUpdate } from '../updateSettlement';
import { isProtagonistOnly, mentionsProtagonistOnly, privateNpcMemory } from './publicity';

type Phase = 'entities' | 'variables' | 'world';
type VariableCandidate = NonNullable<TurnDraft['variables']>;
type WorldResult = NonNullable<TurnDraft['world']>['result'];

// Only the data that actually goes into other people's memories and organization files is inspected.
function organizationText(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(organizationText);
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, item]) =>
    key === 'id' || /Ids?$/.test(key) || key === 'learnedAt' ? [] : organizationText(item));
}

export function dollCommand(state: GameState, command: DomainCommand, phase: Phase): DomainCommand | undefined {
  if (state.system?.templateId !== 'doll') return command;
  const privateId = (id: string) => isProtagonistOnly(state.npc[id]);
  const protectedTarget = 'npcId' in command && privateId(command.npcId);
  if (protectedTarget && (phase === 'world' || command.type === 'RegisterContact' || command.type === 'RecordPhoneMessage')) return;
  if (command.type === 'UpdateNpc' && protectedTarget) {
    const { phoneContact, onScene, locationId } = command.changes;
    const detached = locationId !== undefined && locationId !== state.protagonist.locationId;
    if (phoneContact === undefined && onScene !== false && !detached) return command;
    const changes = { ...command.changes };
    delete changes.phoneContact;
    if (detached) delete changes.locationId;
    if (onScene === false) delete changes.onScene;
    return Object.keys(changes).length || command.affinityChange || command.activeGoals ? { ...command, changes } : undefined;
  }
  if (command.type === 'RecordNpcMemory' && !protectedTarget || command.type === 'CreateNpc') {
    const memories = command.type === 'RecordNpcMemory' ? [command.memory] : [...command.npc.memories,
      ...(command.npc.kind === 'special' ? command.npc.longTermMemories ?? [] : [])];
    const owner = command.type === 'RecordNpcMemory' ? command.npcId : command.npc.id;
    if (memories.some(memory => privateNpcMemory(state, owner, memory))) return;
    if (command.type === 'CreateNpc' && command.npc.knownInformation.some(row => mentionsProtagonistOnly(state, row.text, row.source))) return;
  }
  const org = command.type === 'CreateOrganization' ? command.organization : command.type === 'UpdateOrganization' ? command.changes
    : command.type === 'RecordOrgKnowledge' ? command.entry : command.type === 'RecordOrgRelation' ? { reason: command.reason, relation: command.relation } : undefined;
  if (org && (structuredRefs(org).some(privateId) || mentionsProtagonistOnly(state, ...organizationText(org)))) return;
  if (phase === 'world' && (command.type === 'ApplyHaremBackground' && structuredRefs(command).some(privateId)
    || command.type === 'SaveTask' && command.task.actorRef.kind === 'npc' && privateId(command.task.actorRef.id)
    || command.type === 'SaveEvent' && command.event.actorRefs.some(ref => ref.kind === 'npc' && privateId(ref.id)))) return;
  return command;
}

export function dollVariableResult(state: GameState, result: VariableCandidate['result'], phase: 'entities' | 'variables') {
  if (state.system?.templateId !== 'doll') return result;
  const previous = result.settlement?.skipped ?? [];
  const skipped: SkippedUpdate[] = [];
  const rejected = new Set<string>();
  const accepted = result.commands.map(command => dollCommand(state, command, phase));
  const dependent = new Set<number>();
  function rejectIdentity(command: DomainCommand) {
    if (command.type === 'CreateNpc' && !state.npc[command.npc.id]) rejected.add(command.npc.id);
    if (command.type === 'CreateOrganization' && !state.organizations[command.organization.id]) rejected.add(command.organization.id);
    if (command.type === 'RecordNpcMemory') rejected.add(command.memory.id);
  }
  if (phase === 'entities') {
    result.commands.forEach((command, index) => { if (!accepted[index]) rejectIdentity(command); });
    let priorSize = 0;
    while (rejected.size > priorSize) {
      priorSize = rejected.size;
      accepted.forEach((command, index) => {
        if (!command || !structuredRefs(command).some(id => rejected.has(id))) return;
        accepted[index] = undefined;
        dependent.add(index);
        rejectIdentity(command);
      });
    }
  }
  const commands = result.commands.flatMap((command, index) => {
    const filtered = accepted[index];
    if (filtered === command) return [command];
    const match = /^(?:entity|text)-v1:s\d+:c(\d+)$/.exec(command.commandId);
    let position = match ? Number(match[1]) - 1 : index;
    for (const prior of previous) if (prior.commandIndex <= position) position++;
    skipped.push({ commandIndex: position, groupIndex: position, group: phase,
      category: 'npcId' in command || command.type === 'CreateNpc' ? 'person' : 'world',
      reason: dependent.has(index) ? 'dependency' : 'permission' });
    return filtered ? [filtered] : [];
  });
  if (!skipped.length) return result;
  return { ...result, commands,
    rejectedSuggestions: [...result.rejectedSuggestions, ...[...rejected].map(reference => ({ reason: '实体建档已隔离', reference }))],
    settlement: { ...result.settlement, accepted: phase === 'entities' ? commands.length : commands.filter(c => c.commandId.startsWith('text-v1:')).length,
      skipped: [...previous, ...skipped].sort((a,b) => a.commandIndex - b.commandIndex) } };
}

function dollWorldResult(state: GameState, result: WorldResult) {
  const previous = result.settlement?.skipped ?? [];
  const skipped: SkippedUpdate[] = [];
  let flat = 0, accepted = 0;
  const next = { ...result };
  for (const group of ['worldCommands', 'taskCommands', 'eventCommands'] as const) {
    next[group] = result[group].filter((command, index) => {
      let position = flat++, groupIndex = index;
      for (const prior of previous) {
        if (prior.commandIndex <= position) position++;
        if (prior.group === group && prior.groupIndex <= groupIndex) groupIndex++;
      }
      if (dollCommand(state, command, 'world')) { accepted++; return true; }
      skipped.push({ group, groupIndex, commandIndex: position, category: 'npcId' in command ? 'person' : 'world', reason: 'permission' });
      return false;
    });
  }
  if (!skipped.length) return result;
  next.settlement = { ...result.settlement, accepted, skipped: [...previous, ...skipped].sort((a,b) => a.commandIndex - b.commandIndex) };
  return next;
}

/** Recheck persisted candidate envelopes without mutating their provenance or granting a downstream write. */
export function effectiveDollDraft(state: GameState, draft: TurnDraft): TurnDraft {
  if (state.system?.templateId !== 'doll') return draft;
  let next = draft;
  if (draft.entities) {
    const result = dollVariableResult(state, draft.entities.result, 'entities');
    if (result !== draft.entities.result) {
      const rejected = new Set(result.rejectedSuggestions.filter(row => row.reason === '实体建档已隔离').map(row => row.reference));
      next = { ...next, entities: { ...draft.entities, result, contactedNpcIds: draft.entities.contactedNpcIds.filter(id => !rejected.has(id)) } };
    }
  }
  if (draft.variables) {
    const result = dollVariableResult(state, draft.variables.result, 'variables');
    if (result !== draft.variables.result) next = { ...next, variables: { ...draft.variables, result } };
  }
  if (draft.world) {
    const result = dollWorldResult(state, draft.world.result);
    if (result !== draft.world.result) next = { ...next, world: { ...draft.world, result } };
  }
  return next;
}
