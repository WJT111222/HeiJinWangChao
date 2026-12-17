import type { GameState } from '../state';

export type DiaryQuery = { segmentId?: string; page?: number; oldestFirst?: boolean; selectedId?: string; anchorId?: string };
const perPage = 12;

// Player-only projection of a validated save. Only one open entry leaves this function in full.
export function diaryPage(state: GameState, query: DiaryQuery) {
  const love = state.pureLove!;
  const turns = new Map(state.journal.map(({ turnId }, i) => [turnId, i]));
  const entries = love.diaries.filter(row => !query.segmentId || row.segmentId === query.segmentId)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at) ||
      (turns.get(a.turnId) ?? -1) - (turns.get(b.turnId) ?? -1));
  const selected = entries.findIndex(row => row.id === query.selectedId);
  const current = selected < 0 ? undefined : entries[selected];
  const reading = current && {
    id: current.id, at: current.at, body: current.body, segmentId: current.segmentId,
    older: selected > 0 ? entries[selected - 1].id : undefined, newer: entries.at(selected + 1)?.id,
  };
  if (!query.oldestFirst) entries.reverse();
  const pages = Math.ceil(entries.length / perPage);
  // A new archive can push the original opener across a page boundary while reading other entries.
  const anchor = query.anchorId ? entries.findIndex(row => row.id === query.anchorId) : -1;
  const page = anchor >= 0 ? Math.floor(anchor / perPage) : Math.max(0, Math.min(query.page ?? 0, pages - 1));
  const rows = entries.slice(page * perPage, (page + 1) * perPage).map(({ id, segmentId, at, body }) => ({
    id, segmentId, at, preview: body.slice(0, 96).split(/\s+/u).join(' ').trim(),
  }));
  return { rows, page, pages, count: entries.length, reading };
}

export type DiaryPage = ReturnType<typeof diaryPage>;
