import type { AiMessage } from '../services/ai/protocols';
import { isCustomCityId, openingCity } from '../domain/openingCity';
import { contextMessage, promptTime, type ComposeInput } from '../prompts/context';
import type { sharedContext } from '../prompts/sharedContext';
import type { StoryMaterials, MaterialSlot } from './messages';

export function storyMaterials(
  input: ComposeInput,
  context: Record<string, unknown>,
  worldview: string,
): StoryMaterials {
  const { state } = input;
  const { SAVE_STATE, MEMORY_CONTEXT, ...facts } = context as ReturnType<typeof sharedContext> &
    Record<string, unknown>;
  const { protagonist, memories, worldClock, timeZone, ...world } = SAVE_STATE;
  const { worldWeekday: weekday, ...clock } = promptTime({ worldClock, timeZone });
  const { long, ...otherMemories } = memories;
  const { recentTurns, ...recall } = MEMORY_CONTEXT;
  delete facts.PLAYER_ACTION;
  const creation = facts.CREATION_PROFILE as { companion?: unknown; companions?: unknown; companionContext?: string } | undefined;
  delete facts.CREATION_PROFILE;
  const opening = facts.OPENING_TIME as Record<string, unknown> | undefined;
  if (opening) {
    const copy = { ...opening };
    delete copy.playerPreference;
    delete copy.playerBackground;
    facts.OPENING_TIME = copy;
  }
  const history: AiMessage[] = [];
  const summaries = new Map<number, string>();
  for (const turn of recentTurns) {
    const action = input.historyActions?.[turn.turnId];
    if (action) history.push({ role: 'user', content: action });
    if (turn.summary) summaries.set(history.length, turn.summary);
    history.push({ role: 'assistant', content: turn.narrative });
  }
  history.push({ role: 'user', content: input.userInput });
  // An unfamiliar destination may have only a location name. Never substitute the city of origin.
  let city: string | undefined;
  const visited = new Set<string>();
  let location = state.locations[protagonist.locationId];
  while (location && !visited.has(location.id)) {
    visited.add(location.id);
    if (openingCity(location.id) || isCustomCityId(location.id) || location.parentId === 'china'
      || location.parentId?.startsWith('geo-country-')) {
      city = location.name;
      break;
    }
    if (!location.parentId) break;
    location = state.locations[location.parentId];
  }
  const scene = Object.values(state.npc).filter((n) => n.onScene);
  return {
    user: protagonist.name,
    char: scene.map((n) => n.name).join('、'),
    history,
    summaries,
    markers: {
      charDescription: worldview,
      charPersonality: '',
      dialogueExamples: '',
      enhanceDefinitions: '',
      personaDescription: contextMessage({ protagonist }),
      scenario: contextMessage({
        ...clock,
        weekday,
        city,
        location: state.locations[protagonist.locationId]?.name,
      }),
      worldInfoBefore: contextMessage({
        ...facts,
        SAVE_STATE: { ...world, memories: otherMemories },
        MEMORY_CONTEXT: recall,
        ...(creation?.companions ? { companions: creation.companions, companionContext: creation.companionContext }
          : { companion: creation?.companion }),
      }),
      worldInfoAfter: long.length ? contextMessage({ long }) : '',
    } satisfies Record<MaterialSlot, string>,
  };
}
