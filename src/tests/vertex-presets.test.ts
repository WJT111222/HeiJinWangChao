import { expect, it } from 'vitest';
import { originalRequestWire } from '../presets/meowssiah219/wire';
import { readLiteraryResponse } from '../presets/spreset/readLiteraryResponse';
import { newTrace, normalizeUpstream } from '../presets/tavern/upstream';
import { tavernWire } from '../presets/tavern/wire';
import { newChannel } from '../services/ai/configuration';
import { credentialId, CredentialVault } from '../services/ai/credentials';
import { channelSnapshot } from '../services/ai/snapshot';
import { feedbackSchema } from '../services/feedback/contract';

function snapshot() {
  const channel = newChannel('vertex');
  channel.vertex!.projectId = 'test-project';
  channel.defaultModel = 'gemini-2.5-flash';
  const values = new Map<string, string>();
  const store = { getItem: (id: string) => values.get(id) ?? null,
    setItem: (id: string, value: string) => values.set(id, value), removeItem: (id: string) => values.delete(id) };
  const vault = new CredentialVault(store, store);
  vault.set(credentialId(channel), 'test-access-token');
  return channelSnapshot(channel, vault);
}

const messages = [{ role: 'system', content: '规则' }, { role: 'user', content: '开门' }];
const name = 'actual_content';
const parameters = { type: 'object', properties: { content: { type: 'string' } }, required: ['content'] };
const tools = [{ type: 'function', function: { name, parameters } }];
const tool_choice = { type: 'function', function: { name } };
const args = { content: '雨停了。' };
const signal = new AbortController().signal;

it('Vertex AI 将酒馆工具和小猫之神工具历史编码为原生 Gemini 字段', () => {
  const route = snapshot();
  const tavern = tavernWire(route, { messages, tools, tool_choice, stream: false, n: 1,
    chat_completion_source: 'custom', custom_prompt_post_processing: '' });
  const oracle = originalRequestWire(route, { messages: [...messages,
    { role: 'assistant', tool_calls: [{ id: 'c1', signature: 'sig', function: { name: 'context', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c1', name: 'context', content: '下雨' },
  ], tools, tool_choice }, true);
  for (const wire of [tavern, oracle]) {
    expect(wire.url).toContain('/projects/test-project/');
    expect(JSON.parse(wire.init.body)).toMatchObject({
      tools: [{ functionDeclarations: [{ name, parametersJsonSchema: parameters }] }],
      toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [name] } },
    });
  }
  expect(JSON.parse(oracle.init.body).contents).toEqual([
    { role: 'user', parts: [{ text: '开门' }] },
    { role: 'model', parts: [{ thoughtSignature: 'sig', functionCall: { name: 'context', id: 'c1', args: {} } }] },
    { role: 'user', parts: [{ functionResponse: { name: 'context', id: 'c1', response: { content: '下雨' } } }] },
  ]);
});

it.each([false, true])('Vertex AI 在两条文学预设路径接收没有 ID 的工具调用，stream=%s', async stream => {
  const packet = { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name, args } }] },
    finishReason: 'STOP' }], usageMetadata: { candidatesTokenCount: 8 } };
  const source = () => stream ? new Response('data: ' + JSON.stringify(packet) + '\n\n') : Response.json(packet);
  const result = await readLiteraryResponse(source(), 'vertex', signal, name, 'content');
  expect(result).toMatchObject({ call: { name, args }, usage: { outputTokens: 8 } });
  const trace = newTrace();
  const normalized = await normalizeUpstream(source(), 'vertex', stream, signal, trace, name);
  await normalized.text();
  expect(trace.complete).toBe(true);
  expect(trace.matchesDelivery?.(args.content)).toBe(true);
});

it.each([
  { data: '{"error":{"code":403,"status":"PERMISSION_DENIED"}}', code: 'authorization' },
  { data: 'event: error\ndata: {"code":429,"status":"RESOURCE_EXHAUSTED"}\n\n', code: 'rate_limit' },
  { data: 'data: {"error":{"code":404,"status":"NOT_FOUND"}}\n\n', code: 'not_found' },
])('Vertex AI 文学预设识别 HTTP 200 中的 $code 错误', async ({ data, code }) => {
  await expect(readLiteraryResponse(new Response(data), 'vertex', signal, name, 'content')).rejects.toMatchObject({ code });
  const trace = newTrace();
  const request = normalizeUpstream(new Response(data), 'vertex', true, signal, trace, name);
  if (data.startsWith('{')) await expect(request).rejects.toMatchObject({ code });
  else {
    await (await request).text();
    expect(trace.error?.code).toBe(code);
  }
});

it('记忆总结错误及玩家反馈保留独立 Vertex 协议标识', () => {
  const time = '2026-04-01T00:00:00.000Z';
  const result = feedbackSchema.parse({ kind: 'error', version: 'test', browser: 'chrome', device: 'phone',
    errors: [{ ref: 1, time, stage: 'memory', code: 'rate_limit', protocol: 'vertex',
      memory: { task: 'short', step: 'request', code: 'rate_limit', reason: 'request_failed', protocol: 'vertex', requestedAt: time } }] });
  expect(result).toMatchObject({ errors: [{ protocol: 'vertex', memory: { protocol: 'vertex' } }] });
});
