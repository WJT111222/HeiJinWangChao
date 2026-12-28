import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AiClient } from '../../../services/ai/client';
import { newChannel } from '../../../services/ai/configuration';
import { CredentialVault } from '../../../services/ai/credentials';
import { readRuntimeDiagnostics } from '../../../services/ai/runtime/diagnostics';
import { channelSnapshot } from '../../../services/ai/snapshot';

const storage = { getItem: () => 'dispatch-fixture', setItem() {}, removeItem() {} };
const baseUrl = 'https://provider.example';
const snapshot = channelSnapshot({ ...newChannel('openai'), baseUrl, generationRoute: 'relay' },
  new CredentialVault(storage, storage), 'test-model');
const relay = (url: string) => 'https://game.example/api/ai-relay?target=' + encodeURIComponent(url);
const headers = { 'X-Heijin-Relay-Upstream': '1' };
const primary = baseUrl + '/models', alternate = baseUrl + '/v1/models', next = primary + '?cursor=two';
const routes = [
  { name: '首选', urls: [primary] },
  { name: '切换端点', urls: [primary, alternate] },
  { name: '中转重发', urls: [primary, relay(primary)] },
  { name: '备用端点中转', urls: [primary, alternate, relay(alternate)] },
  { name: '正常翻页', urls: [primary, next] },
  { name: '连续两页中转', urls: [primary, relay(primary), next, relay(next)] },
];
const outcomes = ['completed', 'authorization', 'network', 'cancelled', 'timeout'] as const;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
  vi.stubGlobal('window', { location: new URL('https://game.example') });
  vi.stubGlobal('localStorage', { getItem: () => null });
});
afterEach(() => {
  const timers = vi.getTimerCount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  expect(timers).toBe(0);
  expect(readRuntimeDiagnostics().active).toEqual([]);
});

it.each(routes.flatMap(route => outcomes.map(outcome => ({ ...route, outcome }))))(
  '模型列表 $name / $outcome 在发出时计数，迟到结果不改写终态', async ({ urls, outcome }) => {
    const controller = new AbortController();
    const active: ReturnType<typeof readRuntimeDiagnostics>['active'] = [];
    let release!: (response: Response) => void, disconnect!: () => void;
    const send = vi.fn<typeof fetch>(() => {
      active.push(readRuntimeDiagnostics().active[0]);
      const index = active.length - 1;
      if (index === urls.length - 1) return new Promise<Response>((resolve, reject) => {
        release = resolve; disconnect = () => reject(new Error('offline'));
      });
      if (urls[index + 1] === alternate) return Promise.resolve(new Response(null, { status: 404 }));
      if (urls[index + 1] === next)
        return Promise.resolve(Response.json({ data: ['first'], next_cursor: 'two' }, { headers }));
      return Promise.reject(new TypeError('Failed to fetch'));
    });
    const result = new AiClient(send).listModels(snapshot, { signal: controller.signal, timeoutSeconds: 1 })
      .catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    const success = () => Response.json({ data: ['last'] }, { headers });
    if (outcome === 'cancelled') controller.abort();
    else if (outcome === 'timeout') await vi.advanceTimersByTimeAsync(1000);
    else if (outcome === 'network') disconnect();
    else if (outcome === 'authorization') release(new Response(null, { status: 401, headers }));
    else release(success());
    if (outcome === 'completed') expect(await result).toEqual(urls.includes(next) ? ['first', 'last'] : ['last']);
    else expect(await result).toMatchObject({ code: outcome });

    const final = readRuntimeDiagnostics();
    if (outcome === 'cancelled' || outcome === 'timeout') {
      release(success());
      await vi.advanceTimersByTimeAsync(0);
      expect(readRuntimeDiagnostics()).toEqual(final);
    }
    expect(send.mock.calls.map(([url]) => url)).toEqual(urls);
    const expected = urls.map((_, index) => {
      const sent = urls.slice(0, index + 1);
      const retryCount = sent.filter(url => url.startsWith('https://game.example/')).length;
      return { endpointFallback: sent.includes(alternate), relayUsed: retryCount > 0, retryCount };
    });
    expect(final.latest).toMatchObject({ ...expected.at(-1), id: active[0].id,
      status: outcome === 'network' || outcome === 'authorization' ? 'failed' : outcome });
    if (outcome !== 'completed')
      expect(outcome === 'cancelled' ? final.lastCancellation : final.lastFailure).toEqual(final.latest);
    expect(active).toMatchObject(expected);
  });

it.each(['completed', 'cancelled', 'timeout'])('预选中转 POST / %s 在传输时已标记使用中转，重发次数为零', async outcome => {
  const controller = new AbortController();
  let release!: (response: Response) => void;
  const send = vi.fn<typeof fetch>(() => new Promise<Response>(resolve => { release = resolve; }));
  const result = new AiClient(send).generate(snapshot, [{ role: 'user', content: '测试' }],
    { signal: controller.signal, timeoutSeconds: 1, recordInspection: false }).catch((error: unknown) => error);
  const [active] = readRuntimeDiagnostics().active;
  const reply = () => Response.json({ choices: [{ message: { content: '完成' }, finish_reason: 'stop' }] }, { headers });
  if (outcome === 'cancelled') controller.abort();
  else if (outcome === 'timeout') await vi.advanceTimersByTimeAsync(1000);
  else release(reply());
  expect(await result).toMatchObject(outcome === 'completed' ? { text: '完成' } : { code: outcome });
  const final = readRuntimeDiagnostics();
  if (outcome !== 'completed') {
    release(reply());
    await vi.advanceTimersByTimeAsync(0);
    expect(readRuntimeDiagnostics()).toEqual(final);
  }
  expect(send.mock.calls).toEqual([[relay(baseUrl + '/chat/completions'), expect.objectContaining({ method: 'POST' })]]);
  const expected = { relayUsed: true, retryCount: 0, endpointFallback: false };
  expect(final.latest).toMatchObject({ ...expected, status: outcome });
  expect(active).toMatchObject({ ...expected, status: 'active' });
});
