import { z } from 'zod';
import { TextSchema } from '../common';
import { isInitialCompanion } from './initialCompanions';
import { currentStanding } from '../harem/schema';
import type { GameState } from '../state';
import type { DomainCommand } from '../commands';
import { isProtagonistOnly } from '../systemFlow/publicity';

export const importantContactRemovalMessage = '重要联系人，不可删除';

export const phoneContactLabels = {
  known: '已添加联系人',
  unknown: '未添加联系人',
  invalid: '联系方式失效',
} as const;

export const phoneContactPath = 'npc[id].phoneContact';
export const RegisterContactInputSchema = z.strictObject({ reason: TextSchema.optional() });

export function isPhoneContactCommand(command: DomainCommand) {
  return command.type === 'RegisterContact' ||
    (command.type === 'UpdateNpc' && command.changes.phoneContact !== undefined &&
      Object.keys(command.changes).length === 1 && !command.affinityChange && !command.activeGoals);
}

export function isRegisteredPhoneContact(contact: GameState['npc'][string]['phoneContact']) {
  return contact?.status === 'known' || contact?.status === 'invalid';
}

export function phoneRegistrations(commands: readonly DomainCommand[]) {
  const registered = new Set<string>();
  for (const command of commands) {
    if (command.type === 'CreateNpc' && isRegisteredPhoneContact(command.npc.phoneContact)) registered.add(command.npc.id);
    if (command.type === 'RegisterContact' ||
        command.type === 'UpdateNpc' && isPhoneContactCommand(command) && isRegisteredPhoneContact(command.changes.phoneContact))
      registered.add(command.npcId);
  }
  return registered;
}

export function setNpcPhoneContact(state: GameState, person: GameState['npc'][string], contact: NonNullable<GameState['npc'][string]['phoneContact']>) {
  person.phoneContact = contact;
  if (!isRegisteredPhoneContact(contact)) {
    state.contactNpcIds = state.contactNpcIds.filter(id => id !== person.id);
  } else if (!state.contactNpcIds.includes(person.id)) {
    state.contactNpcIds.push(person.id);
  }
}

export function hasPhoneContact(state: Pick<GameState, 'npc'>, id: string) {
  const person = state.npc[id];
  return isRegisteredPhoneContact(person?.phoneContact)
    && !isProtagonistOnly(person);
}

export function isImportantContact(state: GameState, id: string) {
  const member = state.harem?.members[id];
  return isInitialCompanion(state, id) || state.npc[id]?.kind === 'special'
    || Boolean(member && currentStanding(member) !== null)
    || Boolean(state.harem?.children.some(child => child.visibility === 'player_known'
      && (child.childNpcId === id || child.parentNpcId === id)));
}
