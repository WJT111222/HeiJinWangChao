import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AiClient } from '../../../services/ai/client';
import { newChannel } from '../../../services/ai/configuration';
import { CredentialVault } from '../../../services/ai/credentials';
import { AiError } from '../../../services/ai/errors';
import { wireRequest } from '../../../services/ai/protocols';
import { beginObservation, readRuntimeDiagnostics } from '../../../services/ai/runtime/diagnostics';
import { createGenerationRequest, createModelListRequest } from '../../../services/ai/runtime/requestManager';
import { channelSnapshot } from '../../../services/ai/snapshot';

const fixture = 'private-fixture';
const storage = { getItem: () => fixture, setItem() {}, removeItem() {} };
const channel = { ...newChannel('openai'), baseUrl: 'https://provider.example/v1' };
const snapshot = channelSnapshot(channel, new CredentialVault(storage, storage), 'test-model');
const messages = [{ role: 'user' as const, content: '不记录输入' }];
const settings = { stream: true, streamTimeouts: { idle: 3, total: 20 }, recordInspection: false };
const reply = () => Response.json({ choices: [{ message: { content: '不记录输出' }, finish_reason: 'stop' }] });

beforeEach(() => { vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] }); });
afterEach(() => {
  const count = vi.getTimerCount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  expect(count).toBe(0);
  expect(readRuntimeDiagnostics().active).toEqual([]);
});

it('并行记录隔离，快照只读副本，迟到的回调不改写终态', () => {
  const first = beginObservation(snapshot, settings, performance.now(), messages, settings.streamTimeouts);
  const second = beginObservation({ ...snapshot, model: 'other-model' }, {}, performance.now());
  vi.advanceTimersByTime(50);
  const { active } = readRuntimeDiagnostics();
  expect(active).toMatchObject([
    { model: 'test-model', stage: 'story', elapsedMs: 50, contextChars: messages[0].content.length,
      idleTimeoutSeconds: 3, totalTimeoutSeconds: 20, status: 'active' },
    { model: 'other-model', operation: 'listModels' },
  ]);
  expect(active[0].id).not.toBe(active[1].id);
  active[0].status = 'failed';
  expect(readRuntimeDiagnostics().active[0].status).toBe('active');
  first.fail(new AiError('authorization', 401));
  first.end();
  second.end();
  first.metrics.responseBytes = 400;
  first.end();
  expect(readRuntimeDiagnostics().latest).toMatchObject({ id: active[1].id, status: 'completed' });
  const { lastFailure } = readRuntimeDiagnostics();
  expect(lastFailure).toMatchObject({ id: active[0].id, errorCode: 'authorization', elapsedMs: 50 });
  expect(lastFailure?.responseBytes).toBeUndefined();
});

it('不保留异常文本、原始地址和未通过脱敏的模型名', () => {
  const entry = beginObservation({ ...snapshot, model: channel.baseUrl + '/' + fixture }, {}, performance.now(), messages);
  entry.fail(new Error('内部消息'));
  entry.end();
  expect(readRuntimeDiagnostics().latest).toMatchObject({ status: 'failed', errorCode: 'unknown' });
  expect(JSON.stringify(readRuntimeDiagnostics())).not.toMatch(/provider.example|private-fixture|内部消息|不记录输入/);
});

it('直接运行请求管理器，响应对象原样交回且不提前读取协议', async () => {
  const response = reply(), transport = vi.fn<typeof fetch>().mockResolvedValue(response);
  const wire = wireRequest(snapshot, messages, false);
  const request = createGenerationRequest(transport, {}, snapshot, messages, { recordInspection: false }, [], { theater: false });
  try {
    expect(await request.run(signal => request.send(wire, signal))).toBe(response);
    expect(response.bodyUsed).toBe(false);
    expect(transport).toHaveBeenCalledOnce();
  } finally { request.close(); }
  expect(readRuntimeDiagnostics().latest).toMatchObject({
    requestChars: String(wire.init.body).length, retryCount: 0, status: 'completed',
  });
});

it.each(['cancelled', 'timeout'] as const)('管理器处理 %s，与同时执行的请求及迟到数据隔离', async code => {
  const controller = new AbortController();
  const request = createGenerationRequest(vi.fn(), {}, snapshot, messages,
    { signal: controller.signal, timeoutSeconds: 1 }, [], { theater: false });
  let release!: () => void;
  const result = request.run(() => new Promise<void>(resolve => { release = resolve; }))
    .catch(request.failed).finally(() => request.close());
  const id = readRuntimeDiagnostics().active[0].id;
  await new AiClient(async () => reply()).generate(snapshot, messages, settings);
  expect(readRuntimeDiagnostics().active.map(item => item.id)).toEqual([id]);
  if (code === 'cancelled') controller.abort('私密取消原因');
  else await vi.advanceTimersByTimeAsync(1000);
  expect(await result).toMatchObject({ code });
  const final = readRuntimeDiagnostics();
  expect(code === 'cancelled' ? final.lastCancellation : final.lastFailure).toMatchObject({
    id, status: code, errorCode: code, cancellation: code === 'cancelled' ? 'external' : 'deadline',
  });
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(readRuntimeDiagnostics()).toEqual(final);
  expect(JSON.stringify(final)).not.toMatch(/私密取消原因|不记录输入|不记录输出|private-fixture/);
});

it('流式回落完整 JSON 保留字节数，观察器异常不改变返回值与调用次数', async () => {
  const bytes = (await reply().arrayBuffer()).byteLength;
  const transport = vi.fn<typeof fetch>().mockResolvedValue(reply());
  const result = await new AiClient(transport).generate(snapshot, messages, {
    ...settings, onResponseDiagnostics() { throw new Error(fixture); },
  });
  expect(result.text).toBe('不记录输出');
  expect(transport).toHaveBeenCalledOnce();
  expect(readRuntimeDiagnostics().latest).toMatchObject({
    operation: 'generate', responseBytes: bytes, wholeJsonFallback: true, retryCount: 0, status: 'completed',
  });
});

it('模型列表的 GET 中转重发与备用路径选择分别记数', async () => {
  vi.stubGlobal('window', { location: new URL('https://game.example') });
  vi.stubGlobal('localStorage', { getItem: () => null });
  const transport = vi.fn<typeof fetch>().mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(Response.json({ data: [] }, { headers: { 'X-Heijin-Relay-Upstream': '1' } }));
  const listing = createModelListRequest(transport, {}, snapshot, {});
  try {
    await listing.run(signal => listing.send(channel.baseUrl + '/models', {}, signal));
    expect(readRuntimeDiagnostics().active[0]).toMatchObject({ retryCount: 1, relayUsed: true, endpointFallback: false });
  } finally { listing.end(); }
  expect(transport).toHaveBeenCalledTimes(2);
  expect(readRuntimeDiagnostics().latest).toMatchObject({ retryCount: 1, relayUsed: true, endpointFallback: false });
  const fallback = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ data: [{ id: 'test-model' }] }));
  const alternate = channelSnapshot({ ...channel, baseUrl: 'https://provider.example' },
    new CredentialVault(storage, storage));
  expect(await new AiClient(fallback).listModels(alternate)).toEqual(['test-model']);
  expect(readRuntimeDiagnostics().latest).toMatchObject({ retryCount: 0, relayUsed: false, endpointFallback: true });
});

it('传输前被拒绝的非法超时及尚未登记的记录标识不进入运行态', async () => {
  const transport = vi.fn<typeof fetch>();
  const inspection = { kind: 'stage' as const, mode: 'regular' as const, revision: 1, modules: [],
    saveId: 'private-save', responseId: 'private-response' };
  for (const id of [inspection.saveId, inspection.responseId]) {
    const options = { inspection, timeoutSeconds: 'private-parameter' as unknown as number };
    await expect(new AiClient(transport).generate({ ...snapshot, model: 'model-' + id }, messages, options))
      .rejects.toMatchObject({ code: 'configuration' });
    expect(readRuntimeDiagnostics().latest).toMatchObject({ errorCode: 'configuration' });
    expect(JSON.stringify(readRuntimeDiagnostics())).not.toContain('private-');
  }
  expect(transport).not.toHaveBeenCalled();
});
