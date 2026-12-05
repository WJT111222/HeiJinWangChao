import { currentStanding } from '../harem/schema';
import type { GameState } from '../state';
import { isProtagonistOnly } from '../systemFlow/publicity';

export const importantContactRemovalMessage = '重要联系人，不可删除';

export function hasPhoneContact(state: Pick<GameState, 'npc' | 'phone'>, id: string) {
  const person = state.npc[id];
  return (person?.phoneContact?.status === 'known' || person?.phoneContact?.status === 'invalid')
    && !isProtagonistOnly(person) && !state.phone.removedContactNpcIds?.includes(id);
}

export function isImportantContact(state: GameState, id: string) {
  const member = state.harem?.members[id];
  return id === state.initialCompanionId || state.npc[id]?.kind === 'special'
    || Boolean(member && currentStanding(member) !== null)
    || Boolean(state.harem?.children.some(child => child.visibility === 'player_known'
      && (child.childNpcId === id || child.parentNpcId === id)));
}

// An explicit newly known number can put the person back in the phone book.
export function restorePhoneContact(state: GameState, id: string) {
  const removed = state.phone.removedContactNpcIds;
  if (!removed?.includes(id)) return;
  const rest = removed.filter(other => other !== id);
  if (rest.length) state.phone.removedContactNpcIds = rest;
  else delete state.phone.removedContactNpcIds;
}
