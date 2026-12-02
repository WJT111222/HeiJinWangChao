import { z } from 'zod';
import { BookPost, bookCity, bookRefreshScope, bookSources, type BookSource } from '../domain/blackbook';
import { requireData } from '../domain/common';
import { awaitingPlayerAction } from '../domain/turnCommit';
import { readEffectivePrompt } from '../prompts/loader';
import { AiClient } from '../services/ai/client';
import { AiError } from '../services/ai/errors';
import { requestSnapshot } from '../services/ai/snapshot';
import { embeddedJson } from '../services/validation/embeddedJson';
import type { SaveRepository } from '../services/storage/saveRepository';
import type { sendPrivateChat } from './phoneChat';
import type { StageGuard } from './stageGuard';

type Input = Omit<Parameters<typeof sendPrivateChat>[2], 'npcId' | 'text'>;

const refreshCount = 3;
type Operation = 'refresh' | 'expand';

function readBookOutput<T>(text: string, operation: Operation, accept: (rows: readonly unknown[]) => T[]): T[] {
  let foundJson = false;
  for (const json of embeddedJson(text)) {
    foundJson = true;
    const rows = Array.isArray(json) ? json : 'posts' in json && Array.isArray(json.posts) ? json.posts : [json];
    const accepted = accept(rows);
    if (accepted.length) return accepted;
  }
  throw new AiError('invalid_output', undefined, { fieldPath: `blackbook.${operation}.${foundJson ? 'posts' : 'json'}` });
}

export function refreshBook(repository: SaveRepository, guard: StageGuard, input: Input, client = new AiClient()) {
  const scope = bookRefreshScope(input.state, input.instance);
  return guard.run(scope.saveId, async (attempt) => {
    async function currentState() {
      const live = await repository.loadGame(scope.saveId);
      requireData(bookRefreshScope(live.state, live.instance ?? null).version === scope.version,
        'DRAFT_CONFLICT', '城市状态已变化，请重新打开小黑书。');
      requireData(!live.draft || awaitingPlayerAction(live.state, live.draft),
        'PHONE_TARGET', '当前草稿只能浏览已缓存的帖子');
      attempt.check();
      return live.state;
    }
    const prompt = await readEffectivePrompt('phone.blackbook_refresh');
    const state = await currentState();
    const topics = bookSources(state, input.instance).topics.slice(0, 5)
      .map(({ title, summary }) => ({ title, summary }));
    const response = await client.generate(
      requestSnapshot(input.config, 'phone', input.vault, { route: 'blackbook' }),
      [
        ...(prompt.trim() ? [{ role: 'system' as const, content: prompt }] : []),
        { role: 'user', content: JSON.stringify({ worldClock: state.worldClock, city: bookCity(state), topics }) },
      ],
      { signal: attempt.signal, stream: false, timeoutSeconds: input.settings.runtime.timeoutSeconds },
    );
    const posts = readBookOutput(response.text, 'refresh', (rows) => {
      const accepted: BookPost[] = [];
      for (const row of rows) {
        const post = BookPost.safeParse(row);
        if (!post.success) continue;
        accepted.push(post.data);
        if (accepted.length === refreshCount) break;
      }
      return accepted;
    });
    await currentState();
    attempt.saving();
    return repository.books.replaceRefresh(scope, posts, attempt.signal);
  });
}

export async function expandBook(
  repository: SaveRepository,
  guard: StageGuard,
  input: Input,
  sources: BookSource[],
  client = new AiClient(),
) {
  const keys = [...new Set(sources.map((s) => s.key))];
  async function check() {
    const live = await repository.loadGame(input.state.saveId);
    const visible = bookSources(live.state, live.instance ?? null);
    const available = new Map([...visible.topics, ...visible.hot].map((s) => [s.key, s]));
    requireData(
      (live.instance ?? null) === input.instance && keys.every((k) => available.has(k)),
      'DRAFT_CONFLICT',
      '话题已随时间线变化',
    );
    return { live, available };
  }
  await check();
  const cached = await repository.books.read(keys);
  if (keys.every((k) => cached[k])) return cached;
  return guard.run(input.state.saveId, async (attempt) => {
    const { live, available } = await check();
    requireData(
      !live.draft || awaitingPlayerAction(live.state, live.draft),
      'PHONE_TARGET',
      '当前草稿只能浏览已缓存的帖子',
    );
    const current = await repository.books.read(keys);
    const missing = keys.filter((k) => !current[k]).map((k) => available.get(k)!);
    if (!missing.length) return current;
    const wire = missing.map((s, i) => ({ index: i, title: s.title, summary: s.summary, at: s.at }));
    const response = await client.generate(
      requestSnapshot(input.config, 'phone', input.vault, { route: 'blackbook' }),
      [
        {
          role: 'system',
          content:
            '根据给出的公开话题一次生成整批城市氛围帖子，只返回 JSON 数组，按 index 对应。传闻不产生正式事件，不替玩家发帖评论。每项为 {index,post:{author,title,subtitle,body,tags:[字符串],at:带时区ISO时间,location,likes:整数,saves:整数,comments:[{author,text,at,region,likes,byAuthor,replyTo?,replies:[{author,text,at,region,likes,byAuthor,replyTo?}]}]}}。包含自然的楼中楼与作者回复。',
        },
        { role: 'user', content: JSON.stringify({ worldClock: live.state.worldClock, topics: wire }) },
      ],
      { signal: attempt.signal, stream: false, timeoutSeconds: input.settings.runtime.timeoutSeconds },
    );
    const rowSchema = z.strictObject({
      index: z.number().int().min(0).max(missing.length - 1),
      post: BookPost,
    });
    const entries = readBookOutput(response.text, 'expand', (rows) => {
      const byKey = new Map<string, BookPost>();
      for (const row of rows) {
        const entry = rowSchema.safeParse(row);
        if (!entry.success) continue;
        const key = missing[entry.data.index].key;
        if (!byKey.has(key)) byKey.set(key, entry.data.post);
      }
      return [...byKey].map(([key, post]) => ({ key, post }));
    });
    await check();
    attempt.check();
    attempt.saving();
    await repository.books.fill(entries, attempt.signal);
    return repository.books.read(keys);
  });
}
