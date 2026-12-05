import { z } from 'zod';
import { IdSchema, requireData } from './common';
import type { TurnDraft } from './drafts';
import { equippedItemIds, releaseItemOwnership } from './items/ownership';
import { hasPhoneContact, importantContactRemovalMessage, isImportantContact } from './npc/contacts';
import { GameStateSchema, type GameState } from './state';
import { awaitingPlayerAction } from './turnCommit';

export const listRemoval = z.strictObject({ kind: z.enum(['item', 'contact']), id: IdSchema });
export type ListRemoval = z.infer<typeof listRemoval>;

export const equippedRemovalMessage = '请先卸下该物品';
export const listRemovalBusyMessage = '请先完成或取消当前回合，再整理列表。';

export function canRemoveListEntry(state: GameState, draft?: TurnDraft) {
  return state.turnNumber > 0 && (!draft || awaitingPlayerAction(state, draft));
}

export function removeListEntry(state: GameState, target: ListRemoval): GameState {
  const next = GameStateSchema.parse(state);
  const { id, kind } = listRemoval.parse(target);
  if (kind === 'item') {
    const item = next.items[id];
    requireData(item?.ownerRef?.kind === 'protagonist' && item.ownerRef.id === next.protagonist.id,
      'OWNERSHIP', '此物品已不在背包中');
    requireData(!equippedItemIds(next.protagonist).has(id), 'ITEM_EQUIPPED', equippedRemovalMessage);
    releaseItemOwnership(item);
  } else {
    requireData(hasPhoneContact(next, id), 'PHONE_TARGET', '此人物已不在通讯录中');
    requireData(!isImportantContact(next, id), 'IMPORTANT_CONTACT', importantContactRemovalMessage);
    next.contactNpcIds = next.contactNpcIds.filter(other => other !== id);
    next.phone.removedContactNpcIds = [...(next.phone.removedContactNpcIds ?? []), id];
  }
  return next;
}
