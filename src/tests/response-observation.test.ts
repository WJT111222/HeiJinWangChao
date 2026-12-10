import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoryClock } from '../presets/tavern/timing';
import { AiClient, type RequestOptions } from '../services/ai/client';
import { newChannel, type Protocol } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { safeAiError } from '../services/ai/errors';
import { readFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { channelSnapshot, type RequestSnapshot } from '../services/ai/snapshot';

vi.mock('../app/product', () => ({ PRODUCT_VERSION: 'V0.0.0-test' }));

const protocols = ['openai', 'deepseek', 'anthropic', 'gemini'] as const;
const messages = [
  { role: 'system', content: '固定规则\n\n第二行' },
  { role: 'user', content: '固定输入：潮声。\n' },
] as const;
const text = '潮声。\n  下一行 🌊';
const native = '原生推理\n';
const compatible = '兼容推理\n';
const event = (data: unknown) => 'data: ' + JSON.stringify(data) + '\n\n';
const done = 'data: [DONE]\n\n';
const jsonMime = 'application/json';
const sseMime = 'text/event-stream';

function jsonResponse(body: unknown, mime = jsonMime) {
  return new Response(JSON.stringify(body), { headers: { 'content-type': mime } });
}
function sseResponse(body: string, mime = sseMime) {
  return new Response(body, { headers: { 'content-type': mime } });
}
function feed() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const response = new Response(new ReadableStream<Uint8Array>({
    start(value) { controller = value; },
  }), { headers: { 'content-type': sseMime } });
  return {
    response,
    send(data: string) { controller.enqueue(new TextEncoder().encode(data)); },
    close() { controller.close(); },
  };
}
function choice(field: 'message' | 'delta', fields: object, finish_reason?: string) {
  return { choices: [{ [field]: fields, finish_reason }] };
}
function providerJson(protocol: Protocol) {
  if (protocol === 'anthropic') return {
    content: [
      { type: 'thinking', thinking: native, signature: 'PRIVATE_SIGNATURE' },
      { type: 'redacted_thinking', data: 'PRIVATE_BLOCK' },
      { type: 'text', text: text.slice(0, 4) },
      { type: 'text', text: text.slice(4) },
    ],
    stop_reason: 'end_turn', usage: { input_tokens: 8, output_tokens: 4, cache_read_input_tokens: 3 },
  };
  if (protocol === 'gemini') return {
    candidates: [{ content: { parts: [{ text: native, thought: true }, { text }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 4, thoughtsTokenCount: 2 },
  };
  const content = '<think>' + compatible + '</think>\n' + text;
  return {
    ...choice('message', {
      reasoning_text: '另一个公开字段\n',
      content: protocol === 'deepseek' ? [{ type: 'text', text: content }, { type: 'other', text: 'PRIVATE_BLOCK' }] : content,
      reasoning_content: native,
    }, 'stop'),
    usage: { prompt_tokens: 8, completion_tokens: 4, prompt_cache_hit_tokens: 3 },
  };
}
function providerFrames(protocol: Protocol) {
  if (protocol === 'anthropic') return [
    event({ type: 'content_block_start', content_block: { type: 'thinking', thinking: native, signature: 'PRIVATE_SIGNATURE' } }),
    event({ type: 'content_block_delta', delta: { type: 'text_delta', text: '' } }),
    event({ type: 'content_block_start', content_block: { type: 'text', text: text.slice(0, 4) } }),
    event({ type: 'content_block_delta', delta: { type: 'text_delta', text: text.slice(4) } }),
    event({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } }),
    event({ type: 'message_stop' }),
  ];
  if (protocol === 'gemini') {
    const frame = (parts: object[], finishReason?: string) => event({
      candidates: [{ content: { parts }, finishReason }],
      ...(finishReason ? { usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 4 } } : {}),
    });
    return [
      frame([{ text: native, thought: true }]),
      frame([{ text: '' }]),
      frame([{ text: text.slice(0, 4) }, { text: '后续推理\n', thought: true }]),
      frame([{ text: text.slice(4) }], 'STOP'),
    ];
  }
  return [
    event(choice('delta', { reasoning_content: native })),
    event(choice('delta', { content: '' })),
    event(choice('delta', { content: '<thi' })),
    event(choice('delta', { content: 'nk>' + compatible + '</think>\n' + text.slice(0, 4), reasoning: '后续推理\n' })),
    ...(protocol === 'deepseek' ? [event(choice('delta', { content: [{ type: 'text', text: '只在原文观察中出现\n' }] }))] : []),
    event(choice('delta', { content: text.slice(4) })),
    event({ ...choice('delta', {}, 'stop'), usage: { completion_tokens: 4 } }),
    done,
  ];
}

function observing(protocol: Protocol = 'openai', stage: RequestSnapshot['stage'] = 'story') {
  const store = { getItem: () => 'fixture-secret', setItem() {}, removeItem() {} };
  const channel = { ...newChannel(protocol), baseUrl: 'https://observation.mock.invalid', defaultModel: 'fixture-model' };
  // Keep the serialized request fixed for the response observation snapshots.
  channel.parameters.maxOutputTokens = 8192;
  const snapshot = channelSnapshot(channel, new CredentialVault(store, store), undefined, stage);
  const clock = new StoryClock(), controller = new AbortController();
  const log: [number, string, unknown][] = [];
  const record = (kind: string, value: unknown) => log.push([clock.elapsed(), kind, value]);
  const callbacks = {
    onRawResponse: value => { record('onRawResponse', value); },
    onRawTextDelta: value => { record('onRawTextDelta', value); },
    onNativeReasoningDelta: value => { record('onNativeReasoningDelta', value); },
    onCompatibilityReasoningDelta: value => { record('onCompatibilityReasoningDelta', value); },
    onReasoningDelta: value => { record('onReasoningDelta', value); },
    onDelta: value => { record('onDelta', value); },
    onActivity: value => { record('onActivity', value); },
    onResponseDiagnostics: value => { record('onResponseDiagnostics', value); },
  } satisfies RequestOptions;
  function run(response: Response, options: RequestOptions = {}, which: Partial<typeof callbacks> = callbacks, expectedRequests = 1) {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      record('HTTP', init?.method);
      return response;
    });
    const result = new AiClient(fetcher).generate(snapshot, messages, {
      singleTransport: true, signal: controller.signal, storyClock: clock, recordInspection: false,
      ...which, ...options,
    }).then(value => ({ value, diagnostic: readFailureDiagnostic(value) }),
      error => ({ error: safeAiError(error), diagnostic: readFailureDiagnostic(error) }));
    return async () => {
      const outcome = await result;
      await vi.advanceTimersByTimeAsync(0);
      expect(fetcher).toHaveBeenCalledTimes(expectedRequests);
      // Each line retains the exact callback payload and its order at the fake-clock boundary.
      const serial = (value: unknown) => JSON.stringify(value, (_key, item: unknown) =>
        item === undefined ? { '[[undefined]]': true } : item);
      const report = [...log.map(entry => serial(entry)), serial(outcome), serial(clock.marks)].join('\n');
      expect(log.map(entry => serial(entry)).join('\n')).not.toMatch(/PRIVATE_SIGNATURE|PRIVATE_BLOCK|fixture-secret/);
      expect(report).not.toContain('fixture-secret');
      expect(report).toMatchSnapshot();
      return outcome;
    };
  }
  return { log, callbacks, controller, clock, run, record };
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date('2025-01-02T03:04:05Z'));
  vi.stubEnv('VITE_FEEDBACK_BUILD', 'development');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe.each(protocols)('%s 有序观察', protocol => {
  it.each([
    ['普通 JSON', false, jsonMime],
    ['请求流式但收到完整 JSON', true, jsonMime],
    ['非流式的 JSON 被标为 SSE', false, sseMime],
  ] as const)('%s', async (_label, stream, mime) => {
    const a = observing(protocol);
    expect(await a.run(jsonResponse(providerJson(protocol), mime), { stream })()).toMatchObject({
      value: { text, nativeReasoning: native },
    });
  });

  it.each([sseMime, 'text/plain'])('逐帧 SSE content-type=%s', async mime => {
    const a = observing(protocol), packets = providerFrames(protocol);
    if (mime === sseMime) {
      const input = feed();
      const result = a.run(input.response, { stream: true, streamTimeouts: { idle: 2, total: 4 } });
      await vi.advanceTimersByTimeAsync(10);
      for (const [index, packet] of packets.entries()) {
        input.send(packet);
        if (index === packets.length - 1) input.close();
        await vi.advanceTimersByTimeAsync(10);
      }
      expect(await result()).toMatchObject({ value: { text } });
      expect(a.clock.marks.firstReasoningMs).toBe(10);
      expect(a.log.find(([, name]) => name === 'onDelta')?.[0]).toBe(
        protocol === 'openai' || protocol === 'deepseek' ? 40 : 30,
      );
    } else {
      expect(await a.run(sseResponse(packets.join(''), mime), { stream: true })()).toMatchObject({ value: { text } });
    }
  });

  it.each([true, false])('Memory 意外 SSE，完整=%s', async complete => {
    const a = observing(protocol, 'memory'), packets = providerFrames(protocol);
    const input = complete ? packets : packets.slice(0, 3);
    expect(await a.run(sseResponse(input.join('')))()).toMatchObject({ error: { code: 'invalid_json' } });
    expect(a.log.map(([, kind]) => kind)).not.toContain('onRawResponse');
    expect(a.log.map(([, kind]) => kind)).not.toContain('onDelta');
    expect(a.log.at(-1)?.[2]).toMatchObject({
      memorySseFailure: complete ? 'unexpected_transport' : 'stream_interrupted',
    });
  });
});

describe.each([false, true])('流式=%s', stream => {
  const respond = (fields: object, finish = 'stop') => stream
    ? sseResponse(event(choice('delta', fields, finish)) + done)
    : jsonResponse(choice('message', fields, finish));
  it.each([
    ['空字符串', { content: '', reasoning_content: '' }],
    ['仅推理', { content: '', reasoning_content: native }],
  ])('%s 不成为正文', async (_label, fields) => {
    const a = observing();
    expect(await a.run(respond(fields), { stream })()).toMatchObject({ error: { code: 'empty' } });
  });
  it('只有前导 <think> 时保留兼容推理的独立回调', async () => {
    const a = observing();
    const fields = { content: '<think>' + compatible + '</think>\n' + text };
    expect(await a.run(respond(fields), { stream })()).toMatchObject({ value: { text, nativeReasoning: compatible } });
    expect(a.log.filter(([, key]) => key === 'onCompatibilityReasoningDelta').map(([, , value]) => value)).toEqual([compatible]);
    expect(a.log.some(([, key]) => key === 'onNativeReasoningDelta')).toBe(false);
  });
  it.each(['none', 'text', 'frame', 'all', 'cancel from diagnostics'] as const)('响应字段读取顺序和惰性：%s', async mode => {
    const a = observing();
    const fields = { reasoning_content: native, content: text, reasoning: '次要字段' };
    const payload = choice(stream ? 'delta' : 'message', fields, 'stop');
    const encoded = JSON.stringify(payload);
    const original = JSON.parse;
    // ownKeys is only needed to capture provider field order for onRawResponse.
    // Ordinary content/reasoning reads are individually visible even without callbacks.
    const observed = new Proxy<Record<string, unknown>>(fields, {
      ownKeys(target) {
        a.record('ownKeys', undefined);
        return Reflect.ownKeys(target);
      },
      get(target, key, receiver) {
        a.record('get', String(key));
        return Reflect.get(target, key, receiver);
      },
    });
    const { finish_reason } = payload.choices[0];
    vi.spyOn(JSON, 'parse').mockImplementation((source, reviver) => source === encoded
      ? { choices: [{ [stream ? 'delta' : 'message']: observed, finish_reason }] }
      : original(source, reviver));
    const { callbacks } = a;
    const registered = mode === 'all' ? callbacks : mode === 'text' ? { onRawTextDelta: callbacks.onRawTextDelta }
      : mode === 'frame' ? { onRawResponse: callbacks.onRawResponse } : {};
    const cancelling = mode === 'cancel from diagnostics' ? {
      ...callbacks,
      onResponseDiagnostics(value: Parameters<typeof callbacks.onResponseDiagnostics>[0]) {
        callbacks.onResponseDiagnostics(value);
        if (value.transport) a.controller.abort();
      },
    } : registered;
    const outcome = await a.run(respond(fields), { stream }, cancelling)();
    expect(a.log.filter(([, kind]) => kind === 'ownKeys')).toHaveLength(mode === 'frame' || mode === 'all' ? 1 : 0);
    if (mode === 'cancel from diagnostics') expect(outcome).toMatchObject({ error: { code: 'cancelled' } });
    else expect(outcome).toMatchObject({ value: { text } });
  });
  it.each(['onRawResponse', 'onRawTextDelta', 'onNativeReasoningDelta'] as const)('%s 内取消保留同组行为', async kind => {
    const a = observing();
    const cancelInside = (value: unknown) => {
      a.record(kind, value);
      a.controller.abort();
    };
    expect(await a.run(respond({ content: text, reasoning_content: native }), { stream, [kind]: cancelInside })())
      .toMatchObject({ error: { code: 'cancelled' } });
    expect(a.log.filter(([, key]) => ['onRawResponse', 'onRawTextDelta', 'onNativeReasoningDelta'].includes(key)).map(([, key]) => key))
      .toEqual(['onRawResponse', 'onRawTextDelta', 'onNativeReasoningDelta']);
  });
  it.each(['onRawResponse', 'onRawTextDelta', 'onNativeReasoningDelta', 'onResponseDiagnostics'] as const)('%s 抛错保留传播和隔离', async key => {
    const a = observing();
    const outcome = await a.run(respond({ content: text, reasoning_content: native }), {
      stream, [key](value: unknown) { a.record(key, value); throw new Error('PRIVATE_CALLBACK'); },
    })();
    if (key === 'onResponseDiagnostics') expect(outcome).toMatchObject({ value: { text } });
    else expect(outcome).toMatchObject({ error: { code: 'network' } });
  });
  it.each([
    ['length', false, 'output_limit'], ['max_tokens', true, 'ok'], ['content_filter', false, 'content_filter'],
  ] as const)('%s 观察与结束校验，允许截断=%s', async (finish, validateStoryOutputLimit, code) => {
    const a = observing();
    const outcome = await a.run(respond({ content: text, reasoning_content: native }, finish), { stream, validateStoryOutputLimit })();
    if (code === 'ok') expect(outcome).toMatchObject({ value: { text, outputLimited: true } });
    else expect(outcome).toMatchObject({ error: { code } });
  });
  it('HTTP 200 内嵌错误仍拒绝输出', async () => {
    const a = observing();
    const payload = { ...choice(stream ? 'delta' : 'message', { content: text, reasoning_content: native }, 'stop'),
      error: { code: 'server_error', message: 'PRIVATE_CALLBACK' } };
    const response = stream ? sseResponse(event(payload)) : jsonResponse(payload);
    expect(await a.run(response, { stream })()).toMatchObject({ error: { code: 'rejected' } });
  });
  it('未处理的工具调用不能成为正式输出', async () => {
    const a = observing('openai', stream ? 'story' : 'theater');
    const response = respond({ content: text, tool_calls: [{ function: { name: 'unknown' } }] }, 'tool_calls');
    expect(await a.run(response, { stream })()).toMatchObject({
      error: { code: stream ? 'unsupported' : 'invalid_output' },
    });
  });
});

describe('取消、SSE 终止与清理边界', () => {
  it.each(['发送前', '收到响应头', '首个正文前', '正式增量中', '等待结束尾帧'] as const)('%s取消', async when => {
    const a = observing(), input = feed();
    if (when === '发送前') a.controller.abort();
    const result = a.run(input.response, {
      stream: true, streamTimeouts: { idle: 2, total: 4 },
      onResponseDiagnostics(value) {
        a.callbacks.onResponseDiagnostics(value);
        if (when === '收到响应头' && !value.transport) a.controller.abort();
      },
    }, a.callbacks, when === '发送前' ? 0 : 1);
    await vi.advanceTimersByTimeAsync(15);
    if (when === '首个正文前') input.send(event(choice('delta', { reasoning_content: native })));
    if (when === '正式增量中' || when === '等待结束尾帧') input.send(event(choice('delta', { content: text })));
    if (when === '等待结束尾帧') input.send(event(choice('delta', {}, 'stop')));
    await vi.advanceTimersByTimeAsync(10);
    a.controller.abort();
    expect(await result()).toMatchObject({ error: { code: 'cancelled' } });
    expect(input.response.body?.locked).toBe(false);
  });
  it.each([
    ['EOF 缺少结束标记', '', 'stream_interrupted'],
    ['EOF 未完成的 SSE 帧', 'data: {"choices":', 'invalid_json'],
    ['SSE error 事件', 'event: error\ndata: {"error":{"code":"server_error","message":"PRIVATE_CALLBACK"}}\n\n', 'rejected'],
  ])('%s', async (_label, ending, code) => {
    const a = observing();
    const prefix = event(choice('delta', { content: text }));
    const response = sseResponse(prefix + ending);
    expect(await a.run(response, { stream: true, streamTimeouts: { idle: 2, total: 4 } })()).toMatchObject({ error: { code } });
  });
  it.each(['first_output', 'output_idle', 'terminal_tail', 'total'] as const)('可控时钟验证超时类型 %s', async kind => {
    const a = observing(), input = feed();
    const result = a.run(input.response, { stream: true, streamTimeouts: kind === 'total'
      ? { idle: 2, total: 2 } : kind === 'terminal_tail' ? { idle: 0.1, total: 4 } : { idle: 1, total: 4 } });
    await vi.advanceTimersByTimeAsync(25);
    if (kind !== 'first_output') input.send(event(choice('delta', { content: text })));
    if (kind === 'terminal_tail') input.send(event(choice('delta', {}, 'stop')));
    await vi.advanceTimersByTimeAsync(2100);
    expect(await result()).toMatchObject({ error: { code: 'timeout' }, diagnostic: { timeoutKind: kind } });
    expect(input.response.body?.locked).toBe(false);
  });
  it('Memory 的原文观察异常成为自己的诊断，仍不交付', async () => {
    const a = observing('deepseek', 'memory');
    const outcome = await a.run(sseResponse(providerFrames('deepseek').join('')), {
      onNativeReasoningDelta(value) {
        a.callbacks.onNativeReasoningDelta(value);
        throw new Error('PRIVATE_CALLBACK');
      },
    })();
    expect(outcome).toMatchObject({ error: { code: 'invalid_json' } });
    expect(a.log.at(-1)?.[2]).toMatchObject({ memorySseFailure: 'unknown' });
  });
});
