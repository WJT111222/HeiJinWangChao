import type { Turn } from './chatTypes';
import { conversationTool } from './conversation';
import { diagnosticTools } from './diagnosticTools';
import { knowledgeTools } from './knowledgeTools';
import { createLibrary } from './library';
import { saveTools } from './saveTools';
import { settingsTools } from './settingsTools';
import { storyTools } from './storyTools';
import { worldbookTools } from './worldbookTools';
import { StaleRead, type ReadContext, type ReadGame } from './readContext';
import type { AssistantTool, ToolOutput } from './tools';

export type ReadHost = Pick<ReadContext, 'scope' | 'repository' | 'settings' | 'workflow'>;

// The user can also name either source explicitly in the composer. Never derive consent from
// model arguments, prior messages, prompt resources, imported books, or the contents of a save.
export function requestedSources(question: string) {
  const parts = question.replace(/“[^”]*”|「[^」]*」|"[^"]*"|`[^`]*`/gu, '')
    .split(/[。！？!?；;，,\n]/).filter(s => !/(?:不要|无需|不必|禁止|不许|(?:^|[^分])别|不用|不想|不能|不读|不看)/u.test(s));
  const requests = parts.filter(s =>
    !/(?:如何|怎么|怎样|在哪|哪里|功能|开关|设置|机制|入口|规则|生成|教程|假设|如果)/u.test(s) &&
    /(?:读|看|查|回顾|分析|总结|引用|对比|找|翻|列出|复盘|展示|摘录|诊断|给我|排查|贴出|核对)/u.test(s));
  const marked = parts.some(s => s.includes('@请求原文'));
  const request = marked || requests.some(s => /原始请求|请求(?:体|内容|消息|原文|正文|报文|数据|详情|与响应|和响应|及响应)/u.test(s));
  const response = marked || requests.some(s => /请求(?:与|和|及)响应|原始响应|模型(?:输出|回复)|原始返回|响应(?:体|内容|原文|正文|报文|数据|详情)/u.test(s));
  return {
    allowDiary: parts.some(s => s.includes('@归档日记')) || requests.some(s => /日记/u.test(s)),
    allowRequestContent: request && response ? true : request ? 'request' as const : response ? 'response' as const : false,
  };
}

function keyOf(args: unknown) {
  return JSON.stringify(args, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(k => [k, item[k]])) : item);
}

/** One task owns all caches. Parallel tools share a readonly transaction, never a live transaction across model calls. */
export function readSession(host: ReadHost, previous: readonly Turn[], question: string, secrets: readonly string[],
  library = createLibrary()) {
  const { scope, repository } = host;
  let pending: Promise<ReadGame> | undefined;
  let current: ReadGame | undefined;
  let contents: string | undefined;
  const gameCache = new Map<string, Promise<ToolOutput>>();
  const volatile = new Map<string, Promise<ToolOutput>>();
  const fixed = new Map<string, Promise<ToolOutput>>();

  function game() {
    if (!repository || !scope) return Promise.reject(new Error('no save'));
    return pending ??= repository.loadGame(scope.saveId).then(snapshot => {
      const { state, instance } = snapshot;
      if (state.saveId !== scope.saveId || instance !== scope.instance || state.createdAt !== scope.createdAt)
        throw new StaleRead();
      const last = current?.state.journal.at(-1);
      if (last && current && state.journal[current.state.turnNumber - 1]?.turnId !== last.turnId) throw new StaleRead();
      // Memory compression and some edits can keep the same revision. This local comparison never leaves the task.
      const next = JSON.stringify(snapshot);
      if (contents !== undefined && next !== contents) gameCache.clear();
      contents = next;
      current = snapshot;
      return snapshot;
    });
  }

  const ctx: ReadContext = {
    scope, repository, settings: host.settings, game, question, secrets,
    get workflow() { return host.workflow; },
    ...requestedSources(question),
  };

  function cached(tool: AssistantTool, cache: Map<string, Promise<ToolOutput>>): AssistantTool {
    return { ...tool, async run(args, signal) {
      signal.throwIfAborted();
      const key = tool.spec.name + '/' + keyOf(args);
      const hit = cache.get(key);
      if (hit) return hit;
      const call = tool.run(args, signal).then(result => {
        if (result.evidence.kind === 'missing') cache.delete(key);
        const evidence = { ...result.evidence, readAt: new Date().toISOString() };
        const fromGame = cache === gameCache || tool.capability.domain === 'workflow'
          || (result.data && typeof result.data === 'object'
            && 'saveRevision' in result.data && result.data.saveRevision !== undefined);
        if (scope && current && fromGame && evidence.kind === 'live') evidence.owner = {
          ...scope, turn: current.state.turnNumber, revision: current.state.revision,
          draftRevision: current.draft?.draftRevision,
        };
        return { ...result, evidence };
      }, error => { cache.delete(key); throw error; });
      cache.set(key, call);
      return call;
    } };
  }

  const extensions = [
    cached(conversationTool(previous, secrets), fixed),
    ...(scope ? [...saveTools(ctx), ...storyTools(ctx)].map(tool => cached(tool, gameCache)) : []),
    // These sources can change independently of the save. Coalesce concurrent reads only.
    ...[...settingsTools(ctx), ...worldbookTools(ctx), ...(scope ? diagnosticTools(ctx) : [])]
      .map(tool => cached(tool, volatile)),
  ];
  return {
    tools: knowledgeTools(library, extensions, tool => cached(tool, fixed)),
    async refresh() {
      volatile.clear();
      if (!pending) return;
      pending = undefined;
      try { await game(); }
      catch (error) {
        if (error instanceof StaleRead || current) throw new StaleRead();
        gameCache.clear();
        pending = undefined;
        current = undefined;
      }
    },
  };
}
