import { z } from 'zod';
import { historyRecords, searchHistory } from '../../domain/memories/history';
import { recallJournal } from '../../domain/memories/recall';
import type { GameState } from '../../domain/state';
import { layers, storyRecords, type StoryRecord } from './records';

export const paging = { offset: z.int().nonnegative().optional(), limit: z.int().positive().optional() };
const selector = z.string().optional().describe('稳定 ID 或名称');
const words = new Intl.Segmenter('zh-CN', { granularity: 'word' });
export const recallInput = z.object({
  query: z.string().optional().describe('自然语言线索或原文短语。可配合其他条件定位，默认为按时间浏览'),
  person: selector, location: selector, organization: selector, event: selector,
  from: z.string().optional().describe('游戏时间 ISO 或北京时间日期 YYYY-MM-DD，含起点'),
  to: z.string().optional().describe('含终点'), turnId: z.string().optional(),
  layer: z.enum(layers).optional().describe('journal 仅正文，relationship 关系变化，npc 人物独立记忆'),
  oldestFirst: z.boolean().optional(), ...paging,
});
type Filters = z.output<typeof recallInput>;
export interface Hit extends StoryRecord {
  turnNumber?: number;
  score?: number;
  matched?: string;
  linkedBy?: string;
}

function timestamp(value: string, end: boolean) {
  const time = end ? 'T23:59:59.999+08:00' : 'T00:00:00+08:00';
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + time : value);
}

function filtersFor(state: GameState, args: Filters) {
  const selectors: { match: (row: StoryRecord) => boolean; turns: Map<string, string> }[] = [];
  const select = (match: (row: StoryRecord) => boolean) => selectors.push({ match, turns: new Map() });
  if (args.person) {
    const name = args.person;
    const people = [state.protagonist, ...Object.values(state.npc)];
    const ids = new Set(people.filter(p => p.id === name || p.name === name || ('aliases' in p && p.aliases.includes(name))).map(p => p.id));
    select(row => !!row.actors?.some(id => ids.has(id)) || row.perspective === '退场人物 · ' + name);
  }
  if (args.organization) {
    const ids = new Set(Object.values(state.organizations).filter(org =>
      org.id === args.organization || org.name === args.organization).map(org => org.id));
    select(row => !!row.actors?.some(id => ids.has(id)));
  }
  if (args.location) {
    const place = args.location;
    select(row => row.location === place || (row.locationName
      ? row.locationName === place : row.location !== undefined && state.locations[row.location]?.name === place));
  }
  if (args.event) {
    const title = args.event;
    select(row => row.event === title || (row.event !== undefined &&
      (state.events[row.event]?.title === title || state.retiredEvents[row.event]?.detail?.title === title)));
  }
  const from = args.from ? timestamp(args.from, false) : -Infinity;
  const to = args.to ? timestamp(args.to, true) : Infinity;
  return {
    link(row: StoryRecord) {
      for (const filter of selectors) if (filter.match(row)) {
        for (const id of row.sourceTurnIds) filter.turns.set(id, row.path);
      }
    },
    matches(row: StoryRecord) {
      if (args.layer && row.layer !== args.layer) return false;
      if (args.turnId && !row.sourceTurnIds.includes(args.turnId)) return false;
      if (args.from || args.to) {
        const at = Date.parse(row.at ?? '');
        if (!(at >= from && at <= to)) return false;
      }
      return selectors.every(filter => filter.match(row) || (row.layer === 'journal' && filter.turns.has(row.sourceTurnIds[0])));
    },
    paths(turnId: string) {
      return selectors.map(filter => filter.turns.get(turnId));
    },
  };
}

// Names identify candidates, not proof of identity. Keep every match, including namesakes.
function namedEntities(state: GameState, query: string) {
  const ids = new Set<string>();
  if (query) {
    const include = (id: string, ...labels: string[]) => {
      if (id === query || labels.some(label => label === query || (label.length >= 2 && query.includes(label)))) ids.add(id);
    };
    for (const npc of Object.values(state.npc)) include(npc.id, npc.name, ...npc.aliases);
    for (const org of Object.values(state.organizations)) include(org.id, org.name);
    for (const location of Object.values(state.locations)) include(location.id, location.name);
    for (const event of Object.values(state.events)) include(event.id, event.title);
    for (const event of Object.values(state.retiredEvents)) if (event.detail) include(event.id, event.detail.title);
  }
  return (row: StoryRecord) => row.actors?.some(id => ids.has(id)) || (row.event && ids.has(row.event))
    || (row.locationName ? query.includes(row.locationName) : row.location && ids.has(row.location));
}

/** The standard recall ranks older scenes. Search the actual journal as well, including its recent window.
 * A high score due to an unrelated on-scene NPC is not itself an answer to the player's question. */
export function recall(state: GameState, args: Filters) {
  const query = args.query?.trim() ?? '';
  const filters = filtersFor(state, args);
  const order = new Map(state.journal.map(({ turnId }, i) => [turnId, i + 1]));
  const hits: Hit[] = [];
  const links = new Map<string, string>();
  const related = namedEntities(state, query);
  const terms = query ? [...words.segment(query)]
    .filter(part => part.isWordLike && part.segment.length > 1).map(part => part.segment) : [];
  for (const row of storyRecords(state)) {
    // The fallback short memory is a projection of this same journal, never a second event.
    if (!args.layer && row.layer === 'short' && row.path.startsWith('/journal/') && !query) continue;
    filters.link(row);
    const text = query && [row.text, row.source, row.perspective, row.event, row.location, ...(row.actors ?? [])].join(' ');
    const exact = text.includes(query);
    const matched = query && !exact ? terms.find(term => text.includes(term)) : query;
    if (query && !matched && !related(row)) continue;
    if (query) for (const id of row.sourceTurnIds) links.set(id, row.path);
    if (filters.matches(row)) hits.push({ ...row, matched, score: query ? (exact ? 20 : 5) : 0 });
  }
  if (!args.layer || args.layer === 'journal') {
    const direct = new Map(query ? searchHistory(historyRecords(state.journal), query).map(row => [row.turnId, row]) : []);
    const recalled = new Map(query ? recallJournal(state, state.memories.immediateWindowSize,
      { stage: 'story', playerInput: query }).recalledTurns.map(row => [row.turnId, row]) : []);
    state.journal.forEach(({ turnId, story, scene, relatedActorRefs }, i) => {
      const row: Hit = { path: `/journal/${i}/story/narrative`, layer: 'journal', sourceTurnIds: [turnId], turnNumber: i + 1,
        text: story.narrative, perspective: '已结算正文', at: scene?.worldClock, locationName: scene?.locationAtTurn?.name,
        actors: relatedActorRefs.map(ref => ref.id), location: scene?.locationAtTurn?.id ?? scene?.locationId };
      if (!filters.matches(row)) return;
      const directHit = direct.get(turnId);
      const recallHit = recalled.get(turnId);
      const exact = !!query && row.text.includes(query);
      const matched = exact ? query : directHit?.matchedTerms.find(term => row.text.includes(term))
        ?? recallHit?.matchedTopicTerms.find(term => query.includes(term))
        ?? terms.find(term => row.text.includes(term));
      if (query && !exact && !matched && !directHit && !links.has(turnId) && !related(row)) return;
      const linkedBy = [...new Set([...filters.paths(turnId), links.get(turnId)].filter(Boolean))].join('、');
      hits.push({ ...row, matched, linkedBy: linkedBy || undefined,
        score: (exact ? 50 : 0) + (matched ? 10 : 0) + Math.min(directHit?.score ?? 0, 20) + Math.min(recallHit?.score ?? 0, 100) / 10 });
    });
  }
  const position = (hit: Hit) => hit.sourceTurnIds.reduce((pos, id) => Math.max(pos, order.get(id) ?? 0), 0);
  return hits.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)
    || (args.oldestFirst ? 1 : -1) * (position(a) - position(b)));
}
