import { z } from 'zod';
import { estimateTokens } from '../prompts/statistics';
import type { AiMessage } from '../services/ai/protocols';
import { conversations } from './assistantKnowledge';
import type { Turn } from './chatTypes';
import { cleanText } from './privacy';
import { toolLike } from './toolSurface';
import { defineTool, unavailable } from './tools';

// Older clients could save a leaked envelope as a successful answer.
// Keep those turns on disk but never replay their contents to the model.
function isConversation(turn: Turn) {
  return turn.status === 'done' && !toolLike(turn.answer);
}

function sourceIndex(turn: Turn) {
  return turn.receipts.map(({ ref, evidence: { title, kind, layer, knowledgeId, references, buildId, owner, readAt } }) =>
    ({ ref, title, kind, layer, knowledgeId, references: references.slice(0, 5), buildId, owner, readAt }));
}

function terms(query: string) {
  const words = query.toLowerCase().match(/[a-z0-9_-]+|[\p{Script=Han}]+/gu) ?? [];
  return [...new Set(words.flatMap(word => !/\p{Script=Han}/u.test(word) || word.length < 3
    ? [word] : Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2))))];
}

function match(text: string, query: string, keys: string[]) {
  const lower = text.toLowerCase();
  const exact = lower.indexOf(query.toLowerCase());
  if (exact !== -1) return { score: keys.length + 1, start: exact };
  let score = 0, start = lower.length;
  for (const key of keys) {
    const pos = lower.indexOf(key);
    if (pos < 0) continue;
    score++;
    start = Math.min(start, pos);
  }
  return { score, start: score ? start : 0 };
}

/** A soft budget for past turns only. The current question and active tool chain are never truncated here. */
export function conversationHistory(previous: readonly Turn[], query: string, secrets: readonly string[], target = 6000) {
  const turns = previous.filter(isConversation);
  const keys = terms(query);
  const ranked = turns.map((turn, i) => {
    const { score, start } = match(turn.question + '\n' + turn.answer, query, keys);
    return { turn, i, start, score: i >= turns.length - 2 ? Infinity : score };
  }).sort((a, b) => b.score - a.score || b.i - a.i);
  const selected = new Map<number, AiMessage[]>();
  let tokens = 0;
  for (const { turn, i, start } of ranked) {
    const remaining = target - tokens;
    if (remaining < 180 && selected.size) break;
    const refs = sourceIndex(turn);
    const index = refs.length ? '\n这次答复的来源索引 ' + JSON.stringify(refs) : '';
    let question = turn.question;
    let answer = turn.answer + index;
    if (estimateTokens(question + answer).estimatedTokens > remaining) {
      // Reserve room for other relevant exchanges. The full turn remains addressable locally.
      const width = Math.max(80, Math.floor(remaining / 5));
      const from = Math.max(0, start - turn.question.length - Math.floor(width / 3));
      question = question.slice(0, width);
      answer = turn.answer.slice(from, from + width) + '\n[会话摘录，完整问答和来源可用 conversation_search 按 id 查询 ' + turn.id + ']'
        + (refs.length ? '\n' + refs.slice(0, 4).map(row => row.ref + ' ' + (row.knowledgeId ?? row.title)).join('、').slice(0, width) : '');
    }
    tokens += estimateTokens(question + answer).estimatedTokens;
    selected.set(i, [{ role: 'user', content: cleanText(question, secrets) }, { role: 'assistant', content: cleanText(answer, secrets) }]);
  }
  return [...selected.keys()].sort((a, b) => a - b).flatMap(i => selected.get(i)!);
}

export function conversationTool(previous: readonly Turn[], secrets: readonly string[]) {
  const turns = previous.filter(isConversation);
  return defineTool(conversations, z.object({
    query: z.string().optional(), id: z.string().optional(), offset: z.int().nonnegative().optional(),
  }), async ({ query = '', id, offset = 0 }) => {
    if (id) {
      const turn = turns.find(row => row.id === id);
      if (!turn) return unavailable('当前会话没有这条已完成问答。');
      const full = cleanText(turn.question + '\n' + turn.answer, secrets);
      if (offset >= full.length) return unavailable('已读至该问答末尾。');
      const end = offset + 2000;
      return {
        evidence: { kind: 'live', layer: 'conversation', title: '会话摘录 · 非正式剧情',
          excerpt: full.slice(offset, end), references: [id] },
        data: { id, offset, nextOffset: end < full.length ? end : undefined, sources: sourceIndex(turn) },
      };
    }
    const keys = terms(query);
    const hits = turns.map((turn, i) => {
      const text = turn.question + '\n' + turn.answer;
      return { turn, i, text, ...match(text, query, keys) };
    }).filter(hit => hit.score).sort((a, b) => b.score - a.score || b.i - a.i);
    const rows = hits.slice(offset, offset + 5).map(({ turn, text, start }) => ({
      id: turn.id, excerpt: cleanText(text, secrets).slice(Math.max(0, start - 100), start + 220),
    }));
    if (!rows.length) return unavailable('本会话内没有匹配的已完成问答。');
    return {
      evidence: { kind: 'live', layer: 'conversation', title: '以往讨论 · 非正式剧情',
        excerpt: rows.map(row => row.excerpt).join('\n'), references: rows.map(row => row.id) },
      data: { rows, nextOffset: hits.length > offset + rows.length ? offset + rows.length : undefined },
    };
  });
}
