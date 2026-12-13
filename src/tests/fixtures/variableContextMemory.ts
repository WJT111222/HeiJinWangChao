import { npcMemoryState } from './npcMemory';

export const contextNpcId = 'toString';
export const contextStory = {
  turnKind: 'regular',
  narrative: '街上很安静，主角沿着河边散步。',
  summary: '散步',
  variableGuide: [],
} as const;

export function variableContextMemoryState() {
  const state = npcMemoryState();
  const person = state.npc['npc-a'];
  delete state.npc['npc-a'];
  state.npc[contextNpcId] = { ...person, id: contextNpcId, memories: person.memories.map(memory => ({
    ...memory, affectedEntityRefs: [{ kind: 'npc', id: contextNpcId }],
  })) };
  return state;
}
