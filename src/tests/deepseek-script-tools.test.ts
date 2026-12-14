import { expect, it } from 'vitest';
import { defaultWorldbookPreferences } from '../domain/worldbook/preferences';
import { oracle219Definition } from '../presets/meowssiah219/definition';
import { originalWorldbook } from '../presets/meowssiah219/worldbook';
import { originalRequestWire } from '../presets/meowssiah219/wire';
import { readLiteraryResponse } from '../presets/spreset/readLiteraryResponse';
import { composePrompt } from '../prompts/composer';
import { capacity, fitSerialized } from '../services/worldbook/capacity';
import { migrateSave } from '../services/storage/migrations';
import { defaultSettings } from '../ui/settings/model';
import { storageHistory } from './fixtures/storageHistory';
import { tavernWire } from '../presets/tavern/wire';
import { newChannel, type Protocol } from '../services/ai/configuration';
import type { CredentialVault } from '../services/ai/credentials';
import { channelSnapshot } from '../services/ai/snapshot';

function route(protocol: Protocol, model: string, baseUrl?: string) {
  const channel = newChannel(protocol);
  if (baseUrl) channel.baseUrl = baseUrl;
  return channelSnapshot(channel, { get: () => 'mock-only' } as unknown as CredentialVault, model, 'story');
}

const user = { role: 'user', content: '推开门' };
const fn = { name: 'context', arguments: '{"query":"sync"}' };
const call = { role: 'assistant', tool_calls: [{ id: 'context-1', type: 'function', function: fn }] };
const reply = { role: 'tool', name: 'context', tool_call_id: 'context-1', content: '门外下着雨。' };
const tools = [{ type: 'function', function: { name: 'context', parameters: { type: 'object' } } }];
const native = '  回看门外\n的场景。  ';

it.each([
  ['deepseek', 'https://api.deepseek.com', 'deepseek-flash', true],
  ['deepseek', 'https://api.deepseek.com', 'deepseek-v4-flash', true],
  ['deepseek', 'https://api.deepseek.com/v1', 'deepseek-v4-pro', true],
  ['openai', 'https://api.deepseek.com/v1/chat/completions', 'deepseek-v4-pro', true],
  ['openai', 'https://api.deepseek.com', 'deepseek-flash', true],
  ['openai', 'https://api.deepseek.com.relay.example/v1', 'deepseek-flash', false],
  ['openai', 'https://api.deepseek.com/other', 'deepseek-v4-pro', false],
  ['openai', 'https://api.openai.com/v1', 'deepseek-v4-pro', false],
  ['deepseek', 'https://api.deepseek.com', 'deepseek-v4-pro-custom', false],
] as const)('%s %s %s 只为无法回传的本轮工具历史适配思考参数', (protocol, baseUrl, model, disable) => {
  const snapshot = route(protocol, model, baseUrl);
  const send = (messages: unknown[]) => JSON.parse(originalRequestWire(snapshot, { messages, tools }, false).init.body);
  const synthesized = send([user, call, reply]);
  expect(synthesized.thinking).toEqual(disable ? { type: 'disabled' } : undefined);
  expect(synthesized.messages[1]).toEqual({ ...call, content: null });
  expect(send([user, call, reply, user])).not.toHaveProperty('thinking');
  expect(send([user])).not.toHaveProperty('thinking');
  expect(send([user, { ...call, reasoning_content: native }, reply])).not.toHaveProperty('thinking');
});

it.each(['deepseek', 'openai', 'gemini', 'anthropic'] as const)('%s 原生工具思考只回传到 DeepSeek', protocol => {
  const snapshot = route(protocol, 'deepseek-flash');
  const request = { messages: [user, { ...call, reasoning_content: native }, reply], tools };
  const body = JSON.parse(originalRequestWire(snapshot, request, true).init.body);
  expect(body).not.toHaveProperty('thinking');
  if (protocol === 'deepseek') expect(body.messages[1]).toEqual({ ...call, content: null, reasoning_content: native });
  else expect(JSON.stringify(body)).not.toContain('回看门外');
});

it.each([undefined, '', native])('context 只原样保留实际返回的 reasoning_content（%j）', async value => {
  const message = { ...call, reasoning_content: value, reasoning_text: '展示用别名' };
  const response = Response.json({ choices: [{ message, finish_reason: 'tool_calls' }] });
  const result = await readLiteraryResponse(response, 'deepseek', new AbortController().signal,
    'soliumbra_reply', 'game_content', {}, ['think_nya'], undefined, ['game_content'], 'context');
  expect(result.reasoning).toBe(value || '展示用别名');
  expect(result.contextReasoning).toBe(value);
  expect(result.call).toEqual({ id: 'context-1', name: 'context', args: { query: 'sync' } });
});

it('只有交付工具声明和上轮正文的酒馆预设保持原有思考模式', () => {
  const messages = [user, { role: 'assistant', content: '<think>文学标签</think>前情' }, user];
  const wire = tavernWire(route('deepseek', 'deepseek-v4-pro'), {
    tools, tool_choice: 'auto', messages, stream: true, n: 1,
    chat_completion_source: 'custom', custom_prompt_post_processing: '',
  });
  const body = JSON.parse(wire.init.body);
  expect(body).toMatchObject({ tools, messages, tool_choice: 'auto' });
  expect(body).not.toHaveProperty('thinking');
});

it.each(['saves-v1.1.0', 'saves-8b26ea4f'])('%s 旧档切到 219，世界书预算只影响可选文本', async label => {
  const fixture = storageHistory.find(row => row.label === label)!;
  const raw = fixture.stores.find(store => store.name === 'saves')!.rows[0].value;
  const before = structuredClone(raw);
  const state = migrateSave(raw);
  const { messages } = await composePrompt({
    state, settings: defaultSettings(), userInput: '核对桥边的线索', stage: 'story', mode: 'opening',
  }, { definition: oracle219Definition });
  const { processOriginalRequest } = await import('../../experiments/meowssiah219/originalRequest.mjs' as string);
  const snapshot = route('deepseek', 'deepseek-flash');
  for (const budgetCap of [0, 16384]) {
    const budget = capacity({ ...defaultWorldbookPreferences, contextTokens: 300000, budgetCap }, messages);
    const plan = { before: ['可选桥边路标'], after: [], atDepth: [], exampleMessages: [],
      authorNoteTop: [], authorNoteBottom: [], outlets: {} };
    const slots = originalWorldbook(messages, {
      plan, foundation: { role: 'user', content: '冻结主书桥名' },
      fit: render => fitSerialized(1, count => render({ ...plan, before: plan.before.slice(0, count) }),
        budget, messages.length, false).wire,
    });
    const { request } = await processOriginalRequest({ messages: slots.source, stream: true, n: 1,
      chat_completion_source: 'custom', custom_prompt_post_processing: '' });
    const { init } = slots.wire(snapshot, request, true);
    expect(init.body).toContain('冻结主书桥名');
    expect(init.body.includes('可选桥边路标')).toBe(budgetCap > 0);
    expect(init.body).not.toContain(slots.id);
    expect(init.body).toContain('call_sync_final');
    expect(JSON.parse(init.body).thinking).toEqual({ type: 'disabled' });
  }
  expect(raw).toEqual(before);
});
