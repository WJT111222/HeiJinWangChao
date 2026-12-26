import { describe, expect, it, vi } from 'vitest';
import { incidentFromError, previewIncidents } from '../services/feedback/incidents';
import { createAssistantModel } from '../assistant/transport';
import type { ModelInput, ToolSpec } from '../assistant/taskTypes';
import { AiClient } from '../services/ai/client';
import { isGeminiCompatible, isOpenAiCompatible, newChannel, type Protocol } from '../services/ai/configuration';
import { credentialId, CredentialVault } from '../services/ai/credentials';
import { safeFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { probeGenerationRelay } from '../services/ai/generationRelayProbe';
import { requestInspections } from '../services/ai/inspection';
import { channelSnapshot } from '../services/ai/snapshot';
import { rememberThinkingCapability } from '../services/ai/thinking';

const secret = 'offline-assistant-secret';
const tools: ToolSpec[] = [
  { name: 'knowledge_search', description: '搜索', parameters: { type: 'object', properties: { query: { type: 'string' } } } },
  { name: 'tools_list', description: '可用能力', parameters: { type: 'object', properties: {} } },
];
const messages = [
  { role: 'system' as const, content: '游戏助手' },
  { role: 'user' as const, content: '历史问题' },
  { role: 'assistant' as const, content: '历史回答' },
  { role: 'user' as const, content: '日记在哪里？' + secret },
];
const query = { query: '日记' };
const content = '资料已找到。';

function setup(protocol: Protocol, stream = true) {
  const channel = newChannel(protocol);
  channel.defaultModel = 'offline-assistant';
  channel.generationRoute = 'direct';
  channel.parameters = { temperature: 0.45, maxOutputTokens: 8192 };
  if (protocol === 'vertex') channel.vertex = { auth: 'oauth', projectId: 'sample-project', location: 'global' };
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  };
  const vault = new CredentialVault(storage, storage);
  vault.set(credentialId(channel), secret);
  const send = vi.fn<typeof fetch>();
  const client = new AiClient(send);
  const snapshot = () => channelSnapshot(channel, vault, channel.defaultModel, 'assistant');
  const factory = () => createAssistantModel(snapshot(), { stream, timeoutSeconds: 30, streamTimeouts: { idle: 5, total: 60 } }, client);
  const controller = new AbortController();
  const onDelta = vi.fn<(delta: string) => void>();
  const input: ModelInput = { messages, tools, signal: controller.signal, onDelta, results: [] };
  const body = (index: number) => JSON.parse(String(send.mock.calls[index][1]?.body));
  return { channel, client, vault, factory, send, controller, onDelta, input, body };
}

function sse(...events: unknown[]) {
  return new Response(events.map(data => 'data: ' + (data === '[DONE]' ? data : JSON.stringify(data)) + '\n\n').join(''),
    { headers: { 'Content-Type': 'text/event-stream' } });
}

const usage = { prompt_tokens: 31, completion_tokens: 8, total_tokens: 39 };
const chatCall = (i: number) => ({
  index: i, id: 'call-' + i, type: 'function',
  function: { name: tools[i].name, arguments: i ? '{}' : JSON.stringify(query) },
});
const chatDelta = (delta: unknown, finish_reason?: string) => ({ choices: [{ delta, finish_reason }] });
it('retains only emitted assistant content on an interrupted stream, never an HTTP error body', async () => {
  const { send, factory, input } = setup('openai');
  const raw = '<｜DSML｜invoke name="bad">异常工具文本';
  send.mockResolvedValueOnce(sse(chatDelta({ reasoning_content: '公开思考' }), chatDelta({ content: raw })))
    .mockResolvedValueOnce(new Response('上游错误消息', { status: 401 }));
  const model = factory();
  const report = async () => previewIncidents([incidentFromError('assistant', await model(input).catch(e => e))!]);
  const partial = await report();
  expect(partial.errors[0].code).toBe('stream_interrupted');
  expect(partial.attachments).toEqual([{ errorRef: 1, content: raw }]);
  const http = await report();
  expect(http.errors[0]).toMatchObject({ httpStatus: 401, attachmentStatus: 'unavailable' });
  expect(http.attachments).toBeUndefined();
  expect(send).toHaveBeenCalledTimes(2);
});

const thinking = { type: 'thinking', thinking: 'private-reasoning', signature: 'signature-A' };
const claudeCall = (i: number) => ({
  type: 'tool_use', id: 'call-' + i, name: tools[i].name, input: i ? {} : query,
});
const start = (index: number, content_block: unknown) => ({ type: 'content_block_start', index, content_block });
const delta = (index: number, delta: unknown) => ({ type: 'content_block_delta', index, delta });
const stop = (index: number) => ({ type: 'content_block_stop', index });
const geminiParts = [
  { functionCall: { name: tools[0].name, args: query, id: 'call-0' }, thoughtSignature: 'signature-G' },
  { functionCall: { name: tools[1].name, args: {} } },
];
const googleFrame = (parts: unknown[], complete: boolean) => ({
  candidates: [{ content: { role: 'model', parts }, ...(complete && { finishReason: 'STOP' }) }],
  ...(complete && { usageMetadata: { promptTokenCount: 31, candidatesTokenCount: 8, totalTokenCount: 39 } }),
});

function toolResponse(protocol: Protocol, stream: boolean) {
  if (isOpenAiCompatible(protocol)) {
    return stream ? sse(
      chatDelta({ reasoning_content: 'private-' }), chatDelta({ reasoning_content: 'reasoning' }),
      chatDelta({ tool_calls: [{ ...chatCall(0), function: { name: tools[0].name, arguments: '{"query":' } }] }),
      chatDelta({ tool_calls: [chatCall(1)] }),
      chatDelta({ tool_calls: [{ index: 0, function: { arguments: '"日记"}' } }] }),
      chatDelta({}, 'tool_calls'), { choices: [], usage }, '[DONE]',
    ) : Response.json({
      choices: [{ message: { content: null, reasoning_content: 'private-reasoning', tool_calls: [chatCall(0), chatCall(1)] }, finish_reason: 'tool_calls' }],
      usage,
    });
  }
  if (isGeminiCompatible(protocol)) return stream
    ? sse(googleFrame([geminiParts[0]], false), googleFrame([geminiParts[1]], true))
    : Response.json(googleFrame(geminiParts, true));
  return stream ? sse(
    { type: 'message_start', message: { usage: { input_tokens: 31 } } },
    start(0, { type: 'thinking', thinking: '' }), delta(0, { type: 'thinking_delta', thinking: thinking.thinking }),
    delta(0, { type: 'signature_delta', signature: thinking.signature }), stop(0),
    start(1, { ...claudeCall(0), input: {} }), delta(1, { type: 'input_json_delta', partial_json: '{"query":' }),
    delta(1, { type: 'input_json_delta', partial_json: '"日记"}' }), stop(1), start(2, claudeCall(1)), stop(2),
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 8 } }, { type: 'message_stop' },
  ) : Response.json({
    content: [thinking, claudeCall(0), claudeCall(1)], stop_reason: 'tool_use', usage: { input_tokens: 31, output_tokens: 8 },
  });
}

function answer(protocol: Protocol, stream: boolean) {
  if (isOpenAiCompatible(protocol)) return stream
    ? sse(chatDelta({ content: '资料' }), chatDelta({ content: '已找到。' }, 'stop'), '[DONE]')
    : Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] });
  if (isGeminiCompatible(protocol)) return stream
    ? sse(googleFrame([{ text: '资料' }], false), googleFrame([{ text: '已找到。' }], true))
    : Response.json(googleFrame([{ text: content }], true));
  return stream ? sse(start(0, { type: 'text', text: '资料' }), delta(0, { type: 'text_delta', text: '已找到。' }),
    stop(0), { type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' })
    : Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: content }] });
}

describe.each(['openai', 'deepseek', 'gemini', 'vertex', 'anthropic'] as const)('助手 %s 请求', protocol => {
  it.each([true, false])('并行原生工具、连续回传与回复，stream=%s', async stream => {
    const { factory, send, input, body, onDelta } = setup(protocol, stream);
    const model = factory();
    const initial = requestInspections.getSnapshot();
    expect(send).not.toHaveBeenCalled();
    send.mockResolvedValueOnce(toolResponse(protocol, stream)).mockResolvedValueOnce(toolResponse(protocol, stream))
      .mockResolvedValueOnce(answer(protocol, stream));
    const first = await model(input);
    expect(first).toMatchObject({
      text: '', calls: [
        { id: 'call-0', name: tools[0].name, args: query }, { name: tools[1].name, args: {} },
      ], usage: { inputTokens: 31, outputTokens: 8 },
    });
    expect(JSON.stringify(first)).not.toMatch(/private-reasoning|signature-/);
    expect(onDelta).not.toHaveBeenCalled();
    const results = first.calls!.map(({ id, name }) => ({ id, name, content: '证据1 ' + secret }));
    const second = await model({ ...input, results });
    const final = await model({ ...input, results: second.calls!.map(({ id, name }) => ({ id, name, content: '证据2' })) });
    expect(final.text).toBe(content);
    expect(final.calls).toBeUndefined();
    if (stream) expect(onDelta.mock.calls).toEqual([['资料'], ['已找到。']]);
    expect(send).toHaveBeenCalledTimes(3);
    expect(requestInspections.getSnapshot()).toBe(initial);
    const wire = body(1);
    for (const [, init] of send.mock.calls) {
      expect(init?.body).not.toContain(secret);
      expect(init?.body).toContain('历史问题');
      expect(init?.method).toBe('POST');
    }
    expect(JSON.stringify(body(2))).toMatch(/证据1.*证据2/);
    if (isOpenAiCompatible(protocol)) {
      expect(wire.tools).toEqual(tools.map(spec => ({ type: 'function', function: spec })));
      expect(wire.messages.slice(-3)).toMatchObject([
        { role: 'assistant', reasoning_content: 'private-reasoning', tool_calls: [
          { id: 'call-0', type: 'function', function: chatCall(0).function },
          { id: 'call-1', type: 'function', function: chatCall(1).function },
        ] },
        { role: 'tool', tool_call_id: 'call-0' }, { role: 'tool', tool_call_id: 'call-1' },
      ]);
      expect(wire.max_completion_tokens ?? wire.max_tokens).toBe(8192);
      if (stream) expect(wire.stream_options).toEqual({ include_usage: true });
    } else if (isGeminiCompatible(protocol)) {
      expect(wire.tools[0].functionDeclarations[0]).toMatchObject({ name: tools[0].name, parametersJsonSchema: tools[0].parameters });
      expect(wire.generationConfig.maxOutputTokens).toBe(8192);
      expect(wire.contents.at(-2)).toEqual({ role: 'model', parts: geminiParts });
      expect(wire.contents.at(-1).parts).toMatchObject([
        { functionResponse: { name: tools[0].name, id: 'call-0', response: { output: expect.stringContaining('证据1') } } },
        { functionResponse: { name: tools[1].name } },
      ]);
      expect(wire.contents.at(-1).parts[1].functionResponse).not.toHaveProperty('id');
    } else {
      expect(wire.tools[0]).toMatchObject({ name: tools[0].name, input_schema: tools[0].parameters });
      expect(wire.max_tokens).toBe(8192);
      expect(wire.messages.at(-2)).toEqual({ role: 'assistant', content: [thinking, claudeCall(0), claudeCall(1)] });
      expect(wire.messages.at(-1)).toMatchObject({ role: 'user', content: [
        { type: 'tool_result', tool_use_id: 'call-0' }, { type: 'tool_result', tool_use_id: 'call-1' },
      ] });
    }
  });

  it('文本兼容无需原生工具，流式渠道也能接收完整 JSON', async () => {
    const { factory, send, input, body, onDelta } = setup(protocol);
    send.mockResolvedValueOnce(answer(protocol, false));
    const reply = await factory()({ ...input, tools: [] });
    expect(reply.text).toEqual(content);
    expect(onDelta).toHaveBeenCalledWith(content);
    expect(body(0)).not.toHaveProperty('tools');
    expect(send).toHaveBeenCalledTimes(1);
  });
});

it.each([true, false])('Gemini 经 OpenAI 兼容端点仅在对应工具的续轮回传签名，stream=%s', async stream => {
  const { channel, send, input, factory, body, onDelta } = setup('openai', stream);
  channel.baseUrl = 'https://generativelanguage.googleapis.com/v1beta/openai';
  channel.defaultModel = 'gemini-3-flash-preview';
  const model = factory();
  const signature = 'opaque-compat-signature+/=';
  const extra_content = { google: { thought_signature: signature, unrelated: 'discard-me' } };
  const calls = [{ ...chatCall(0), extra_content }, chatCall(1)];
  send.mockResolvedValueOnce(stream ? sse(
    chatDelta({ tool_calls: [chatCall(0)] }),
    chatDelta({ tool_calls: [chatCall(1)] }),
    chatDelta({ tool_calls: [{ index: 0, extra_content }] }),
    chatDelta({}, 'tool_calls'), '[DONE]',
  ) : Response.json({ choices: [{ message: { content: null, tool_calls: calls }, finish_reason: 'tool_calls' }] }))
    .mockResolvedValueOnce(answer('openai', stream));
  const reply = await model(input);
  expect(JSON.stringify(reply)).not.toContain(signature);
  expect(onDelta).not.toHaveBeenCalled();
  const results = reply.calls!.map(({ id, name }) => ({ id, name, content: '查询完成' }));
  await expect(model({ ...input, results })).resolves.toMatchObject({ text: content });
  const sent = body(1).messages.at(-3).tool_calls;
  expect(sent[0].extra_content).toEqual({ google: { thought_signature: signature } });
  expect(sent[1]).not.toHaveProperty('extra_content');
  expect(send).toHaveBeenCalledTimes(2);
});

describe('助手传输的取消、异常与隔离', () => {
  it('玩家停止读取后立即取消传输，独立任务可以继续', async () => {
    const { send, input, factory, controller } = setup('openai');
    send.mockResolvedValueOnce(sse(chatDelta({ content: '到此' }), chatDelta({ content: '忽略' }, 'stop')));
    const onDelta = vi.fn(() => controller.abort());
    await expect(factory()({ ...input, onDelta })).rejects.toMatchObject({ code: 'cancelled' });
    expect(send.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(onDelta).toHaveBeenCalledTimes(1);
    send.mockResolvedValueOnce(answer('openai', true));
    await expect(factory()({ ...input, signal: new AbortController().signal })).resolves.toMatchObject({ text: content });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('复用流式空闲超时，工具参数分片也算进度', async () => {
    vi.useFakeTimers();
    try {
      const { send, input, factory } = setup('openai');
      let stream!: ReadableStreamDefaultController<Uint8Array>;
      send.mockResolvedValueOnce(new Response(new ReadableStream({ start(c) { stream = c; } })));
      const pending = expect(factory()(input)).rejects.toMatchObject({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(4000);
      stream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(chatDelta({ tool_calls: [chatCall(0)] })) + '\n\n'));
      await vi.advanceTimersByTimeAsync(4000);
      expect(send.mock.calls[0][1]?.signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1000);
      await pending;
      expect(send).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it.each([
    ['output_limit', () => sse(chatDelta({ tool_calls: [chatCall(0)] }, 'length'))],
    ['stream_interrupted', () => sse(chatDelta({ tool_calls: [chatCall(0)] }))],
    ['invalid_json', () => sse(chatDelta({ tool_calls: [{ function: { name: tools[0].name, arguments: '{"query":' } }] }, 'tool_calls'))],
    ['rejected', () => Response.json({ error: { message: 'unsupported tools' } }, { status: 400 })],
  ] as const)('%s 不返回不完整工具调用、不自动重发', async (code, response) => {
    const { send, input, factory } = setup('openai');
    send.mockResolvedValueOnce(response());
    await expect(factory()(input)).rejects.toMatchObject({ code });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('渠道报错不保留上游回显的私聊和密钥', async () => {
    const { send, input, factory } = setup('openai');
    send.mockResolvedValueOnce(sse({ error: { message: '私人讨论原文 ' + secret } }));
    const failure = await factory()(input).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: 'rejected' });
    expect(JSON.stringify([failure, safeFailureDiagnostic(failure)])).not.toMatch(/私人讨论原文|offline-assistant-secret/);
  });

  it('私有签名和工具历史只回传到原任务，模型回显凭证时也脱敏', async () => {
    const { send, input, factory, body } = setup('deepseek', false);
    const model = factory();
    const tool = { id: 'abc', type: 'function', function: { name: tools[0].name, arguments: JSON.stringify({ query: secret }) } };
    send.mockResolvedValueOnce(Response.json({ choices: [
      { message: { reasoning_content: '任务内思考', tool_calls: [tool] }, finish_reason: 'tool_calls' },
    ] })).mockResolvedValueOnce(answer('deepseek', false)).mockResolvedValueOnce(answer('deepseek', false));
    const reply = await model(input);
    expect(JSON.stringify(reply)).not.toContain(secret);
    await model({ ...input, results: [{ id: 'abc', name: tools[0].name, content: 'Bearer hidden-token ' + secret }] });
    expect(JSON.stringify(body(1))).not.toMatch(/offline-assistant-secret|hidden-token/);
    expect(JSON.stringify(body(1))).toContain('任务内思考');
    await factory()(input);
    expect(JSON.stringify(body(2))).not.toMatch(/任务内思考|tool_calls/);
  });

  it.each(['assistant', 'story'] as const)('%s 学到的参数拒绝不污染同渠道另一侧', async stage => {
    const { channel, vault, client, send, input, factory, body } = setup('openai', false);
    channel.baseUrl = 'https://mock-compat.example/v1';
    const story = () => client.generate(channelSnapshot(channel, vault), [{ role: 'user', content: '剧情请求' }], { recordInspection: false });
    const assistant = () => factory()(input);
    const [first, other] = stage === 'story' ? [story, assistant] : [assistant, story];
    send.mockResolvedValueOnce(Response.json({ error: { code: 'unsupported_parameter', param: 'temperature' } }, { status: 400 }))
      .mockResolvedValueOnce(answer('openai', false)).mockResolvedValueOnce(answer('openai', false));
    await expect(first()).rejects.toMatchObject({ code: 'parameter_adjusted' });
    expect(send).toHaveBeenCalledTimes(1);
    await other();
    await first();
    expect(body(0).temperature).toBe(0.45);
    expect(body(1).temperature).toBe(0.45);
    expect(body(2)).not.toHaveProperty('temperature');
    expect(body(stage === 'story' ? 0 : 1)).not.toHaveProperty('tools');
    expect(channel.parameters.temperature).toBe(0.45);
  });

  it('官方能力声明双方可用，助手思考参数遭拒时只更新助手', async () => {
    const { channel, vault, send, input, factory, body } = setup('gemini', false);
    rememberThinkingCapability(channel, channel.defaultModel, { thinking: true });
    send.mockResolvedValueOnce(Response.json({ error: { param: 'generationConfig.thinkingConfig' } }, { status: 400 }))
      .mockResolvedValueOnce(answer('gemini', false));
    await expect(factory()(input)).rejects.toMatchObject({ code: 'rejected' });
    expect(body(0).generationConfig.thinkingConfig).toEqual({ includeThoughts: true });
    await factory()(input);
    expect(body(1).generationConfig).not.toHaveProperty('thinkingConfig');
    expect(channelSnapshot(channel, vault).thinkingCapability).toBe('gemini-summary');
  });

  it('同渠道使用独立中转探测缓存，助手探测结果不改变正文请求路由', async () => {
    const { channel, vault, send, input } = setup('openai');
    const assistant = channelSnapshot(channel, vault, channel.defaultModel, 'assistant');
    const story = channelSnapshot(channel, vault);
    send.mockRejectedValueOnce(new TypeError('mock CORS')).mockResolvedValueOnce(Response.json({ data: [] }));
    await expect(probeGenerationRelay(send, assistant, input.signal)).resolves.toMatchObject({ route: 'relay' });
    await expect(probeGenerationRelay(send, story, input.signal)).resolves.toMatchObject({ route: 'direct' });
    expect(await probeGenerationRelay(send, assistant, input.signal)).toEqual({ route: 'relay', diagnostic: 'cached' });
    expect(await probeGenerationRelay(send, story, input.signal)).toEqual({ route: 'direct', diagnostic: 'cached' });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true);
  });
});
