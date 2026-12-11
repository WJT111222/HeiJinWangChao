import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AiClient } from '../services/ai/client';
import { channelSnapshot, type RequestSnapshot } from '../services/ai/snapshot';
import { CredentialVault } from '../services/ai/credentials';
import { newChannel, type Channel } from '../services/ai/configuration';
import { fetchWithRelay, relayAttempt, setRelayMode } from '../services/ai/corsRelay';
import { manualRetryOnly, safeAiError } from '../services/ai/errors';
import { transientStageError } from '../workflows/turnCoordinator';
import { variableFailure } from '../services/validation/variableDiagnostics';

const origin = 'https://game.example',
  base = 'https://open.bigmodel.cn/api/paas/v4';
const messages = [{ role: 'user' as const, content: '合成测试' }];
const reply = () => Response.json({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] });
function forwarded(response: Response) {
  response.headers.set('X-Heijin-Relay-Upstream', '1');
  return response;
}
const failed = () => new TypeError('Failed to fetch');
let vault: CredentialVault;
function snapshot(stage: RequestSnapshot['stage'] = 'story', options?: Partial<Channel>) {
  const channel = { ...newChannel(), baseUrl: base, defaultModel: 'glm-mock', ...options };
  vault.set(channel.id, 'synthetic-key');
  return channelSnapshot(channel, vault, channel.defaultModel, stage);
}
const relaySnapshot = () => snapshot('story', { generationRoute: 'relay' });
beforeEach(() => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, v: string) => {
      data.set(key, v);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
  vi.stubGlobal('window', { location: new URL(origin) });
  vi.stubGlobal('localStorage', storage);
  vault = new CredentialVault(storage, storage);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('直连成功只发一次', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(reply());
  expect((await new AiClient(send).generate(snapshot(), messages)).text).toBe('OK');
  expect(send.mock.calls.map((c) => c[0])).toEqual([base + '/chat/completions']);
});
it.each([
  ['http://192.168.10.4:18080/v1', 'local'],
  ['http://model-gateway.local:18080/v1', 'local'],
  ['http://[fe80::1]:18080/v1', 'local'],
  ['http://[::1]:18080/v1', 'loopback'],
  ['http://198.51.100.22:3100/v1', undefined],
] as const)('HTTP 渠道 %s 的模型分页和生成发向浏览器直连地址', async (baseUrl, addressSpace) => {
  if (addressSpace === 'loopback') {
    vi.stubGlobal('Request', class extends Request {
      readonly targetAddressSpace?: string;
      constructor(url: string, init?: RequestInit & { targetAddressSpace?: string }) {
        super(url, init);
        this.targetAddressSpace = init?.targetAddressSpace;
      }
    });
  }
  const route = snapshot('story', { baseUrl, generationRoute: addressSpace === 'loopback' ? undefined : 'relay' });
  const send = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ data: [{ id: 'a' }], next_cursor: 'next' }))
    .mockResolvedValueOnce(Response.json({ data: [{ id: 'b' }] }))
    .mockResolvedValueOnce(reply());
  const client = new AiClient(send);
  expect(await client.listModels(route)).toEqual(['a', 'b']);
  expect((await client.generate(route, messages)).text).toBe('OK');
  expect(send.mock.calls.map(([url]) => url)).toEqual([
    baseUrl + '/models', baseUrl + '/models?cursor=next', baseUrl + '/chat/completions',
  ]);
  for (const [, init] of send.mock.calls) {
    if (addressSpace) expect(init).toHaveProperty('targetAddressSpace', addressSpace);
    else expect(init).not.toHaveProperty('targetAddressSpace');
  }
});
it.each(['rejects', 'ignores'] as const)('浏览器 %s loopback 地址空间提示时，模型列表及生成仍直接发送', async behavior => {
  if (behavior === 'rejects') {
    vi.stubGlobal('Request', class extends Request {
      constructor(url: RequestInfo | URL, init?: RequestInit & { targetAddressSpace?: string }) {
        if (init?.targetAddressSpace === 'loopback') throw new TypeError('Invalid IPAddressSpace');
        super(url, init);
      }
    });
  }
  const baseUrl = 'http://127.0.0.1:18080';
  const route = snapshot('story', { baseUrl });
  const send = vi.fn<typeof fetch>(async (url, init) => {
    const request = new Request(url, init);
    return request.method === 'GET' ? Response.json({ data: [{ id: 'local-mock' }] }) : reply();
  });
  const client = new AiClient(send);
  expect(await client.listModels(route)).toEqual(['local-mock']);
  expect((await client.generate(route, messages)).text).toBe('OK');
  expect(send.mock.calls.map(([url, init]) => [url, init?.method ?? 'GET'])).toEqual([
    [baseUrl + '/models', 'GET'], [baseUrl + '/chat/completions', 'POST'],
  ]);
  for (const [, init] of send.mock.calls) expect(init).not.toHaveProperty('targetAddressSpace');
});
it.each([
  ['http://192.168.10.4:18080/v1', '请确认已在浏览器中允许访问本地网络，并且对方服务允许跨域。'],
  ['http://198.51.100.22:3100/v1', '请确认已在浏览器网站设置中允许本站的「不安全内容」，并且对方服务允许跨域。'],
] as const)('%s 的直连 TypeError 提供针对性建议且不重发生成请求', async (baseUrl, advice) => {
  const route = snapshot('story', { baseUrl, generationRoute: 'relay' });
  const send = vi.fn<typeof fetch>().mockRejectedValue(failed());
  const client = new AiClient(send);
  const error = await client.generate(route, messages).catch(value => value);
  expect(error).toMatchObject({ code: 'network', details: { fieldPath: 'channel.http_delivery_unknown' } });
  expect(safeAiError(variableFailure(error, 'request')).message).toContain(advice);
  expect(safeAiError(error).message).toContain('网络请求失败');
  expect(safeAiError(error).message).not.toContain('选用本站中转');
  expect(manualRetryOnly.has(error)).toBe(true);
  expect(send.mock.calls.map(([url]) => url)).toEqual([baseUrl + '/chat/completions']);

  send.mockClear();
  await expect(client.listModels(route)).rejects.toMatchObject({ code: 'network', message: expect.stringContaining(advice) });
  expect(send.mock.calls[0][0]).toBe(baseUrl + '/models');
  expect(send.mock.calls.every(([url]) => new URL(String(url)).origin === new URL(baseUrl).origin)).toBe(true);
});
it('HTTP 的直连选择优先于陈旧的中转标记，且不能跨过断点的明示传输授权', async () => {
  const baseUrl = 'http://relay.example:3100/v1';
  const plan = relayAttempt({ protocol: 'openai', baseUrl }, 'relay');
  expect(plan).toMatchObject({ route: 'direct', enabled: false });
  const url = baseUrl + '/chat/completions';
  const send = vi.fn<typeof fetch>().mockResolvedValue(reply());
  const stale = { ...plan, origin, route: 'relay' as const };
  await fetchWithRelay(send, url, { method: 'POST' }, stale);
  expect(send.mock.calls.map(([target]) => target)).toEqual([url]);
  const dispatch = vi.fn();
  await expect(fetchWithRelay(send, url, { method: 'POST' }, stale, {
    transmission: { route: 'relay', sent: false, dispatch }, signal: new AbortController().signal,
  })).rejects.toMatchObject({ details: { fieldPath: 'channel.confirmed_relay_unavailable' } });
  expect(dispatch).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(1);
});
it('官方 DeepSeek V4 Pro Variables 选中转时与直连正文一致，思考字段仍不算正式内容', async () => {
  const channel = { ...newChannel('deepseek'), defaultModel: 'deepseek-v4-pro' };
  vault.set(channel.id, 'synthetic-key');
  const direct = channelSnapshot(channel, vault, channel.defaultModel, 'variables');
  const route = channelSnapshot({ ...channel, generationRoute: 'relay' }, vault, channel.defaultModel, 'variables');
  const reasoning = '<命令>add economy.cash = 500</命令>';
  const response = () => Response.json({ choices: [{ message: { content: null, reasoning_content: reasoning }, finish_reason: 'stop' }] });
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(response()).mockResolvedValueOnce(forwarded(response()));
  const client = new AiClient(send);
  await expect(client.generate(direct, messages)).rejects.toMatchObject({ code: 'empty' });
  const onNativeReasoningDelta = vi.fn(), onRawTextDelta = vi.fn();
  await expect(client.generate(route, messages, { onNativeReasoningDelta, onRawTextDelta }))
    .rejects.toMatchObject({ code: 'empty' });
  expect(onNativeReasoningDelta).toHaveBeenCalledExactlyOnceWith(reasoning);
  expect(onRawTextDelta).not.toHaveBeenCalled();
  const url = 'https://api.deepseek.com/chat/completions';
  expect(send.mock.calls.map(call => call[0])).toEqual([url, origin + '/api/ai-relay?target=' + encodeURIComponent(url)]);
  expect(send.mock.calls[1][1]?.body).toBe(send.mock.calls[0][1]?.body);
  expect(JSON.parse(String(send.mock.calls[0][1]?.body))).toMatchObject({ thinking: { type: 'disabled' } });
});
it.each(['story', 'entities', 'variables', 'world', 'memory'] as const)(
  '%s 未获取响应的直连 POST 保持手动恢复',
  async (stage) => {
    const send = vi.fn<typeof fetch>().mockRejectedValueOnce(failed());
    const error = await new AiClient(send).generate(snapshot(stage), messages).catch(e => e);
    expect(error).toMatchObject({ code: 'network', details: { fieldPath: 'channel.delivery_unknown' } });
    const safe = safeAiError(error);
    expect(safe.message).toContain('网络请求失败，可能涉及网络连接、CORS 或 TLS');
    expect(safe.message).toContain('服务商可能已受理或计费。本次不会自动中转或重发');
    expect(manualRetryOnly.has(error)).toBe(true);
    const url = base + '/chat/completions';
    expect(send.mock.calls.map((c) => String(c[0]))).toEqual([url]);
  },
);
it.each([400, 401, 403, 404, 429, 500])(
  '收到 HTTP %i 后保留错误且不切换到中转；直连 500 仍允许外层基本重试',
  async (status) => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
    const error = await new AiClient(send).generate(snapshot(), messages).catch((e) => e);
    expect(error.status).toBe(status);
    expect(manualRetryOnly.has(error)).toBe(false);
    expect(transientStageError(error)).toBe(status === 500);
    expect(transientStageError(variableFailure(error, 'request'))).toBe(status === 500);
    expect(send).toHaveBeenCalledTimes(1);
  },
);
it('关闭中转仍保守处理网络失败，HTTP 500 策略照旧', async () => {
  setRelayMode('off');
  const send = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(failed())
    .mockResolvedValueOnce(new Response(null, { status: 500 }));
  const client = new AiClient(send),
    route = snapshot();
  const unknown = await client.generate(route, messages).catch(e => e);
  expect(unknown).toMatchObject({ code: 'network', details: { fieldPath: 'channel.delivery_unknown' } });
  expect(manualRetryOnly.has(unknown)).toBe(true);
  expect(transientStageError(await client.generate(route, messages).catch((e) => e))).toBe(true);
  expect(send.mock.calls.map((c) => c[0])).toEqual([
    base + '/chat/completions',
    base + '/chat/completions',
  ]);
});
it.each([400, 401, 403, 404, 429, 500])('中转上游 HTTP %i 保留直连错误语义且不再发送', async status => {
  const send = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status }))
    .mockResolvedValueOnce(forwarded(new Response(null, { status })));
  const client = new AiClient(send), route = snapshot();
  const direct = await client.generate(route, messages).catch(e => e);
  const relayed = await client.generate(relaySnapshot(), messages).catch(e => e);
  expect(relayed).toMatchObject({ code: direct.code, status });
  expect(relayed.details).toEqual(direct.details);
  expect(manualRetryOnly.has(direct)).toBe(false);
  expect(manualRetryOnly.has(relayed)).toBe(true);
  expect(transientStageError(relayed)).toBe(false);
  expect(send).toHaveBeenCalledTimes(2);
});
it.each(['phone', 'theater', 'imagePrompt'] as const)('%s 保留直连单次发送', async stage => {
  const send = vi.fn<typeof fetch>().mockRejectedValueOnce(failed());
  await expect(new AiClient(send).generate(snapshot(stage, { generationRoute: 'relay' }), messages)).rejects.toMatchObject({ code: 'network' });
  expect(send.mock.calls.map(call => call[0])).toEqual([base + '/chat/completions']);
});
it('中转没有返回可读响应时保持手动恢复，选择中转的单次请求只发一次', async () => {
  const send = vi.fn<typeof fetch>().mockRejectedValueOnce(failed());
  const error = await new AiClient(send).generate(relaySnapshot(), messages).catch(e => e);
  expect(error).toMatchObject({ code: 'network', details: { fieldPath: 'channel.relay_delivery_unknown' } });
  expect(manualRetryOnly.has(error)).toBe(true);
  expect(send.mock.calls.map(call => call[0])).toEqual([origin + '/api/ai-relay?target=' + encodeURIComponent(base + '/chat/completions')]);
});
it('选择的中转目标不合格或中转已关闭时，不发送生成请求', async () => {
  const send = vi.fn<typeof fetch>();
  const client = new AiClient(send);
  const unavailable = { code: 'configuration', details: { fieldPath: 'channel.generation_relay_unavailable' } };
  await expect(client.generate(snapshot('story', { generationRoute: 'relay', baseUrl: 'http://127.0.0.1:8080/v1' }), messages)).rejects.toMatchObject(unavailable);
  setRelayMode('off');
  await expect(client.generate(relaySnapshot(), messages)).rejects.toMatchObject(unavailable);
  expect(send).not.toHaveBeenCalled();
});
it('中转列表的下一页直连成功，无需中转响应标识', async () => {
  const send = vi.fn<typeof fetch>().mockRejectedValueOnce(failed())
    .mockResolvedValueOnce(forwarded(Response.json({ data: [{ id: 'a' }], next_cursor: 'next' })))
    .mockResolvedValueOnce(Response.json({ data: [{ id: 'b' }] }));
  expect(await new AiClient(send).listModels(snapshot())).toEqual(['a', 'b']);
  expect(send.mock.calls[2][0]).toBe(base + '/models?cursor=next');
  expect(send).toHaveBeenCalledTimes(3);
});
it.each([200, 404])('站点路由返回 HTTP %i 的页面时，准确报告中转不可用', async status => {
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(
    new Response('synthetic-private-page', { status, headers: { 'Content-Type': 'text/html' } }),
  );
  const error = await new AiClient(send).generate(relaySnapshot(), messages).catch(e => e);
  expect(error).toMatchObject({ code: 'network', status, details: { fieldPath: 'channel.relay_unavailable' } });
  expect(error.message).not.toContain('synthetic-private-page');
  expect(manualRetryOnly.has(error)).toBe(true);
  expect(transientStageError(error)).toBe(false);
  expect(send).toHaveBeenCalledTimes(1);
});
it('列表 GET 走中转；中转再失败也不探测其他候选端点', async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(failed())
    .mockResolvedValueOnce(forwarded(Response.json({ data: [{ id: 'glm-mock' }] })))
    .mockRejectedValueOnce(failed())
    .mockRejectedValueOnce(failed());
  const list = () => new AiClient(send).listModels(snapshot());
  expect(await list()).toEqual(['glm-mock']);
  await expect(list()).rejects.toMatchObject({
    code: 'network',
    details: { fieldPath: 'channel.relay' },
  });
  expect(send.mock.calls.map((c) => c[0])).toEqual(
    Array(2)
      .fill([base + '/models', origin + '/api/ai-relay?target=' + encodeURIComponent(base + '/models')])
      .flat(),
  );
});
it('显式中转继续读取 SSE，取得响应后流中断不切换路线', async () => {
  const frame = 'data: {"choices":[{"delta":{"content":"OK"}}]}\n\n';
  const stream = (s: string) => new Response(s, { headers: { 'Content-Type': 'text/event-stream' } });
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(forwarded(stream(frame + 'data: [DONE]\n\n')))
    .mockResolvedValueOnce(stream(frame));
  const client = new AiClient(send);
  expect((await client.generate(relaySnapshot(), messages, { stream: true })).text).toBe('OK');
  await expect(client.generate(snapshot(), messages, { stream: true })).rejects.toMatchObject({ code: 'stream_interrupted' });
  expect(send).toHaveBeenCalledTimes(2);
});
it.each(['cancelled', 'timeout'])('%s 与网络错误竞争时不补发', async (code) => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const send = vi.fn<typeof fetch>(
    (_, init) =>
      new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(failed()))),
  );
  const done = new AiClient(send)
    .generate(snapshot(), messages, { signal: controller.signal, timeoutSeconds: 1 })
    .catch(error => error);
  if (code === 'cancelled') controller.abort();
  else await vi.advanceTimersByTimeAsync(1000);
  const error = await done;
  expect(error).toMatchObject({ code });
  if (code === 'timeout') {
    expect(error).toMatchObject({ details: { fieldPath: 'channel.delivery_unknown' } });
    const safe = safeAiError(error);
    expect(safe.message).toContain('请求超时');
    expect(safe.message).toContain('服务商可能已受理或计费。本次不会自动中转或重发');
    expect(manualRetryOnly.has(error)).toBe(true);
  }
  expect(send).toHaveBeenCalledTimes(1);
});

it.each(['direct', 'relay'] as const)('旧断点等待最后一次授权核对后只发到选中的 %s 路径', async route => {
  let startCheck!: () => void, authorize!: () => void;
  const checking = new Promise<void>(done => { startCheck = done; });
  const approval = new Promise<void>(done => { authorize = done; });
  const send = vi.fn<typeof fetch>().mockRejectedValue(failed());
  let sent = false;
  const confirmedTransmission = {
    route, get sent() { return sent; },
    async dispatch(transmit: () => Promise<Response>) {
      startCheck(); await approval; sent = true; return transmit();
    },
  };
  const generate = new AiClient(send).generate(snapshot(), messages, { confirmedTransmission });
  await checking;
  expect(send).not.toHaveBeenCalled();
  authorize();
  await expect(generate).rejects.toMatchObject({ code: 'network', details: { fieldPath: 'channel.continuation_delivery_unknown' } });
  const url = base + '/chat/completions';
  expect(send.mock.calls.map(call => call[0])).toEqual([route === 'direct' ? url : origin + '/api/ai-relay?target=' + encodeURIComponent(url)]);
});

it('中转关闭时旧断点的中转授权不能降级到直连', async () => {
  setRelayMode('off');
  const dispatch = vi.fn(), send = vi.fn<typeof fetch>();
  await expect(new AiClient(send).generate(snapshot(), messages, {
    confirmedTransmission: { route: 'relay', sent: false, dispatch },
  })).rejects.toMatchObject({ details: { fieldPath: 'channel.confirmed_relay_unavailable' } });
  expect(dispatch).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});
