import { allEntityIds } from '../commands';
import type { GameState } from '../state';
import { hasSystemCapability } from './capabilities';
import { isProtagonistOnly } from './publicity';
import { createSystemConfig } from './templates';

export { isProtagonistOnly as isSystemDoll } from './publicity';

export function systemDollId(state: Pick<GameState, 'system'>) {
  return hasSystemCapability(state.system?.templateId, 'privateCompanion') ? state.system.specialFeatures.doll?.npcId : undefined;
}

/** Allocate the actor during creation, before the first model request. The save owns its identity. */
export function initializeSystemDoll(state: GameState) {
  const system = state.system;
  if (!hasSystemCapability(system?.templateId, 'privateCompanion')) return;
  const defaults = createSystemConfig('doll').specialFeatures.doll!;
  const doll = system.specialFeatures.doll ??= defaults;
  if (doll.npcId && isProtagonistOnly(state.npc[doll.npcId])) return;
  const taken = new Set([...allEntityIds(state), ...Object.values(state.npc).map(npc => npc.identityKey)]);
  let id = 'system-doll';
  for (let index = 1; taken.has(id); index++) id = 'system-doll-' + index;
  doll.npcId = id;
  doll.name = doll.name.trim() || defaults.name;
  state.npc[id] = {
    id, identityKey: id, kind: 'ordinary', name: doll.name, aliases: [], gender: 'female',
    protagonistOnly: true, identity: '系统灵偶', appearance: doll.appearance, temperament: doll.personality,
    skills: [], affinity: 0, affinityConfirmed: true, relationshipText: '主角的系统灵偶',
    onScene: true, locationId: state.protagonist.locationId, memories: [], knownInformation: [],
  };
}
