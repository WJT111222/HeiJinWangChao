import { z } from 'zod';
import memory from '../domain/memories/assistantKnowledge';
import love from '../domain/pureLove/assistantKnowledge';
import { diaryPage } from '../domain/pureLove/diaryPage';
import type { GameState } from '../domain/state';
import { cleanText, protectData } from './privacy';
import type { ReadContext } from './readContext';
import { journal, shared } from './story/assistantKnowledge';
import { paging, recall, recallDateScope, recallInput, type Hit } from './story/recall';
import { sharedRecords } from './story/records';
import { defineTool, unavailable, type AssistantTool, type ToolOutput } from './tools';

const segment = { npcId: z.string().optional(), segmentId: z.string().optional() };
type Page = { offset?: number; limit?: number };

// Clean the complete field first. UTF-16 boundaries and continuation offsets refer to the displayed copy.
function slice(text: string, offset: number, length: number) {
  let start = Math.min(offset, text.length);
  if (start > 0 && /[\uDC00-\uDFFF]/u.test(text.charAt(start))) start--;
  let end = Math.min(text.length, start + length);
  if (end < text.length && /[\uD800-\uDBFF]/u.test(text.charAt(end - 1))) end++;
  return { excerpt: text.slice(start, end), start, end, total: text.length,
    nextOffset: end < text.length ? end : undefined, unit: 'utf16' };
}

function original(ctx: ReadContext, page: Page, title: string, path: string, value: string,
  data: object, layer: 'history' | 'diary'): ToolOutput {
  const text = cleanText(value, ctx.secrets);
  const { excerpt, ...range } = slice(text, page.offset ?? 0, Math.min(page.limit ?? 4000, 8000));
  if (!excerpt) return unavailable('所查原文为空或此位置后已无更多内容。');
  return protectData<ToolOutput>({
    evidence: { kind: 'live', layer, title, excerpt, references: [path] },
    data: { ...data, ...range, redacted: text !== value },
  }, ctx.secrets);
}

function excerpts(ctx: ReadContext, page: Page, hits: Hit[], title: string): ToolOutput {
  const offset = page.offset ?? 0;
  const selected = hits.slice(offset, offset + Math.min(page.limit ?? 6, 20));
  if (!selected.length) return unavailable('没有找到对应的正式记录。可调整线索、来源层或时间范围。');
  const excerpts: string[] = [];
  const rows = selected.map(hit => {
    const text = cleanText(hit.text, ctx.secrets);
    const position = hit.matched ? text.toLowerCase().indexOf(hit.matched.toLowerCase()) : 0;
    const { excerpt, start, end, total, unit } = slice(text, Math.max(0, position - 120), 480);
    const { path, layer, perspective, turnNumber, at, actors, source, sourceTurnIds, linkedBy,
      location, locationName, event, visibility, knowledgeKind, segmentId } = hit;
    const truncated = start > 0 || end < total;
    excerpts.push([turnNumber && '第' + turnNumber + '回合', perspective, knowledgeKind, visibility, at, truncated && '摘录', excerpt]
      .filter(Boolean).join(' · '));
    return { path, layer, perspective, turnNumber, at, actors, source, sourceTurnIds, linkedBy,
      location, locationName, event, visibility, knowledgeKind, segmentId, truncated, range: { start, end, total, unit }, redacted: text !== hit.text };
  });
  const next = offset + rows.length;
  return protectData<ToolOutput>({
    evidence: { kind: 'live', layer: rows.every(r => r.layer === 'journal') ? 'history' : 'memory', title,
      excerpt: excerpts.join('\n'), references: rows.map(row => row.path) },
    data: { rows, total: hits.length, nextOffset: next < hits.length ? next : undefined,
      note: '摘录与行序对应。相同来源回合不重复计证。摘要关联不证明人物在场或知情。按 sourceTurnIds 用 journal_read 核实。' },
  }, ctx.secrets);
}

async function readJournal(ctx: ReadContext, state: GameState, args: Page & {
  turnNumber?: number; turnId?: string; field?: 'narrative' | 'playerAction' | 'summary';
}) {
  const index = args.turnNumber ? args.turnNumber - 1 : state.journal.findIndex(row => row.turnId === args.turnId);
  const entry = state.journal[index];
  if (!entry || (args.turnId && args.turnId !== entry.turnId)) return unavailable('未定位到指定的已结算回合。');
  const field = args.field ?? 'narrative';
  const { turnId, scene } = entry;
  let text = field === 'playerAction' ? entry.playerAction : entry.story[field];
  let path = '/journal/' + index + (field === 'playerAction' ? '/playerAction' : '/story/' + field);
  if (field === 'playerAction' && !text && ctx.repository) {
    const actions = await ctx.repository.recentStoryActions(state, state.journal.length - index);
    text = actions[turnId];
    path = 'turnUndo/' + turnId + '/input';
  }
  if (!text) return unavailable('该字段未留存，不能从正文反推玩家原话。');
  const label = { narrative: '正文', summary: '摘要', playerAction: '玩家输入' }[field];
  return original(ctx, args, `第${index + 1}回合 · ${label}`, path, text, { turnId, turnNumber: index + 1, field, scene }, 'history');
}

export function storyTools(ctx: ReadContext): AssistantTool[] {
  return [
    defineTool(memory.capabilities.find(item => item.id === 'memory_recall')!, recallInput, async args => {
      const { state } = await ctx.game();
      const scope = recallDateScope(state, args);
      if ('clarification' in scope) return unavailable(scope.clarification);
      return excerpts(ctx, args, recall(state, scope.filters), '剧情召回');
    }),
    defineTool(journal, z.object({
      turnId: z.string().optional(), turnNumber: z.int().positive().optional(),
      field: z.enum(['narrative', 'summary', 'playerAction']).optional(), ...paging,
    }), async args => readJournal(ctx, (await ctx.game()).state, args)),
    defineTool(shared, z.object({ ...segment, query: z.string().optional(), ...paging }), async args => {
      const { state } = await ctx.game();
      const rows = sharedRecords(state).filter(row => (!args.npcId || row.actors?.includes(args.npcId))
        && (!args.segmentId || args.segmentId === row.segmentId) && (!args.query || row.text.includes(args.query)));
      return excerpts(ctx, args, rows, '纯爱关系与共同经历');
    }),
    defineTool(love.capabilities.find(item => item.id === 'diary_read')!, z.object({
      ...segment, id: z.string().optional().describe('指定归档 ID 读原文。省略时列出预览，page 从 0 起算'),
      page: z.int().nonnegative().optional(), ...paging,
    }), async args => {
      if (!ctx.allowDiary) return unavailable('只有玩家本轮明确要求查看伴侣日记时才能读取归档。');
      const { state } = await ctx.game();
      const archive = state.pureLove;
      if (!archive) return unavailable('没有伴侣日记归档。');
      const diaries = archive.diaries.filter(row => !args.npcId || row.npcId === args.npcId);
      const entries = new Map(diaries.map(row => [row.id, row]));
      const book = diaryPage({ ...state, pureLove: { ...archive, diaries } },
        { selectedId: args.id, segmentId: args.segmentId, page: args.page });
      const path = (id: string) => '/pureLove/diaries/' + archive.diaries.indexOf(entries.get(id)!);
      const meta = (id: string) => {
        const { at, npcId, segmentId, turnId } = entries.get(id)!;
        return { id, at, npcId, segmentId, turnId };
      };
      if (args.id && book.reading) return original(ctx, args, '伴侣归档日记 · ' + book.reading.at,
        path(args.id) + '/body', book.reading.body, meta(args.id), 'diary');
      if (args.id || !book.count || book.page !== (args.page ?? 0)) return unavailable('未找到该伴侣或关系段的指定归档日记。');
      const rows = book.rows.map(row => meta(row.id));
      const previews = rows.map(row => slice(cleanText(entries.get(row.id)!.body, ctx.secrets), 0, 96).excerpt);
      return protectData<ToolOutput>({ evidence: { kind: 'live', layer: 'diary', title: '归档日记预览 · 伴侣视角',
        excerpt: rows.map((row, i) => row.at + ' · ' + previews[i]).join('\n'), references: rows.map(row => path(row.id)) },
        data: { rows, total: book.count, pages: book.pages, page: book.page } }, ctx.secrets);
    }),
  ];
}
