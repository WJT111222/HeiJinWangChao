import type { ActorRef } from '../common';
import type { GameState } from '../state';

export function isProtagonistOnly(npc: { protagonistOnly?: true } | undefined) {
  return npc?.protagonistOnly === true;
}

const word = /[\p{L}\p{N}_]/u;
const han = /\p{Script=Han}/u;
export function namesPerson(field: string, name: string) {
  if (han.test(name) && Array.from(name).length > 1) return field.includes(name);
  for (let start = field.indexOf(name); start >= 0; start = field.indexOf(name, start + name.length)) {
    if (!word.test(field[start - 1] ?? '') && !word.test(field[start + name.length] ?? '')) return true;
  }
  return false;
}

/** Public content may name a person explicitly. The doll has no public identity. */
export function mentionsProtagonistOnly(state: Pick<GameState, 'npc' | 'system'>, ...fields: (string | undefined)[]) {
  if (state.system?.templateId !== 'doll') return false;
  const people = Object.values(state.npc);
  const publicNames = new Set(people.filter(person => !isProtagonistOnly(person))
    .flatMap(person => [person.name, ...person.aliases].map(name => name.trim())));
  for (const npc of people) {
    if (!isProtagonistOnly(npc)) continue;
    const original = state.system.specialFeatures.doll?.name ?? '';
    const names = [npc.name, original, ...npc.aliases].map(name => name.trim()).filter(name => name && !publicNames.has(name));
    for (const field of fields) {
      if (!field) continue;
      if (field.trim() === npc.id || names.some(name => namesPerson(field, name))) return true;
    }
  }
  return false;
}

export function privateNpcMemory(state: GameState, ownerId: string, memory: {
  text: string; knowledgeSource?: string; affectedEntityRefs: readonly ActorRef[];
}) {
  return state.system?.templateId === 'doll' && !isProtagonistOnly(state.npc[ownerId])
    && (memory.affectedEntityRefs.some(ref => ref.kind === 'npc' && isProtagonistOnly(state.npc[ref.id]))
      || mentionsProtagonistOnly(state, memory.text, memory.knowledgeSource));
}
