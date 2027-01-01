import { hasSystemCapability } from './capabilities';
import type { ActorRef } from '../common';
import type { GameState } from '../state';

export function isProtagonistOnly(npc: { protagonistOnly?: true } | undefined) {
  return npc?.protagonistOnly === true;
}

export function refersToProtagonistOnly(state: Pick<GameState, 'npc'>, refs: readonly ActorRef[]) {
  return refs.some(ref => ref.kind === 'npc' && isProtagonistOnly(state.npc[ref.id]));
}

export function privateNpcMemory(state: GameState, ownerId: string, memory: { affectedEntityRefs: readonly ActorRef[] }) {
  return hasSystemCapability(state.system?.templateId, 'privateCompanion') && !isProtagonistOnly(state.npc[ownerId])
    && refersToProtagonistOnly(state, memory.affectedEntityRefs);
}
