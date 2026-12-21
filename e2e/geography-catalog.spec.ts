import type { Page } from '@playwright/test';
import { goToCreationStep } from './helpers/creation';
import { expect, test } from './helpers/test';

// 一期暂不开放国际创角，直接调用浏览器内的生产查询接口和真实静态分片。
function openCatalog(page: Page) {
  return page.evaluateHandle(async path => {
    const { InternationalCatalog } = await import(path) as typeof import('../src/services/geography/catalog');
    return new InternationalCatalog();
  }, '/src/services/geography/catalog.ts');
}

async function openDomestic(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await goToCreationStep(page, 2);
  await page.getByRole('radio', { name: '自定义城市', exact: true }).check();
  return page.getByRole('region', { name: '自定义城市' });
}

test('@ui-webkit 国内建角不下载国际目录，分片失败后仍可选择国内城市并恢复查询', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/geography/')) requests.push(path);
  });
  const detail = await openDomestic(page);
  const search = detail.getByRole('searchbox', { name: '搜索城市' });
  await search.fill('苏州');
  await expect(detail.getByRole('button', { name: /^苏州/ })).toBeVisible();
  const catalog = await openCatalog(page);
  expect(requests).toEqual([]);

  for (const fault of ['http', 'truncated', 'corrupt']) {
    const before = requests.length;
    await page.route('**/geography/**', async route => {
      if (fault === 'http') return route.fulfill({ status: 503 });
      const bytes = await (await route.fetch()).body();
      if (fault === 'corrupt') bytes[bytes.length - 1] ^= 1;
      await route.fulfill({ status: 200, body: fault === 'truncated' ? bytes.subarray(0, 32) : bytes });
    });
    await expect(catalog.evaluate(c => c.search({ query: '東京' }))).rejects.toThrow();
    await page.unroute('**/geography/**');
    expect(requests.length).toBeGreaterThan(before);
  }
  const afterFailure = requests.length;
  await expect(search).toHaveValue('苏州');
  await detail.getByRole('button', { name: /^苏州/ }).click();
  await expect(detail.locator('.creation-city-chosen')).toContainText('江苏');
  await goToCreationStep(page, 3);
  expect(requests).toHaveLength(afterFailure);
  const recovered = await catalog.evaluate(c => c.search({ query: '東京', countryCode: 'JP' }));
  expect(recovered.items.map(city => city.id)).toContain('geo-gn-1850147');
});

test('@ui-webkit 主动取消及过期查找均隔离，中文别名和行政区组合始终命中同一城市', async ({ page }) => {
  await page.goto('/');
  const catalog = await openCatalog(page);
  const cancelled = await catalog.evaluate(async c => {
    const controller = new AbortController();
    const pending = c.search({ query: 'Paris', signal: controller.signal });
    controller.abort();
    return pending.then(() => 'resolved', error => error.name);
  });
  expect(cancelled).toBe('AbortError');

  // 首个请求已发出，延后响应，避免仅覆盖尚未发出请求的同步取消。
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/geography/**', async route => {
    await gate;
    await route.continue();
  }, { times: 1 });
  const started = page.waitForRequest('**/geography/**');
  const previous = catalog.evaluate(c => c.search({ query: 'London' }).then(() => 'resolved', error => error.name));
  await started;
  const latest = await catalog.evaluateHandle(c => ({
    pending: c.search({ query: '东京', countryCode: 'JP', admin1Code: '40' }),
  }));
  release();
  expect(await previous).toBe('AbortError');
  const tokyo = await latest.evaluate(async value =>
    (await value.pending).items.find(city => city.id === 'geo-gn-1850147'));
  expect(tokyo).toMatchObject({ name: 'Tokyo', geography: {
    country: { code: 'JP' }, admin1: { code: '40' }, timeZone: 'Asia/Tokyo',
  } });
  const japan = await catalog.evaluate(c => c.countries('日本', 'AS'));
  expect(japan.map(region => region.code)).toEqual(['JP']);
  const divisions = await catalog.evaluate(c => c.divisions('JP', 'Tokyo'));
  expect(divisions).toContainEqual(tokyo?.geography.admin1);
});

test('@ui-webkit 真实分片冷搜索、相邻页及万条后定位符合预算', async ({ page, browserName, isMobile }, info) => {
  await openDomestic(page);
  const catalog = await openCatalog(page);
  await page.evaluate(() => performance.clearResourceTimings());
  const cdp = browserName === 'chromium' ? await page.context().newCDPSession(page) : undefined;
  if (isMobile) await cdp?.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp?.send('HeapProfiler.collectGarbage');
  const heap = async () => (await cdp?.send('Runtime.getHeapUsage'))?.usedSize ?? 0;
  const baseline = await heap();
  let peak = baseline;
  let measuring: Promise<void> | undefined;
  // CDP 比采样间隔慢时共用在途请求，避免积压一队在测量完成后才执行的采样。
  const sample = () => measuring ??= heap().then(value => {
    peak = Math.max(value, peak);
    measuring = undefined;
  });
  const timer = cdp && setInterval(sample, 20);
  try {
    const results = [];
    for (const [query, offset] of [['San', 0], ['San', 20], ['', 12000], ['', 12020]] as const) {
      const result = await catalog.evaluate(async (c, request) => {
        const start = performance.now();
        const { items, hasMore } = await c.search(request);
        const ms = performance.now() - start;
        const entries = (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
          .filter(entry => new URL(entry.name).pathname.startsWith('/geography/'));
        return { items, hasMore, ms, requests: entries.length,
          bytes: entries.reduce((sum, entry) => sum + entry.encodedBodySize, 0) };
      }, { query, countryCode: 'US', offset, limit: 20 });
      await sample();
      expect(result.hasMore).toBe(true);
      expect(result.items).toHaveLength(20);
      expect(result.items.every(city => city.geography.country.code === 'US')).toBe(true);
      results.push(result);
    }
    for (const i of [0, 2]) {
      const ids = [...results[i].items, ...results[i + 1].items].map(city => city.id);
      expect(new Set(ids).size).toBe(40);
    }
    const heapLimit = await page.evaluate(() =>
      (performance as Performance & { memory?: { jsHeapSizeLimit: number } }).memory?.jsHeapSizeLimit);
    const metrics = { project: info.project.name, run: info.repeatEachIndex + 1, heapLimit,
      pages: results.map(({ ms, requests, bytes }) => ({ ms, requests, bytes })),
      baseline: cdp && baseline, peak: cdp && peak };
    console.log('GEOGRAPHY_METRICS', JSON.stringify(metrics));
    expect(results[0].requests).toBeGreaterThan(0);
    expect(results[0].ms).toBeLessThan(isMobile ? 4000 : 2000);
    // 第 12,001 条恰在分片边界。可命中缓存或读取该片，无需顺序读取前 12 片。
    expect(results[2].requests - results[1].requests).toBeLessThanOrEqual(1);
    expect(results[3].requests).toBe(results[2].requests);
    if (cdp) {
      expect(results[0].bytes).toBeGreaterThan(0);
      expect(peak - baseline).toBeLessThan(64 * 1024 * 1024);
    }
  } finally {
    clearInterval(timer);
    await measuring;
    await cdp?.detach();
  }
});
