import { hasSystemCapability } from '../domain/systemFlow/capabilities';
import { z } from 'zod';
import { BookPost, bookCity, bookRefreshScope, bookSources, type BookSource } from '../domain/blackbook';
import type { GameState } from '../domain/state';
import { requireData } from '../domain/common';
import { awaitingPlayerAction } from '../domain/turnCommit';
import { readEffectivePrompt } from '../prompts/loader';
import { AiClient } from '../services/ai/client';
import type { SaveRepository } from '../services/storage/saveRepository';
import { BlackbookObservation, type BlackbookInput } from './blackbookDiagnostics';
import type { StageGuard } from './stageGuard';

const refreshCount = 3;
async function publicBookRules(state: GameState) {
  if (!hasSystemCapability(state.system?.templateId, 'privateCompanion')) return [];
  const content = await readEffectivePrompt('phone.doll_blackbook');
  return content.trim() ? [{ role: 'system' as const, content }] : [];
}

export function refreshBook(repository: SaveRepository, guard: StageGuard, input: BlackbookInput, client = new AiClient()) {
  const scope = bookRefreshScope(input.state, input.instance);
  const observed = new BlackbookObservation(input, 'blackbook-refresh');
  return observed.run(() => guard.run(scope.saveId, async (attempt) => {
    async function currentState() {
      const live = await observed.at('state_read', () => repository.loadGame(scope.saveId));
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
    const response = await observed.generate(client,
      [
        ...(prompt.trim() ? [{ role: 'system' as const, content: prompt }] : []),
        ...await publicBookRules(state),
        { role: 'user', content: JSON.stringify({ worldClock: state.worldClock, city: bookCity(state), topics }) },
      ],
      attempt.signal,
    );
    const posts = observed.readOutput(response, (rows) => {
      const accepted: BookPost[] = [];
      for (const [index, row] of rows.entries()) {
        const post = observed.readRow(BookPost, row, index);
        if (!post.success) continue;
        accepted.push(post.data);
        if (accepted.length === refreshCount) break;
      }
      return accepted;
    });
    await currentState();
    attempt.saving();
    return observed.at('cache_save', () => repository.books.appendRefresh(scope, posts, attempt.signal));
  }));
}

export async function expandBook(
  repository: SaveRepository,
  guard: StageGuard,
  input: BlackbookInput,
  sources: BookSource[],
  client = new AiClient(),
) {
  const observed = new BlackbookObservation(input, 'blackbook-posts');
  const keys = [...new Set(sources.map((s) => s.key))];
  async function check() {
    const live = await observed.at('state_read', () => repository.loadGame(input.state.saveId));
    const visible = observed.at('timeline', () => bookSources(live.state, live.instance ?? null));
    const available = new Map(visible.topics.map((s) => [s.key, s]));
    requireData(
      (live.instance ?? null) === input.instance && keys.every((k) => available.has(k)),
      'DRAFT_CONFLICT',
      '话题已随时间线变化',
    );
    return { live, available };
  }
  return observed.run(async () => {
    await check();
    const cached = await observed.at('cache_read', () => repository.books.read(keys));
    if (keys.every((k) => cached[k])) return cached;
    return guard.run(input.state.saveId, async (attempt) => {
      const { live, available } = await check();
      requireData(
        !live.draft || awaitingPlayerAction(live.state, live.draft),
        'PHONE_TARGET',
        '当前草稿只能浏览已缓存的帖子',
      );
      const current = await observed.at('cache_read', () => repository.books.read(keys));
      const missing = keys.filter((k) => !current[k]).map((k) => available.get(k)!);
      if (!missing.length) return current;
      const wire = missing.map((s, i) => ({ index: i, title: s.title, summary: s.summary, at: s.at }));
      const response = await observed.generate(client,
        [
          {
            role: 'system',
            content:
              '根据给出的公开话题一次生成整批城市氛围帖子，只返回 JSON 数组，按 index 对应。传闻不产生正式事件，不替玩家发帖评论。每项为 {index,post:{author,title,subtitle,body,tags:[字符串],at:带时区ISO时间,location,likes:整数,saves:整数,comments:[{author,text,at,region,likes,byAuthor,replyTo?,replies:[{author,text,at,region,likes,byAuthor,replyTo?}]}]}}。包含自然的楼中楼与作者回复。',
          },
          ...await publicBookRules(live.state),
          { role: 'user', content: JSON.stringify({ worldClock: live.state.worldClock, topics: wire }) },
        ],
        attempt.signal,
      );
      const rowSchema = z.strictObject({
        index: z.number().int().min(0).max(missing.length - 1),
        post: BookPost,
      });
      const entries = observed.readOutput(response, (rows) => {
        const byKey = new Map<string, BookPost>();
        for (const [index, row] of rows.entries()) {
          const entry = observed.readRow(rowSchema, row, index);
          if (!entry.success) continue;
          const key = missing[entry.data.index].key;
          if (!byKey.has(key)) byKey.set(key, entry.data.post);
        }
        return [...byKey].map(([key, post]) => ({ key, post }));
      });
      await check();
      attempt.check();
      attempt.saving();
      await observed.at('cache_save', () => repository.books.fill(entries, attempt.signal));
      return observed.at('cache_read', () => repository.books.read(keys));
    });
  });
}
