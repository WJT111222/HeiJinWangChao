import { getEventListeners } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAssistantModel } from '../assistant/transport';
import { StoryClock } from '../presets/tavern/timing';
import { runTransport, sendRequest } from '../services/ai/aiTransport';
import { AiClient } from '../services/ai/client';
import { newChannel } from '../services/ai/configuration';
import { relayAttempt } from '../services/ai/corsRelay';
import { CredentialVault } from '../services/ai/credentials';
import { AiError, safeAiError } from '../services/ai/errors';
import { readFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { wireRequest } from '../services/ai/protocols';
import { channelSnapshot } from '../services/ai/snapshot';
import { openTransportReader } from '../services/ai/transportReader';

const secret = 'transport-fixture-only';
const store = { getItem: () => secret, setItem() {}, removeItem() {} };
const vault = new CredentialVault(store, store);
const channel = newChannel('openai');
channel.generationRoute = 'direct';
channel.parameters = { temperature: 0.4, maxOutputTokens: 8192 };
const snapshot = channelSnapshot(channel, vault, 'fixture');
const messages = [{ role: 'user' as const, content: '过桥' }];
const frame = (delta: object, finish_reason?: string) =>
  'data: ' + JSON.stringify({ choices: [{ delta, finish_reason }] }) + '\r\n\r\n';

function feed(contentType = 'text/event-stream') {
  let writer!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({ start(c) { writer = c; }, cancel });
  const response = new Response(body, { headers: { 'Content-Type': contentType } });
  const send = vi.fn<typeof fetch>().mockResolvedValue(response);
  const push = (data: string) => writer.enqueue(new TextEncoder().encode(data));
  return { body, writer, push, cancel, response, send, client: new AiClient(send) };
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it.each([false, true])('直连请求逐字节保留正文、参数和传输选项，stream=%s', async stream => {
  const { body, writer, send, client } = feed(stream ? 'text/event-stream' : 'application/json');
  const raw = stream
    ? frame({ content: '桥🌉' }) + frame({ content: '下' }) + 'data: [DONE]'
    : JSON.stringify({ choices: [{ message: { content: '桥🌉下' }, finish_reason: 'stop' }] });
  for (const byte of new TextEncoder().encode(raw)) writer.enqueue(Uint8Array.of(byte));
  writer.close();
  const deltas: string[] = [];
  const result = await client.generate(snapshot, messages, { stream, onDelta: value => deltas.push(value) });
  expect(result.text).toBe('桥🌉下');
  expect(deltas).toEqual(stream ? ['桥🌉', '下'] : []);
  expect(send).toHaveBeenCalledOnce();
  const [url, request] = send.mock.calls[0];
  expect(url).toBe('https://api.openai.com/v1/chat/completions');
  expect(request).toMatchObject({
    method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
    body: JSON.stringify({ model: 'fixture', messages, stream, temperature: 0.4, max_completion_tokens: 8192 }),
  });
  const headers = new Headers(request?.headers);
  expect([...headers.keys()]).toEqual(['authorization', 'content-type']);
  expect(headers.get('content-type')).toBe('application/json');
  expect(headers.get('authorization') === 'Bearer ' + secret).toBe(true);
  expect(body.locked).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['cancelled', 'timeout'])('同一时刻触发停止和总时限，以先到的 %s 为准，迟到响应不交付', async code => {
  const external = new AbortController();
  const stop = () => external.abort();
  const { response, cancel } = feed();
  let release!: (response: Response) => void;
  const send = vi.fn<typeof fetch>(() => new Promise<Response>(resolve => { release = resolve; }));
  const onDelta = vi.fn();
  if (code === 'cancelled') setTimeout(stop, 1000);
  const pending = new AiClient(send).generate(snapshot, messages, {
    signal: external.signal, timeoutSeconds: 1, stream: true, onDelta,
  });
  const failed = expect(pending).rejects.toMatchObject({ code });
  if (code === 'timeout') setTimeout(stop, 1000);
  const signal = send.mock.calls[0][1]!.signal!;
  expect(signal).not.toBe(external.signal);
  vi.advanceTimersByTime(999);
  expect(signal.aborted).toBe(false);
  vi.advanceTimersByTime(1);
  await failed;
  expect(signal.aborted).toBe(true);
  expect(getEventListeners(external.signal, 'abort')).toHaveLength(0);
  expect(getEventListeners(signal, 'abort')).toHaveLength(0);
  release(response);
  await vi.advanceTimersByTimeAsync(0);
  expect(cancel).toHaveBeenCalledOnce();
  expect(onDelta).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['cancelled', 'timeout', 'stream_interrupted'])('已读首帧后 %s，释放读取器、监听及空闲和总时限', async code => {
  const { send, client, body, writer, push, cancel } = feed();
  const external = new AbortController();
  const storyClock = new StoryClock();
  const onDelta = vi.fn();
  const pending = client.generate(snapshot, messages, {
    stream: true, onDelta, storyClock, signal: external.signal, streamTimeouts: { idle: 2, total: 8 },
  });
  const failure = pending.catch((error: unknown) => error);
  push(frame({ content: '桥上' }));
  await vi.advanceTimersByTimeAsync(1999);
  expect(body.locked).toBe(true);
  expect(onDelta.mock.calls).toEqual([['桥上']]);
  if (code === 'cancelled') external.abort();
  if (code === 'stream_interrupted') writer.error(new TypeError(secret));
  await vi.advanceTimersByTimeAsync(1);
  const error = await failure;
  expect(error).toMatchObject({ code });
  const diagnostic = readFailureDiagnostic(error);
  if (code === 'timeout') expect(diagnostic).toMatchObject({ timeoutKind: 'output_idle' });
  if (code === 'stream_interrupted') expect(diagnostic).toMatchObject({ readError: true });
  expect(JSON.stringify([safeAiError(error), diagnostic]).includes(secret)).toBe(false);
  expect(cancel).toHaveBeenCalledTimes(code === 'stream_interrupted' ? 0 : 1);
  expect(send).toHaveBeenCalledOnce();
  expect(body.locked).toBe(false);
  expect(storyClock.onProgress).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
  expect(getEventListeners(external.signal, 'abort')).toHaveLength(0);
  expect(getEventListeners(send.mock.calls[0][1]!.signal!, 'abort')).toHaveLength(0);
  expect(onDelta.mock.calls).toEqual([['桥上']]);
});

it('正常结束原因之后的半截 UTF-8 不得被尾部静默窗口吞掉', async () => {
  const { client, push, body, writer, cancel } = feed();
  const failed = expect(client.generate(snapshot, messages, { stream: true })).rejects.toMatchObject({ code: 'stream_interrupted' });
  push(frame({ content: '桥下' }, 'stop'));
  writer.enqueue(Uint8Array.of(0xe6));
  await vi.advanceTimersByTimeAsync(250);
  await failed;
  expect(cancel).toHaveBeenCalledOnce();
  expect(body.locked).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

it.each([true, false])('原生工具只在收到完整参数和结束标志后交付，取消=%s', async abort => {
  const { client, push, cancel, send, body } = feed();
  const model = createAssistantModel(channelSnapshot(channel, vault, 'fixture', 'assistant'), { stream: true }, client);
  const external = new AbortController();
  const tools = [{ name: 'knowledge_search', description: '搜索', parameters: { type: 'object', properties: {} } }];
  const result = model({ messages, tools, results: [], signal: external.signal, onDelta: vi.fn() });
  push(frame({ tool_calls: [{ index: 0, id: 'one', function: { name: tools[0].name, arguments: '{"query":' } }] }));
  await vi.advanceTimersByTimeAsync(0);
  expect(body.locked).toBe(true);
  if (abort) {
    external.abort();
    await expect(result).rejects.toMatchObject({ code: 'cancelled' });
  } else {
    push(frame({ tool_calls: [{ index: 0, function: { arguments: '"过桥"}' } }] }, 'tool_calls') + 'data: [DONE]\n\n');
    expect((await result).calls).toEqual([{ id: 'one', name: tools[0].name, args: { query: '过桥' } }]);
  }
  expect(send).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledOnce();
  expect(body.locked).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

it.each([
  ['network', undefined],
  ['authorization', 401],
  ['rejected', 200],
] as const)('区分 %s 与上游响应，诊断不含凭证且只发送一次', async (code, status) => {
  const send = vi.fn<typeof fetch>();
  if (status === undefined) send.mockRejectedValue(new TypeError(secret));
  else send.mockResolvedValue(Response.json({ error: { message: secret } }, { status }));
  const error = await new AiClient(send).generate(snapshot, messages).catch((e: unknown) => e);
  expect(error).toMatchObject({ code });
  const diagnostic = readFailureDiagnostic(error);
  expect(diagnostic?.httpStatus).toBe(status);
  expect(JSON.stringify([error, safeAiError(error), diagnostic]).includes(secret)).toBe(false);
  expect(send).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

describe('runTransport', () => {
  const limits = { idle: 2, total: 8 };

  function expectReleased(clock: StoryClock, ...signals: AbortSignal[]) {
    expect(vi.getTimerCount()).toBe(0);
    expect(clock.onProgress).toBeUndefined();
    for (const signal of signals) expect(getEventListeners(signal, 'abort')).toHaveLength(0);
  }

  it.each(['success', 'provider', 'network'])('完成或抛错后解除双向监听及两种计时器，%s', async outcome => {
    const external = new AbortController();
    const clock = new StoryClock();
    const rejected = new AiError('rejected', 422);
    const run = vi.fn<(signal: AbortSignal) => Promise<string>>(async () => {
      if (outcome === 'provider') throw rejected;
      if (outcome === 'network') throw new TypeError('offline');
      return '完成';
    });
    const pending = runTransport({ signal: external.signal }, run, clock, limits);
    const internal = run.mock.calls[0][0];
    expect(internal).not.toBe(external.signal);
    expect(getEventListeners(external.signal, 'abort')).toHaveLength(1);
    expect(getEventListeners(internal, 'abort')).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(2);
    expect(clock.onProgress).toBeTypeOf('function');
    if (outcome === 'success') await expect(pending).resolves.toBe('完成');
    else if (outcome === 'provider') await expect(pending).rejects.toBe(rejected);
    else await expect(pending).rejects.toMatchObject({ code: 'network' });
    expectReleased(clock, external.signal, internal);
    external.abort();
    expect(internal.aborted).toBe(false);
  });

  it('预先取消时不探测、不发送、不开启预算', async () => {
    const signal = AbortSignal.abort();
    const clock = new StoryClock();
    const probe = vi.fn(), run = vi.fn();
    await expect(runTransport({ signal }, run, clock, limits, probe)).rejects.toMatchObject({ code: 'cancelled' });
    expect(probe).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    expect(clock.marks.budgetStartMs).toBeUndefined();
    expectReleased(clock, signal);
  });

  it('探测不消耗正式预算，取消后迟到的探测结果不会启动发送', async () => {
    const external = new AbortController();
    const clock = new StoryClock();
    let finish!: () => void;
    const probe = vi.fn<(signal: AbortSignal) => Promise<void>>(() => new Promise(resolve => { finish = resolve; }));
    const run = vi.fn();
    const pending = runTransport({ signal: external.signal }, run, clock, limits, probe);
    const internal = probe.mock.calls[0][0];
    vi.advanceTimersByTime(9000);
    expect(internal.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    external.abort();
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(internal.aborted).toBe(true);
    expect(run).not.toHaveBeenCalled();
    expect(clock.marks.budgetStartMs).toBeUndefined();
    expectReleased(clock, external.signal, internal);
  });

  it.each(['external', 'total', 'headers'])('运行中区分外部停止、总超时和等待响应头超时，%s', async cause => {
    const external = new AbortController();
    const clock = new StoryClock();
    const run = vi.fn<(signal: AbortSignal) => Promise<never>>(() => new Promise(() => {}));
    const pending = runTransport({ signal: external.signal, timeoutSeconds: 2 }, run, clock,
      cause === 'total' ? undefined : limits);
    const internal = run.mock.calls[0][0];
    clock.first('sentMs');
    vi.advanceTimersByTime(1999);
    expect(internal.aborted).toBe(false);
    if (cause === 'external') external.abort();
    else vi.advanceTimersByTime(1);
    await expect(pending).rejects.toMatchObject({ code: cause === 'external' ? 'cancelled' : 'timeout' });
    expect(clock.marks.timeoutKind).toBe(cause === 'external' ? undefined : cause);
    expect(internal.aborted).toBe(true);
    expect(external.signal.aborted).toBe(cause === 'external');
    expectReleased(clock, external.signal, internal);
  });
});

describe('sendRequest', () => {
  it.each([
    ['openai', 'authorization'],
    ['deepseek', 'authorization'],
    ['gemini', 'x-goog-api-key'],
    ['anthropic', 'x-api-key'],
    ['vertex', 'authorization'],
    ['vertex', 'x-goog-api-key'],
  ] as const)('原样传送 %s 地址、%s 认证和正文，仅覆盖传输策略', async (protocol, auth) => {
    const provider = newChannel(protocol);
    if (protocol === 'vertex') provider.vertex = {
      auth: auth === 'authorization' ? 'oauth' : 'apiKey', projectId: 'sample-project', location: 'global',
    };
    const target = channelSnapshot(provider, vault, 'fixture');
    const { url, init } = wireRequest(target, messages, false);
    const original = new Headers(init.headers);
    const signal = new AbortController().signal;
    const response = Response.json({ ok: true });
    const send = vi.fn<typeof fetch>().mockResolvedValue(response);
    const result = await sendRequest(send, url, {
      ...init, signal: AbortSignal.abort(), credentials: 'include', redirect: 'follow', cache: 'reload', referrerPolicy: 'origin',
    }, signal, relayAttempt(target.channel));
    expect(send).toHaveBeenCalledOnce();
    const [address, request] = send.mock.calls[0];
    expect(address).toBe(url);
    expect(request?.signal).toBe(signal);
    expect(request).toMatchObject({
      method: 'POST', body: init.body, credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
    });
    const headers = new Headers(request?.headers);
    expect(headers.get(auth) === (auth === 'authorization' ? 'Bearer ' + secret : secret)).toBe(true);
    expect([...headers.keys()]).toEqual([...original.keys()]);
    for (const [key, value] of original) expect(headers.get(key) === value).toBe(true);
    expect(result).toBe(response);
    expect(response.bodyUsed).toBe(false);
  });

  it.each([
    [401, 'authorization', undefined],
    [404, 'not_found', { fieldPath: 'channel.model' }],
    [422, 'rejected', undefined],
    [429, 'rate_limit', { quota: true, retryAfterMs: 3000 }],
    [503, 'server', { retryAfterMs: 3000 }],
  ] as const)('保留 HTTP %i 的分类和错误详情，不重发', async (status, code, details) => {
    const { url, init } = wireRequest(snapshot, messages, false);
    const error = { code: status === 404 ? 'model_not_found' : status === 429 ? 'insufficient_quota' : 'unavailable' };
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error }, { status, headers: { 'Retry-After': '3' } }));
    const observe = vi.fn();
    await expect(sendRequest(send, url, init, new AbortController().signal, relayAttempt(channel), {
      snapshot, observe, presetSampling: false, secrets: [secret],
    })).rejects.toMatchObject({ code, status, details });
    expect(observe).toHaveBeenNthCalledWith(1, { transport: 'http', httpStatus: status, complete: false });
    expect(send).toHaveBeenCalledOnce();
  });

  it('直连 POST 未收到响应时保留投递不明，不重发', async () => {
    const { url, init } = wireRequest(snapshot, messages, true);
    const external = new AbortController();
    const send = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('failed to fetch'));
    await expect(sendRequest(send, url, init, external.signal, relayAttempt(channel))).rejects.toMatchObject({
      code: 'network', details: { fieldPath: 'channel.delivery_unknown' },
    });
    expect(send).toHaveBeenCalledOnce();
  });

  it('取消后才返回的响应释放正文，不触发响应回调', async () => {
    const { url, init } = wireRequest(snapshot, messages, true);
    const external = new AbortController();
    const { send, cancel } = feed();
    const onResponse = vi.fn();
    const pending = sendRequest(send, url, init, external.signal, relayAttempt(channel), {
      snapshot, observe: vi.fn(), presetSampling: false, onResponse, secrets: [secret],
    });
    external.abort();
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
    expect(onResponse).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
  });
});

describe('openTransportReader', () => {
  it('SSE 字节逐块解码，保留跨块 UTF-8、CRLF 和 EOF', async () => {
    const { body, writer } = feed();
    const signal = new AbortController().signal;
    const reader = openTransportReader(body, signal);
    const raw = frame({ content: '桥🌉' }) + 'data: [DONE]\r\n\r\n';
    const bytes = new TextEncoder().encode(raw);
    for (const byte of bytes) writer.enqueue(Uint8Array.of(byte));
    writer.close();
    let text = '';
    for (let i = 0; i <= bytes.length; i++) {
      const chunk = await reader.read();
      expect(chunk?.done).toBe(i === bytes.length);
      text += reader.decode(chunk!);
    }
    expect(text).toBe(raw);
    reader.release();
    expect(body.locked).toBe(false);
    expect(getEventListeners(signal, 'abort')).toHaveLength(0);
  });

  it('已到截止点不取走队列数据，挂起读取按绝对时间到期并检测半个字符', async () => {
    const { body, writer, cancel } = feed();
    const signal = new AbortController().signal;
    const reader = openTransportReader(body, signal);
    vi.advanceTimersByTime(500);
    writer.enqueue(Uint8Array.of(0xe6));
    expect(reader.read(performance.now())).toBeUndefined();
    const chunk = await reader.read(performance.now() + 250);
    reader.clearDeadline();
    expect(vi.getTimerCount()).toBe(0);
    expect(reader.decode(chunk!)).toBe('');
    const pending = reader.read(performance.now() + 250);
    vi.advanceTimersByTime(249);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1);
    await expect(pending).resolves.toBeUndefined();
    reader.clearDeadline();
    expect(reader.hasPartialCharacter()).toBe(true);
    reader.release();
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
    expect(getEventListeners(signal, 'abort')).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('非法 UTF-8 保留中断分类与调用方指定的诊断路径', () => {
    const { body } = feed();
    const reader = openTransportReader(body, new AbortController().signal);
    expect(() => reader.decode({ done: false, value: Uint8Array.of(0xff) }, 'tavern.upstream.utf8'))
      .toThrow(expect.objectContaining({ code: 'stream_interrupted', details: { fieldPath: 'tavern.upstream.utf8' } }));
    reader.release();
    expect(body.locked).toBe(false);
  });

  it('取消挂起的读取后可立即清理截止计时、解锁并移除监听', async () => {
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const body = new ReadableStream<Uint8Array>({ cancel });
    const external = new AbortController();
    const reader = openTransportReader(body, external.signal);
    const pending = reader.read(performance.now() + 250);
    expect(body.locked).toBe(true);
    external.abort();
    await expect(pending).resolves.toMatchObject({ done: true });
    reader.clearDeadline();
    reader.release();
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
    expect(getEventListeners(external.signal, 'abort')).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
