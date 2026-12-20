import { personAge } from '../birthdays';
import { npcMemoryPolicy, rawNpcMemories } from '../memories/npcMemory';
import { npcKnowledgeKind } from '../memories/schema';
import type { NPC } from '../npc/schema';
import type { GameState } from '../state';
import { isProtagonistOnly, refersToProtagonistOnly } from '../systemFlow/publicity';
import { windowed } from './projection';
import type { PartnerSegment } from './schema';

type PersonalMemory = NPC['memories'][number] | GameState['memories']['npcSummaries'][string][number];

function authorMemories(state: GameState, author: NPC, turns: ReadonlySet<string>) {
  const now = Date.parse(state.worldClock);
  const visible = (row: PersonalMemory) => row.visibility !== 'internal' && Date.parse(row.createdAtGameTime) <= now &&
    !refersToProtagonistOnly(state, row.affectedEntityRefs);
  const select = <T extends PersonalMemory>(rows: T[], limit: number) => windowed(rows,
    row => ({ at: row.createdAtGameTime, turnId: row.sourceTurnIds[0] }), turns,
    row => row.sourceTurnIds.some(id => turns.has(id)), limit,
  );
  // NPC memories keep their own access and provenance. The parallel knownInformation index does not.
  const raw = rawNpcMemories(author).filter(visible);
  const memories = select(raw, npcMemoryPolicy.contextRawLimit).map(row => ({
    at: row.createdAtGameTime, text: row.text, knowledgeKind: npcKnowledgeKind(row), knowledgeSource: row.knowledgeSource,
  }));

  // GameState validates the owner, knowledge and source links. Older summaries may lack provenance.
  const table = state.memories.npcSummaries;
  const summaries = Object.hasOwn(table, author.id) ? table[author.id].filter(row =>
    visible(row) && row.npcProvenance?.sourceVisibility !== 'internal') : [];
  const sources = new Map(raw.map(row => [row.id, row.knowledgeSource]));
  const longTermMemories = select(summaries, npcMemoryPolicy.contextSummaryLimit).map(row => ({
    at: row.createdAtGameTime, text: row.text, knowledgeKind: row.npcProvenance?.knowledgeKind ?? 'unknown',
    knowledgeSources: row.npcProvenance && [...new Set(row.npcProvenance.sourceMemoryIds.map(id => sources.get(id)).filter(Boolean))],
  }));
  return { memories, longTermMemories };
}

export function diaryAuthor(state: GameState, segment: PartnerSegment, turns: ReadonlySet<string>) {
  const author = state.npc[segment.npcId];
  // A child remains part of this author's family across episodes with the same person.
  const children = state.pureLove!.children.filter(row => row.parentNpcId === author.id &&
    row.visibility === 'player_known' && !isProtagonistOnly(state.npc[row.childNpcId]))
    .map(row => {
      const child = state.npc[row.childNpcId];
      return { name: child.name, age: personAge(child, state.worldClock, state), gender: child.gender,
        kinship: row.kinship, bornAt: row.bornAt, protagonistParentage: row.protagonistParentage };
    });
  return {
    npc: {
      name: author.name, aliases: author.aliases, age: personAge(author, state.worldClock, state), gender: author.gender,
      identity: author.identity, appearance: author.appearance, health: author.healthText, skills: author.skills,
      temperament: author.temperament, background: author.background, addressing: author.addressing,
      location: author.locationId && state.locations[author.locationId]?.name,
      usualLocations: author.usualLocations?.map(row => ({ role: row.role, name: state.locations[row.locationId]?.name })),
      ...authorMemories(state, author, turns),
      ...(author.kind === 'special' ? {
        experience: author.detailedBackground, habits: author.habits, goals: author.activeGoals,
        relationshipNetwork: author.relationshipNetwork?.filter(row => !row.npcId || !isProtagonistOnly(state.npc[row.npcId]))
          .map(({ name, relationship, description }) => ({ name, relationship, description })),
      } : {}),
    },
    children,
  };
}
