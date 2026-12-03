import { describe, expect, it } from 'vitest';
import { composePrompt, FIRST_DYNAMIC_CONTEXT_KEY, STABLE_CONTEXT_KEYS } from '../prompts/composer';
import { worldWeekday } from '../prompts/context';
import { selectVariableDomains } from '../prompts/variableDomains';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { defaultSettings } from '../ui/settings/model';
import { newChannel } from '../services/ai/configuration';
import type { Protocol } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { channelSnapshot } from '../services/ai/snapshot';
import { anthropicMessage, wireRequest } from '../services/ai/protocols';
import type { AiMessage } from '../services/ai/protocols';
import { inspectedContext, payloadMessages } from '../services/ai/inspection';
import { isStableContextMessage } from '../prompts/contextMessage';
import { game, story } from './fixtures/game';

type Stage = 'story' | 'entities' | 'variables' | 'world';
async function turn(stage: Stage, index: number) {
  const state = game();
  state.turnNumber = index; state.revision = index;
  state.worldClock = new Date(Date.parse(state.worldClock) + index * 37 * 60_000).toISOString().replace('Z', '+00:00');
  state.journal = Array.from({ length: index }, (_, i) => ({ turnId: `t${i}`, revision: i, story: { ...story, narrative: `${story.narrative}（第${i}回合）` }, relatedActorRefs: [] }));
  const draft = rerollStory(createTurnDraft(state.saveId, state.revision, `turn-${index}`, 'regular', `第${index}回合行动`), { ...story, turnKind: 'regular' });
  const prompt = await composePrompt({ stage, mode: 'regular', state, draft, userInput: `第${index}回合行动`, settings: defaultSettings(),
    ...(stage === 'variables' || stage === 'entities' ? { domains: selectVariableDomains(state, draft, stage).domains } : {}) });
  return { prompt, state };
}
const contextOf = (messages: readonly AiMessage[]) => messages.find((m) => m.content.startsWith('<GAME_CONTEXT>'))!.content;
const parsed = (content: string) => JSON.parse(content.replace(/^<GAME_CONTEXT>\n/, '').replace(/\n<\/GAME_CONTEXT>$/, '')) as Record<string, unknown>;
const joined = (messages: readonly AiMessage[]) => messages.map((m) => `\n<<${m.role}>>\n${m.content}`).join('');

describe.each(['story', 'entities', 'variables', 'world'] as const)('%s 提示词按缓存友好顺序组装', (stage: Stage) => {
  it('固定字段独立组装，动态上下文从 CURRENT_TIME 开始，字段和值完整', async () => {
    const { prompt, state } = await turn(stage, 3);
    const { messages } = prompt;
    const stableMessage = messages.find(message => isStableContextMessage(message.content))!;
    const stableFields = JSON.parse(stableMessage.content.split('\n')[1]) as Record<string, unknown>;
    const dynamic = parsed(contextOf(messages));
    const context = inspectedContext(messages)!, keys = Object.keys(context);
    const stable = STABLE_CONTEXT_KEYS.filter(key => key in context);
    expect(stableMessage.role).toBe('user');
    expect(Object.keys(stableFields)).toEqual(stable);
    expect(Object.keys(dynamic)[0]).toBe(FIRST_DYNAMIC_CONTEXT_KEY);
    expect(Object.keys(dynamic).some(key => key in stableFields)).toBe(false);
    expect(messages.indexOf(stableMessage)).toBeLessThan(messages.findIndex(m => m.content.startsWith('<GAME_CONTEXT>')));
    expect(messages.find(m => m.content.startsWith('<GAME_CONTEXT>'))?.role).toBe('user');
    expect(context.CURRENT_TIME).toEqual({ worldClock: state.worldClock, worldWeekday: worldWeekday(state.worldClock) });
    // 除新增的 CURRENT_TIME 与原本就附加的 PROMPT_SETTINGS 外，字段集合与组装器返回的上下文完全一致。
    // 值为 undefined 的字段本来就不会被 JSON 发送，比较时同样排除。
    const sentKeys = Object.keys(prompt.context).filter((key) => prompt.context[key] !== undefined);
    expect(keys.filter((key) => key !== 'CURRENT_TIME' && key !== 'PROMPT_SETTINGS').sort()).toEqual(sentKeys.sort());
    for (const key of sentKeys) expect(context[key]).toEqual(JSON.parse(JSON.stringify(prompt.context[key])));
  });
  it('当前时间不再写进 GAME_CONTEXT 之前的任何模块', async () => {
    const { prompt, state } = await turn(stage, 3);
    const modules = prompt.messages.slice(0, prompt.messages.findIndex((m) => m.content.startsWith('<GAME_CONTEXT>')));
    expect(joined(modules)).not.toContain(state.worldClock);
    expect(joined(modules)).toContain('GAME_CONTEXT.CURRENT_TIME.worldClock');
  });
  it('相邻两回合一字不差的开头一直延续到 CURRENT_TIME 的值', async () => {
    const a = joined((await turn(stage, 3)).prompt.messages), b = joined((await turn(stage, 4)).prompt.messages);
    let same = 0; while (same < a.length && a[same] === b[same]) same += 1;
    expect(same).toBeGreaterThanOrEqual(a.indexOf('"CURRENT_TIME":'));
    expect(same / a.length).toBeGreaterThan(0.8);
  });
});

function snapshot(protocol: Protocol, baseUrl?: string) {
  const channel = { ...newChannel(protocol), defaultModel: 'cache-model', ...(baseUrl ? { baseUrl } : {}) };
  const data = new Map<string, string>(), storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  const vault = new CredentialVault(storage, storage); vault.set(channel.id, 'cache-mock-secret');
  return channelSnapshot(channel, vault, 'cache-model', 'world');
}
const body = (protocol: Protocol, messages: readonly AiMessage[], baseUrl?: string) => JSON.parse(wireRequest(snapshot(protocol, baseUrl), messages, false).init.body as string) as Record<string, unknown>;

describe('记忆维护请求不受影响', () => {
  it('独立记忆请求不加 CURRENT_TIME，字段顺序与原来一致（PROMPT_SETTINGS 仍在最后）', async () => {
    const { state } = await turn('story', 3);
    const prompt = await composePrompt({ stage: 'memory', memoryTask: 'memory.short_to_medium', state, mode: 'regular', userInput: '', settings: defaultSettings() });
    const context = parsed(contextOf(prompt.messages));
    expect(context).not.toHaveProperty('CURRENT_TIME');
    const sentKeys = Object.keys(prompt.context).filter((key) => prompt.context[key] !== undefined);
    expect(Object.keys(context)).toEqual([...sentKeys, 'PROMPT_SETTINGS']);
  });
});

describe('各家返回的提示缓存用量', () => {
  it('DeepSeek、OpenAI、Gemini、Claude 的缓存命中与写入都能读出，且不改变原输入 Token 口径', async () => {
    const { usageFrom } = await import('../services/ai/protocols');
    expect(usageFrom({ usage: { prompt_tokens: 1000, completion_tokens: 10, total_tokens: 1010, prompt_cache_hit_tokens: 900, prompt_cache_miss_tokens: 100 } }, 'deepseek'))
      .toEqual({ inputTokens: 1000, outputTokens: 10, totalTokens: 1010, cacheReadTokens: 900 });
    expect(usageFrom({ usage: { prompt_tokens: 1000, completion_tokens: 10, total_tokens: 1010, prompt_tokens_details: { cached_tokens: 768 } } }, 'openai'))
      .toEqual({ inputTokens: 1000, outputTokens: 10, totalTokens: 1010, cacheReadTokens: 768 });
    expect(usageFrom({ usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 10, totalTokenCount: 1010, cachedContentTokenCount: 640 } }, 'gemini'))
      .toEqual({ inputTokens: 1000, outputTokens: 10, totalTokens: 1010, cacheReadTokens: 640 });
    expect(usageFrom({ usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 800, cache_creation_input_tokens: 100 } }, 'anthropic'))
      .toEqual({ inputTokens: 1000, outputTokens: 10, cacheReadTokens: 800, cacheWriteTokens: 100 });
    // 没有缓存字段时与原来完全一样。
    expect(usageFrom({ usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 } }, 'openai')).toEqual({ inputTokens: 5, outputTokens: 1, totalTokens: 6 });
  });
});

describe('Claude 格式的缓存标记', () => {
  it('只对官方地址启用：兼容 Claude 格式的中转保持原来的纯文本请求体', async () => {
    const { prompt } = await turn('world', 3);
    for (const relay of ['https://relay.example.com/v1', 'https://api.anthropic.com.evil.example/v1', 'http://localhost:8080/v1']) {
      const sent = body('anthropic', prompt.messages, relay);
      expect(JSON.stringify(sent)).not.toContain('cache_control');
      expect(sent.system).toBe(prompt.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n'));
      expect(sent.messages).toEqual(prompt.messages.filter((m) => m.role !== 'system'));
    }
  });
  it('官方 Claude 在常驻规则、完整规则及固定 user 上下文末尾打标', async () => {
    const { prompt } = await turn('world', 3);
    const sent = body('anthropic', prompt.messages);
    const stable = prompt.messages.findIndex(message => isStableContextMessage(message.content));
    const fixed = prompt.messages.slice(0, stable).map(message => message.content).join('\n\n');
    const allSystem = prompt.messages.filter(message => message.role === 'system').map(message => message.content).join('\n\n');
    expect(prompt.messages[stable].content).toContain('"COMMAND_CATALOG":');
    const turnRules = allSystem.slice(fixed.length);
    expect(turnRules.trim()).not.toBe('');
    expect(sent.system).toEqual([
      { type: 'text', text: fixed, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: turnRules, cache_control: { type: 'ephemeral' } },
    ]);
    const conversation = prompt.messages.filter(message => message.role !== 'system');
    expect(sent.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: prompt.messages[stable].content, cache_control: { type: 'ephemeral' } }] },
      ...conversation.slice(1),
    ]);
    const inspected = payloadMessages(sent, 'anthropic');
    expect(inspected).toEqual([{ role: 'system', content: allSystem }, ...prompt.messages.filter(message => message.role !== 'system')]);
    expect(inspectedContext(inspected)).toEqual(inspectedContext(prompt.messages));
  });
  it('无回合规则时合并两个系统断点，CURRENT_TIME 和收尾均不打标', async () => {
    const { prompt } = await turn('story', 3);
    const sent = body('anthropic', prompt.messages);
    expect(sent.system).toEqual([{ type: 'text', text: prompt.messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n'),
      cache_control: { type: 'ephemeral' } }]);
    expect(JSON.stringify(sent).match(/"cache_control"/g)).toHaveLength(2);
    const conversation = sent.messages as AiMessage[];
    expect(conversation.find(m => typeof m.content === 'string' && m.content.startsWith('<GAME_CONTEXT>'))?.role).toBe('user');
  });
  it('没有固定字段或不是 GAME_CONTEXT 的消息保持纯文本；没有系统提示词时不发空文本块', () => {
    expect(anthropicMessage({ role: 'user', content: '<GAME_CONTEXT>\n{"CURRENT_TIME":{}}\n</GAME_CONTEXT>' })).toEqual({ role: 'user', content: '<GAME_CONTEXT>\n{"CURRENT_TIME":{}}\n</GAME_CONTEXT>' });
    expect(anthropicMessage({ role: 'user', content: '玩家输入,"CURRENT_TIME":' })).toEqual({ role: 'user', content: '玩家输入,"CURRENT_TIME":' });
    expect(anthropicMessage({ role: 'assistant', content: '<GAME_CONTEXT>\n{"A":1,"CURRENT_TIME":2}' })).toEqual({ role: 'assistant', content: '<GAME_CONTEXT>\n{"A":1,"CURRENT_TIME":2}' });
    expect(body('anthropic', [{ role: 'user', content: '测试回复' }]).system).toBe('');
  });
  it('OpenAI、DeepSeek、Gemini 格式不带任何缓存字段，消息原样发送', async () => {
    const { prompt } = await turn('world', 3);
    for (const protocol of ['openai', 'deepseek', 'gemini'] as const) {
      const text = JSON.stringify(body(protocol, prompt.messages));
      expect(text).not.toContain('cache_control');
      expect(payloadMessages(body(protocol, prompt.messages), protocol).map((m) => m.content).join('')).toBe(
        protocol === 'gemini' ? [prompt.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n'), ...prompt.messages.filter((m) => m.role !== 'system').map((m) => m.content)].join('')
          : prompt.messages.map((m) => m.content).join(''));
    }
  });
});
