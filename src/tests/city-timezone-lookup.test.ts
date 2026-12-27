import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as compression from '../compat/inflate';
import { InternationalCatalog } from '../services/geography/catalog';
import { checkCityTimeZone } from '../ui/creation/useCityDefaultTimeZone';
import { sfOpening } from './fixtures/openingSanFrancisco';

const sf = sfOpening.form.customCity;
const losAngeles = sf.geography.timeZone;

function localCatalog() {
  const fetch = vi.fn(async (path: string) =>
    new Response(await readFile('public' + new URL(path, 'https://localhost').pathname)));
  vi.stubGlobal('fetch', fetch);
  return { catalog: new InternationalCatalog(), fetch };
}

function checkDirectory(catalog: InternationalCatalog, id = sf.id) {
  const { country, admin1 } = sf.geography;
  return new Promise(resolve => {
    checkCityTimeZone(signal => catalog.defaultTimeZone(id, country.code, admin1.code, signal), resolve);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('按已选城市稳定身份读取默认时区，复用已加载分片', async () => {
  const { catalog, fetch } = localCatalog();
  const expected = { status: 'ready', defaultTimeZone: losAngeles };
  await expect(checkDirectory(catalog)).resolves.toEqual(expected);
  fetch.mockClear();
  await expect(checkDirectory(catalog)).resolves.toEqual(expected);
  expect(fetch).not.toHaveBeenCalled();
});

it.each([404, 503])('地区分片 HTTP %i 时明确读取失败，不提供恢复默认值', async status => {
  const { catalog, fetch } = localCatalog();
  await catalog.countries();
  fetch.mockResolvedValueOnce(new Response(null, { status }));
  await expect(checkDirectory(catalog)).resolves.toEqual({ status: 'failed' });
});

it('目录分片摘要不符时读取失败，不使用快照替代默认值', async () => {
  const { catalog, fetch } = localCatalog();
  await catalog.countries();
  fetch.mockResolvedValueOnce(new Response('damaged shard'));
  await expect(checkDirectory(catalog)).resolves.toEqual({ status: 'failed' });
});

it('查无记录与目录行未指定时区均返回缺值，不误报加载失败', async () => {
  await expect(checkDirectory(localCatalog().catalog, 'geo-gn-999999999')).resolves.toEqual({ status: 'missing' });
  const { catalog } = localCatalog();
  await catalog.countries();
  const row = [5391959, 'San Francisco', 'CA', null, null, []];
  vi.spyOn(compression, 'inflateBounded').mockResolvedValueOnce(new TextEncoder().encode(JSON.stringify([row])));
  await expect(checkDirectory(catalog)).resolves.toEqual({ status: 'missing' });
});

it('离线失败后连网不自动重发，主动重新核对可使用恢复的目录', async () => {
  const { catalog, fetch } = localCatalog();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  fetch.mockRejectedValueOnce(new TypeError('offline'));
  await expect(checkDirectory(catalog)).resolves.toEqual({ status: 'failed' });
  await vi.advanceTimersByTimeAsync(30_000);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  await expect(checkDirectory(catalog)).resolves.toEqual({ status: 'ready', defaultTimeZone: losAngeles });
});

function pendingRead() {
  let resolve!: (value: string) => void;
  let reject!: (reason: Error) => void;
  const pending = new Promise<string>((ok, fail) => { resolve = ok; reject = fail; });
  const load = vi.fn<(signal: AbortSignal) => Promise<string>>().mockReturnValue(pending);
  return { resolve, reject, load, signal: () => load.mock.calls[0][0] };
}

describe('城市默认时区查询的生命周期', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });

  it('模拟 StrictMode 挂载、同步清理及再次挂载，只发一次有效查询，延迟返回后解除超时', async () => {
    const read = pendingRead(), report = vi.fn();
    const dispose = checkCityTimeZone(read.load, report);
    dispose();
    const close = checkCityTimeZone(read.load, report);
    await vi.advanceTimersByTimeAsync(4999);
    expect(read.load).toHaveBeenCalledTimes(1);
    expect(read.signal().aborted).toBe(false);
    expect(report).not.toHaveBeenCalled();
    read.resolve(losAngeles);
    await vi.advanceTimersByTimeAsync(0);
    expect(report.mock.calls).toEqual([[{ status: 'ready', defaultTimeZone: losAngeles }]]);
    expect(vi.getTimerCount()).toBe(0);
    close();
  });

  it('从旧金山切至纽约，旧金山的迟到响应不能覆盖纽约', async () => {
    const first = pendingRead(), second = pendingRead(), report = vi.fn();
    const cancel = checkCityTimeZone(first.load, report);
    await vi.advanceTimersByTimeAsync(0);
    cancel();
    expect(first.signal().aborted).toBe(true);
    checkCityTimeZone(second.load, report);
    second.resolve('America/New_York');
    await vi.advanceTimersByTimeAsync(0);
    first.resolve(losAngeles);
    await vi.advanceTimersByTimeAsync(0);
    expect(report.mock.calls).toEqual([[{ status: 'ready', defaultTimeZone: 'America/New_York' }]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('取消时中止读取并清理定时器，卸载后的拒绝不会上报', async () => {
    const read = pendingRead(), report = vi.fn();
    const cancel = checkCityTimeZone(read.load, report);
    await vi.advanceTimersByTimeAsync(0);
    cancel();
    expect(read.signal().aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    read.reject(new DOMException('cancelled', 'AbortError'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(report).not.toHaveBeenCalled();
  });

  it('持续等待满五秒报告超时，旧请求在重新核对期间返回也不能提前放行', async () => {
    const old = pendingRead(), current = pendingRead(), report = vi.fn();
    checkCityTimeZone(old.load, report);
    await vi.advanceTimersByTimeAsync(4999);
    expect(report).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(old.signal().aborted).toBe(true);
    expect(report.mock.calls).toEqual([[{ status: 'timeout' }]]);
    expect(vi.getTimerCount()).toBe(0);
    checkCityTimeZone(current.load, report);
    old.resolve('Asia/Shanghai');
    await vi.advanceTimersByTimeAsync(0);
    expect(report).toHaveBeenCalledTimes(1);
    current.resolve(losAngeles);
    await vi.advanceTimersByTimeAsync(5000);
    expect(report.mock.calls).toEqual([[{ status: 'timeout' }], [{ status: 'ready', defaultTimeZone: losAngeles }]]);
    expect(old.load).toHaveBeenCalledTimes(1);
    expect(current.load).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
