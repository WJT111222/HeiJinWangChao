import { expect, it, vi } from 'vitest';
import { oracleRequestCache } from '../presets/meowssiah219/cache';
import { LiterarySession } from '../presets/spreset/literarySession';
import { originalRequestWire } from '../presets/meowssiah219/wire';
import { readLiteraryResponse } from '../presets/spreset/readLiteraryResponse';
import { newTrace, normalizeUpstream } from '../presets/tavern/upstream';
import { tavernWire } from '../presets/tavern/wire';
import { newChannel } from '../services/ai/configuration';
import { credentialId, CredentialVault } from '../services/ai/credentials';
import { RequestInspectionStore } from '../services/ai/inspection';
import { channelSnapshot } from '../services/ai/snapshot';
import { feedbackSchema } from '../services/feedback/contract';

function snapshot(model = 'gemini-2.5-flash') {
  const channel = newChannel('vertex');
  channel.vertex!.projectId = 'test-project';
  channel.defaultModel = model;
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
  { data: 'event: error\ndata: {"code":401,"status":"UNAUTHENTICATED"}\n\n', code: 'authorization' },
  { data: 'event: error\ndata: {"code":429,"status":"RESOURCE_EXHAUSTED"}\n\n', code: 'rate_limit' },
  { data: 'data: {"error":{"code":404,"status":"NOT_FOUND"}}\n\n', code: 'not_found' },
])('Vertex AI 文学预设识别 HTTP 200 中的 $code 错误', async ({ data, code }) => {
  const expected = code === 'authorization' ? { code, message: expect.stringContaining('保存 AI 配置') } : { code };
  await expect(readLiteraryResponse(new Response(data), 'vertex', signal, name, 'content')).rejects.toMatchObject(expected);
  const trace = newTrace();
  const request = normalizeUpstream(new Response(data), 'vertex', true, signal, trace, name);
  if (data.startsWith('{')) await expect(request).rejects.toMatchObject(expected);
  else {
    await (await request).text();
    expect(trace.error).toMatchObject(expected);
  }
});

it('记忆总结错误及玩家反馈保留独立 Vertex 协议标识', () => {
  const time = '2026-04-01T00:00:00.000Z';
  const result = feedbackSchema.parse({ kind: 'error', version: 'test', browser: 'chrome', device: 'phone',
    errors: [{ ref: 1, time, stage: 'memory', code: 'rate_limit', protocol: 'vertex',
      memory: { task: 'short', step: 'request', code: 'rate_limit', reason: 'request_failed', protocol: 'vertex', requestedAt: time } }] });
  expect(result).toMatchObject({ errors: [{ protocol: 'vertex', memory: { protocol: 'vertex' } }] });
});

it.each([false, true])('Vertex 只在 context 续调的对应工具上回传签名，stream=%s', async stream => {
  const route = snapshot('gemini-3-flash-preview');
  const scope = { saveId: crypto.randomUUID(), revision: 1, historyIds: [] };
  const observed: unknown[] = [];
  // Emulate only the isolated preset, keeping the real session and its private message port.
  const frame = Object.assign(new EventTarget(), { sandbox: new Set(), remove() {},
    contentWindow: { postMessage(_bind: unknown, _origin: string, [port]: MessagePort[]) {
      port.onmessage = ({ data }) => {
        const { session, sequence, input, operation } = data;
        observed.push(input);
        const result = operation === 'prepare'
          ? { request: { messages: [messages[1]], tools, stream }, cache: { prepared: true } }
          : { output: args.content, receipt: { id: input.call.id, bytes: new TextEncoder().encode(args.content).length } };
        port.postMessage({ session, sequence, result });
      };
    } },
  });
  vi.stubGlobal('document', { createElement: () => frame, body: { append: () => frame.dispatchEvent(new Event('load')) } });
  vi.stubGlobal('window', new EventTarget());
  const session = new LiterarySession(signal, { title: 'test', path: '/test', tool: name, field: 'content',
    useOriginalRequest: true, originalRequestScope: scope });
  const context = { name: 'context', id: 'c1', args: { query: 'sync' } };
  const signature = 'VkVSVEVYX1NJRw==';
  const reply = (functionCall: unknown, thoughtSignature: string) => {
    const packet = { candidates: [{ content: { role: 'model', parts: [{ functionCall, thoughtSignature }] }, finishReason: 'STOP' }] };
    return stream ? new Response('data: ' + JSON.stringify(packet) + '\n\n') : Response.json(packet);
  };
  try {
    const initial = await session.wire(route, [{ role: 'user', content: '开门' }], stream);
    expect(JSON.parse(initial.init.body)).not.toHaveProperty('systemInstruction');
    const result = await session.read(reply(context, signature), route, { onRawResponse: data => observed.push(data) });
    if (!('continuation' in result) || !result.continuation) throw new Error('缺少 context 续调');
    const next = session.continueContext(result.continuation);
    expect(JSON.parse(next.init.body).contents.slice(-2)).toEqual([
      { role: 'model', parts: [{ functionCall: context, thoughtSignature: signature }] },
      { role: 'user', parts: [{ functionResponse: { name: 'context', id: 'c1', response: { content: '' } } }] },
    ]);
    const inspections = new RequestInspectionStore();
    inspections.start(route, next.init.body);
    const final = await session.read(reply({ name, args, id: 'c2' }, 'ZmluYWw='), route, {});
    expect(final.text).toBe(args.content);
    const cache = oracleRequestCache.read({ ...scope, revision: 2, historyIds: ['turn'] });
    expect(cache).toEqual({ prepared: true });
    const visible = JSON.stringify([observed, result, final, inspections.getSnapshot(), cache]);
    expect(visible).not.toContain(signature);
    expect(visible).not.toContain('ZmluYWw=');
  } finally {
    session.dispose();
    vi.unstubAllGlobals();
  }
});
