import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AiClient } from '../services/ai/client';
import { newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { AiError, manualRetryOnly } from '../services/ai/errors';
import { readFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { requestInspections } from '../services/ai/inspection';
import { channelSnapshot } from '../services/ai/snapshot';
import { defaultSettings } from '../ui/settings/model';
import { executeWithAutoRetry } from '../workflows/stageRetry';

const secret = 'lifecycle-fixture-only';
const store = { getItem: () => secret, setItem() {}, removeItem() {} };
const channel = { ...newChannel('openai'), baseUrl: 'https://runtime.mock.invalid', generationRoute: 'direct' as const };
const snapshot = channelSnapshot(channel, new CredentialVault(store, store), 'fixture-model');
const messages = [{ role: 'user' as const, content: '河畔的灯' }];
const reply = (content: string) => Response.json({
  choices: [{ message: { content }, finish_reason: 'stop' }], usage: { completion_tokens: 3 },
});

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] }); });
afterEach(() => { vi.useRealTimers(); requestInspections.clear(); });

it.each(['cancelled', 'timeout'])('相同生成并发时，首个请求 %s 与迟到响应均不影响另一个请求', async code => {
  let release!: (response: Response) => void;
  const send = vi.fn<typeof fetch>().mockImplementationOnce(() => new Promise<Response>(resolve => { release = resolve; }))
    .mockResolvedValueOnce(reply('如期收到'));
  const client = new AiClient(send), stop = new AbortController();
  const onDelta = vi.fn(), onResponseDiagnostics = vi.fn(() => { throw new Error(secret); });
  const first = client.generate(snapshot, messages, { stream: true, signal: stop.signal, timeoutSeconds: 1, onDelta })
    .catch((error: unknown) => error);
  const second = client.generate(snapshot, messages, { stream: true, onDelta, onResponseDiagnostics });
  const [newer, older] = requestInspections.getSnapshot();
  expect(newer.id).not.toBe(older.id);
  expect(send.mock.calls[0][1]?.body).toEqual(send.mock.calls[1][1]?.body);
  const result = await second;
  expect(result.text).toBe('如期收到');
  expect(onResponseDiagnostics).toHaveBeenCalledWith(expect.objectContaining({ complete: true }));
  expect(requestInspections.getSnapshot()).toMatchObject([
    { id: newer.id, status: 'received', statistics: { actual: { outputTokens: 3 } } },
    { id: older.id, status: 'pending' },
  ]);
  if (code === 'cancelled') stop.abort(secret);
  else await vi.advanceTimersByTimeAsync(1000);
  const failure = await first;
  expect(failure).toMatchObject({ code });
  if (code === 'timeout') {
    expect(failure).toMatchObject({ details: { fieldPath: 'channel.delivery_unknown' } });
    expect(failure instanceof AiError && manualRetryOnly.has(failure)).toBe(true);
  }
  release(reply('迟到内容'));
  await vi.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls.map(([, init]) => init?.signal?.aborted)).toEqual([true, false]);
  expect(onDelta.mock.calls).toEqual([['如期收到']]);
  expect(requestInspections.getSnapshot()).toMatchObject([
    { id: newer.id, status: 'received' }, { id: older.id, status: 'failed', errorCode: code },
  ]);
  expect(readFailureDiagnostic(result)).toMatchObject({ httpStatus: 200, finishReason: 'stop', complete: true });
  expect(readFailureDiagnostic(failure)?.httpStatus).toBeUndefined();
  expect(JSON.stringify([readFailureDiagnostic(result), readFailureDiagnostic(failure)])).not.toMatch(/河畔的灯|如期收到|迟到内容|lifecycle-fixture-only/);
  expect(vi.getTimerCount()).toBe(0);
});

it('已收到响应头但正文超时，只有阶段重试在退避结束后发出第二次相同请求', async () => {
  const cancel = vi.fn(), body = new ReadableStream<Uint8Array>({ cancel });
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(body)).mockResolvedValueOnce(reply('恢复'));
  const client = new AiClient(send), signal = new AbortController().signal, settings = defaultSettings();
  settings.runtime.failureAutoRetry = true;
  const onFailure = vi.fn<(error: unknown) => void>();
  const pending = executeWithAutoRetry({
    settings, signal, onFailure, onRetry: vi.fn(),
    run: () => client.generate(snapshot, messages, { signal, timeoutSeconds: 1 }),
  });
  await vi.advanceTimersByTimeAsync(1000);
  expect(cancel).toHaveBeenCalledOnce();
  expect(body.locked).toBe(false);
  expect(onFailure).toHaveBeenCalledOnce();
  const [failure] = onFailure.mock.calls[0];
  expect(failure).toMatchObject({ code: 'timeout', message: expect.stringContaining('请求超时') });
  expect(readFailureDiagnostic(failure)).toMatchObject({
    httpStatus: 200, elapsedMs: 1000, retry: { attempt: 1, scheduled: true, issued: false, waitMs: 3000 },
  });
  await vi.advanceTimersByTimeAsync(2999);
  expect(send).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  await expect(pending).resolves.toMatchObject({ text: '恢复' });
  expect(readFailureDiagnostic(failure)?.retry?.issued).toBe(true);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][1]?.body).toEqual(send.mock.calls[0][1]?.body);
  expect(requestInspections.getSnapshot()).toMatchObject([
    { status: 'received' }, { status: 'failed', errorCode: 'timeout' },
  ]);
  expect(vi.getTimerCount()).toBe(0);
});

it('并发生成失败不污染模型列表的路径回退、分页与脱敏诊断', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(secret, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ data: [{ id: 'a' }], next_cursor: 'private-cursor' }))
    .mockResolvedValueOnce(Response.json({ data: [{ id: 'b' }] }));
  const client = new AiClient(send), onDiagnostics = vi.fn(), onFailureDiagnostics = vi.fn();
  const listing = client.listModels(snapshot, { onDiagnostics, onFailureDiagnostics });
  const failed = client.generate(snapshot, messages, { recordInspection: false });
  await expect(failed).rejects.toMatchObject({ code: 'authorization', status: 401 });
  await expect(listing).resolves.toEqual(['a', 'b']);
  expect(send.mock.calls.map(([url]) => String(url).slice(channel.baseUrl.length))).toEqual([
    '/models', '/chat/completions', '/v1/models', '/v1/models?cursor=private-cursor',
  ]);
  expect(onFailureDiagnostics).not.toHaveBeenCalled();
  expect(onDiagnostics.mock.calls).toEqual([[{
    rawEntries: 2, validEntries: 2, filteredEntries: 0, duplicateEntries: 0, uniqueModels: 2,
    pages: 2, attemptedEndpoints: 2, complete: true, fullEndpointInput: false,
    endpoint: channel.baseUrl + '/v1/models', httpStatus: 200,
  }]]);
  expect(requestInspections.getSnapshot()).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});
