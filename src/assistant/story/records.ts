import { historicalEvent } from '../../domain/events/lifecycle';
import { historyTimeLabel } from '../../domain/history/time';
import { rawNpcMemories } from '../../domain/memories/npcMemory';
import { publicShortMemories } from '../../domain/memories/publicMemory';
import { npcKnowledgeKind } from '../../domain/memories/schema';
import type { GameState } from '../../domain/state';

export const layers = ['short', 'medium', 'long', 'npc', 'timeline', 'event', 'relationship', 'journal'] as const;

export interface StoryRecord {
  path: string;
  layer: typeof layers[number];
  text: string;
  sourceTurnIds: string[];
  perspective: string;
  at?: string;
  visibility?: string;
  knowledgeKind?: string;
  source?: string;
  actors?: string[];
  location?: string;
  locationName?: string;
  event?: string;
  segmentId?: string;
}

type Entry = GameState['memories']['short'][number];
const actorIds = (refs: Entry['affectedEntityRefs']) => refs.map(ref => ref.id);

/** Keep the archive's own point of view. Affected actors aren't necessarily witnesses. */
function memoryRecords(state: GameState, add: (record: StoryRecord) => void) {
  function memory(path: string, layer: StoryRecord['layer'], entry: Omit<Entry, 'createdAtGameTime'> & { createdAtGameTime?: string },
    perspective: string, owner?: string, knowledgeKind?: string, source?: string) {
    add({ path, layer, perspective, knowledgeKind, source, text: entry.text, sourceTurnIds: entry.sourceTurnIds,
      visibility: entry.visibility, at: entry.createdAtGameTime, actors: [...new Set([...actorIds(entry.affectedEntityRefs), ...(owner ? [owner] : [])])] });
  }
  for (const layer of ['short', 'medium', 'long'] as const) {
    state.memories[layer].forEach((entry, i) => memory(`/memories/${layer}/${i}`, layer, entry, '分层摘要'));
  }
  const indexes = new Map(state.journal.map(({ turnId }, index) => [turnId, index]));
  for (const entry of publicShortMemories(state)) {
    if (entry.origin === 'journal') memory(`/journal/${indexes.get(entry.id)}/story/summary`, 'short', entry, '回合摘要');
  }
  for (const npc of Object.values(state.npc)) {
    const owner = `${npc.name} (${npc.id})`;
    rawNpcMemories(npc).forEach((row, i) => memory(`/npc/${npc.id}/memories/${i}`, 'npc', row, owner, npc.id,
      npcKnowledgeKind(row), row.knowledgeSource));
    npc.knownInformation.forEach((row, i) => add({ path: `/npc/${npc.id}/knownInformation/${i}`, layer: 'npc',
      text: row.text, source: row.source, at: row.learnedAt, perspective: owner, actors: [npc.id], sourceTurnIds: [], knowledgeKind: 'unknown' }));
    add({ path: `/npc/${npc.id}/relationshipText`, layer: 'relationship', text: npc.relationshipText,
      perspective: '当前人物档案 · ' + owner, actors: [npc.id], sourceTurnIds: [] });
    if (npc.kind === 'special') npc.relationshipNetwork?.forEach((link, i) => add({
      path: `/npc/${npc.id}/relationshipNetwork/${i}`, layer: 'relationship', perspective: '当前人物关系 · ' + owner,
      text: [link.name, link.relationship, link.description].join(' · '), actors: [npc.id, ...(link.npcId ? [link.npcId] : [])], sourceTurnIds: [],
    }));
  }
  for (const [id, rows] of Object.entries(state.memories.npcSummaries)) {
    rows.forEach((row, i) => memory(`/memories/npcSummaries/${id}/${i}`, 'npc', row, '人物摘要 · ' + id, id,
      row.npcProvenance?.knowledgeKind ?? 'unknown'));
  }
  state.memories.formerNpcMemories?.forEach((archive, index) => {
    const path = '/memories/formerNpcMemories/' + index;
    const perspective = '退场人物 · ' + archive.name;
    archive.memories.forEach((row, i) => memory(`${path}/memories/${i}`, 'npc', row, perspective, undefined,
      npcKnowledgeKind(row), row.knowledgeSource));
    archive.summaries.forEach((row, i) => memory(`${path}/summaries/${i}`, 'npc', row, perspective, undefined, 'unknown'));
    archive.knownInformation.forEach((row, i) => add({ path: `${path}/knownInformation/${i}`, layer: 'npc',
      text: row.text, source: row.source, at: row.learnedAt, perspective, sourceTurnIds: [], knowledgeKind: 'unknown' }));
    archive.relationshipNotes?.forEach((row, i) => add({ path: `${path}/relationshipNotes/${i}`, layer: 'relationship',
      text: row.text, at: row.at, perspective, sourceTurnIds: [row.turnId], visibility: row.visibility }));
  });
}

export function sharedRecords(state: GameState) {
  const rows: StoryRecord[] = [];
  for (const segment of Object.values(state.pureLove?.segments ?? {})) {
    const { id, npcId } = segment;
    function add(path: string, row: { turnId: string; at: string; reason: string }, text: string, correction?: { turnId: string; at: string; reason: string }) {
      rows.push({ path: `/pureLove/segments/${id}/${path}`, layer: 'relationship', segmentId: id, actors: [npcId],
        perspective: '伴侣档案 · ' + (state.npc[npcId]?.name ?? npcId), at: row.at,
        sourceTurnIds: [...new Set([row.turnId, ...(correction ? [correction.turnId] : [])])],
        text: [text, row.reason, correction && `修正于 ${correction.at}（${correction.turnId}）${correction.reason}`].filter(Boolean).join(' · ') });
    }
    segment.history.forEach((row, i) => add('history/' + i, row, [row.status, row.endedBy].filter(Boolean).join(' ')));
    segment.timeline.forEach((row, i) => add('timeline/' + i, row, (row.occurredAt ?? '发生时间未知') + ' ' + row.text, row.correction));
    segment.keepsakes.forEach((row, i) => add('keepsakes/' + i, row,
      [row.obtainedAt, row.name, row.description, row.meaning, row.status].filter(Boolean).join(' · ')));
    for (const key of ['promises', 'jointPlans'] as const) {
      segment[key].forEach((agreement, i) => agreement.history.forEach((row, j) =>
        add(`${key}/${i}/history/${j}`, row, [agreement.id, row.content, row.status].join(' · '))));
    }
  }
  return rows;
}

export function storyRecords(state: GameState) {
  const rows = sharedRecords(state);
  memoryRecords(state, row => rows.push(row));
  for (const member of Object.values(state.harem?.members ?? {})) {
    member.changes.forEach((row, i) => rows.push({ path: `/harem/members/${member.id}/changes/${i}`, layer: 'relationship',
      text: `${row.from ?? '未入册'} → ${row.to ?? '离开'} · ${row.reason}`, actors: [member.id], perspective: '后宫地位',
      at: row.at, sourceTurnIds: [row.turnId] }));
  }
  state.harem?.pairs.forEach((row, i) => rows.push({ path: '/harem/pairs/' + i, layer: 'relationship',
    text: row.relationship + ' · ' + row.reason, actors: [row.leftNpcId, row.rightNpcId], perspective: '后宫关系',
    visibility: row.visibility, at: row.at, sourceTurnIds: [row.turnId] }));
  for (const org of Object.values(state.organizations)) {
    org.relationHistory.forEach((text, i) => rows.push({ path: `/organizations/${org.id}/relationHistory/${i}`,
      layer: 'relationship', text, actors: [org.id], perspective: '组织关系 · ' + org.name, sourceTurnIds: [] }));
  }
  state.timeline.forEach((row, i) => {
    const chronicle = row.chronicle;
    rows.push({ path: '/timeline/' + i, layer: 'timeline', actors: actorIds(row.actorRefs), location: row.locationId,
      event: row.eventId, perspective: '时间线', knowledgeKind: row.knowledgeKind, source: row.sourceText ?? row.sourceRef?.id,
      text: [row.title, row.occurredTimeText, row.summary, chronicle && historyTimeLabel(chronicle.time),
        chronicle?.nature, chronicle?.narrative, chronicle?.locationText].filter(Boolean).join(' · '),
      at: row.occurredAt, sourceTurnIds: [...new Set([row.sourceTurnId, ...(chronicle?.supportingTurnIds ?? [])])] });
  });
  for (const key of ['events', 'retiredEvents'] as const) {
    for (const item of Object.values(state[key])) {
      const event = historicalEvent(state, item.id);
      const path = `/${key}/${item.id}`;
      rows.push({ path, layer: 'event', perspective: key === 'events' ? '世界事件' : '归档事件', event: item.id,
        text: [event?.title, item.status, event?.resolutionText].filter(Boolean).join(' · '),
        visibility: event?.visibility, actors: actorIds(event?.actorRefs ?? []), location: event?.locationId,
        at: event?.startAt ?? item.startAt, sourceTurnIds: item.sourceTurnIds });
      const detail = path + (key === 'events' ? '' : '/detail');
      if (event?.resultKnowledge) {
        for (const kind of ['facts', 'reported', 'suspected'] as const) {
          event.resultKnowledge[kind].forEach((text, index) => rows.push({
            path: `${detail}/resultKnowledge/${kind}/${index}`, layer: 'event', perspective: '事件结果 · ' + event.title,
            event: item.id, knowledgeKind: kind, visibility: event.visibility, text, at: event.resolvedAt,
            actors: actorIds(event.actorRefs), location: event.locationId, sourceTurnIds: item.sourceTurnIds,
          }));
        }
      }
      const known = event?.protagonistKnowledge;
      if (known) rows.push({ path: detail + '/protagonistKnowledge',
        layer: 'event', perspective: '主角已知快照', event: item.id, knowledgeKind: known.knowledgeKind ?? 'unknown',
        text: [known.title, known.status, known.notice, known.resolutionText].filter(Boolean).join(' · '),
        at: known.startAt, sourceTurnIds: [known.worldUpdateTurnId] });
    }
  }
  return rows;
}
