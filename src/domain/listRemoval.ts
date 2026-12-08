import { z } from 'zod';
import { IdSchema, requireData } from './common';
import type { TurnDraft } from './drafts';
import { equippedItemIds } from './items/ownership';
import { detachLocationReferences } from './locationRemoval';
import { hasPhoneContact, importantContactRemovalMessage, isImportantContact } from './npc/contacts';
import { detachNpcReferences } from './npc/removal';
import { GameStateSchema, type GameState } from './state';
import { participants, type PhoneOperation } from './phoneChat';
import { awaitingPlayerAction } from './turnCommit';

export const listRemoval = z.strictObject({ kind: z.enum(['item', 'contact', 'npc', 'location']), id: IdSchema });
export type ListRemoval = z.infer<typeof listRemoval>;

export const equippedRemovalMessage = '请先卸下该物品';
export const listRemovalBusyMessage = '请先完成或取消当前回合，再整理列表。';

export function canRemoveListEntry(state: GameState, draft?: TurnDraft) {
  return state.turnNumber > 0 && (!draft || awaitingPlayerAction(state, draft));
}

const pendingContactMessage = '该联系人有待结算聊天，请先完成或取消相关操作。';

export function pendingContactRemovalReason(pending: readonly PhoneOperation[], id: string) {
  return pending.some(operation => participants(operation).includes(id)) ? pendingContactMessage : undefined;
}

export function removeListEntry(state: GameState, target: ListRemoval, draft?: TurnDraft): GameState {
  const next = GameStateSchema.parse(state);
  const { id, kind } = listRemoval.parse(target);
  if (kind === 'npc') {
    detachNpcReferences(next, id, draft);
    return GameStateSchema.parse(next);
  }
  if (kind === 'location') {
    requireData(canRemoveListEntry(next, draft), 'STORY_BUSY', listRemovalBusyMessage);
    detachLocationReferences(next, id);
    return GameStateSchema.parse(next);
  }
  if (kind === 'item') {
    const item = next.items[id];
    requireData(item?.ownerRef?.kind === 'protagonist' && item.ownerRef.id === next.protagonist.id,
      'OWNERSHIP', '此物品已不在背包中');
    requireData(!equippedItemIds(next.protagonist).has(id), 'ITEM_EQUIPPED', equippedRemovalMessage);
    delete next.items[id];
  } else {
    requireData(hasPhoneContact(next, id), 'PHONE_TARGET', '此人物已不在通讯录中');
    requireData(!isImportantContact(next, id), 'IMPORTANT_CONTACT', importantContactRemovalMessage);
    requireData(!pendingContactRemovalReason(draft?.phonePending ?? [], id), 'PHONE_PENDING', pendingContactMessage);
    delete next.npc[id].phoneContact;
    delete next.phone.threads[id];
    next.phone.scheduled = next.phone.scheduled.filter(message => message.npcId !== id);
    next.contactNpcIds = next.contactNpcIds.filter(other => other !== id);
  }
  return next;
}
