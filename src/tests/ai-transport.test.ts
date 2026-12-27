import { getEventListeners } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAssistantModel } from '../assistant/transport';
import { StoryClock } from '../presets/tavern/timing';
import { AiClient } from '../services/ai/client';
import { newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { safeAiError } from '../services/ai/errors';
import { readFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { channelSnapshot } from '../services/ai/snapshot';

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
