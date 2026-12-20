import { z } from 'zod';
import { historyRecords, searchHistory } from '../../domain/memories/history';
import { recallJournal } from '../../domain/memories/recall';
import { calendarClock, isSupportedTimeZone, preflightClock } from '../../domain/localTime';
import type { GameState } from '../../domain/state';
import { layers, storyRecords, type StoryRecord } from './records';

export const paging = { offset: z.int().nonnegative().optional(), limit: z.int().positive().optional() };
const selector = z.string().optional().describe('稳定 ID 或名称');
const words = new Intl.Segmenter('zh-CN', { granularity: 'word' });
export const recallInput = z.object({
  query: z.string().optional().describe('自然语言线索或原文短语。可配合其他条件定位，默认为按时间浏览'),
  person: selector, location: selector, organization: selector, event: selector,
  from: z.string().optional().describe('带偏移的游戏时间 ISO，或当地日期 YYYY-MM-DD，含起点'),
  to: z.string().optional().describe('含终点'), turnId: z.string().optional(),
  timeZone: z.string().optional().describe('玩家明确指定的 IANA 时区。省略使用当前当地日历，旧档固定东八区'),
  dateBasis: z.literal('recorded').optional().describe('按事件当时记录的当地日期查找'),
  relativeDay: z.enum(['today', 'yesterday']).optional().describe('相对游戏日期；跨时区产生歧义时请再明确日期和时区'),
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

const dateOnly = /^\d{4}-\d{2}-\d{2}$/u;
const isoInstant = /T.*(?:Z|[+-]\d{2}:\d{2})$/u;
const oneDay = 86_400_000;

export function recallDateScope(state: GameState, args: Filters): { filters: Filters } | { clarification: string } {
  if (args.timeZone && !isSupportedTimeZone(args.timeZone))
    return { clarification: '无法识别指定的时区，请提供明确的 IANA 时区或带偏移的游戏时间。' };
  if (!args.relativeDay) return { filters: args };
  if (state.openingTimePending) return { clarification: '开局时间还未确认，请提供明确的日期。' };
  const at = Date.parse(state.worldClock), zone = args.timeZone ?? state.timeZone;
  const local = preflightClock(at, zone)?.slice(0, 10);
  if (!local) return { clarification: '无法确定当前当地日期，请给出明确的日期或时区。' };
  const last = state.journal.at(-1)?.scene;
  if (!args.timeZone && last && last.timeZone !== state.timeZone
    && preflightClock(at, last.timeZone)?.slice(0, 10) !== local)
    return { clarification: '跨区前后此刻对应不同日期。请说明按原所在地还是当前所在地的日期查询。' };
  const day = args.relativeDay === 'today' ? local
    : new Date(Date.parse(local + 'T00:00:00Z') - oneDay).toISOString().slice(0, 10);
  return { filters: { ...args, from: day, to: day } };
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
  const recordedZones = args.dateBasis === 'recorded'
    ? new Map(state.journal.map(entry => [entry.turnId, entry.scene?.timeZone])) : undefined;
  function within(value: string | undefined, row: StoryRecord, at: number, end: boolean) {
    if (!value) return true;
    if (dateOnly.test(value)) {
      const date = (recordedZones && !args.timeZone
        ? calendarClock(row.at!, recordedZones.get(row.sourceTurnIds[0]))
        : preflightClock(at, args.timeZone ?? state.timeZone))?.slice(0, 10);
      return date !== undefined && (end ? date <= value : date >= value);
    }
    const bound = isoInstant.test(value) ? Date.parse(value) : NaN;
    return end ? at <= bound : at >= bound;
  }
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
        if (!Number.isFinite(at) || !within(args.from, row, at, false) || !within(args.to, row, at, true)) return false;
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
