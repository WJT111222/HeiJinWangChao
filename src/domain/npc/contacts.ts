import { isInitialCompanion } from './initialCompanions';
import { currentStanding } from '../harem/schema';
import type { GameState } from '../state';
import { isProtagonistOnly } from '../systemFlow/publicity';

export const importantContactRemovalMessage = '重要联系人，不可删除';

export function hasPhoneContact(state: Pick<GameState, 'npc'>, id: string) {
  const person = state.npc[id];
  return (person?.phoneContact?.status === 'known' || person?.phoneContact?.status === 'invalid')
    && !isProtagonistOnly(person);
}

export function isImportantContact(state: GameState, id: string) {
  const member = state.harem?.members[id];
  return isInitialCompanion(state, id) || state.npc[id]?.kind === 'special'
    || Boolean(member && currentStanding(member) !== null)
    || Boolean(state.harem?.children.some(child => child.visibility === 'player_known'
      && (child.childNpcId === id || child.parentNpcId === id)));
}
