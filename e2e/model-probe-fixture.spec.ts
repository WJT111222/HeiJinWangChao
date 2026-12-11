import type { Page, Route } from '@playwright/test';
import { expect, test } from './helpers/test';

const origin = 'https://model-probe-fixture.mock.invalid';
const allEndpoints = `${origin}/v1/**`;
const models = `${origin}/v1/models?limit=100`;
const generation = `${origin}/v1/chat/completions`;
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

async function openFixturePage(page: Page) {
  await page.route('**/__model-probe-fixture', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>Model probe fixture</title>',
  }));
  await page.goto('/__model-probe-fixture');
}

async function browserFetch(
  page: Page,
  url: string,
  redirect: 'manual' | 'error',
  method: 'GET' | 'POST' = 'GET',
  abortBeforeFetch = false,
) {
  return page.evaluate(async ({ url, redirect, method, abortBeforeFetch }) => {
    const controller = new AbortController();
    if (abortBeforeFetch) controller.abort();
    const result = await fetch(url, {
      method,
      headers: { Authorization: 'Bearer model-probe-fixture-only', ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
      body: method === 'POST' ? JSON.stringify({ input: '合成生成请求' }) : undefined,
      signal: controller.signal,
      credentials: 'omit',
      redirect,
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    return result.json();
  }, { url, redirect, method, abortBeforeFetch });
}

function modelRoute(handledBy: string, calls: string[]) {
  return async (route: Route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    calls.push(`${handledBy} ${req.method()} ${new URL(req.url()).pathname}`);
    return route.fulfill({ headers: cors, json: { handledBy, data: req.postDataJSON() } });
  };
}

test('生成探针 fixture 放行模型列表与生成 Mock，并保留原回调的解挂', async ({ page, context }) => {
  await openFixturePage(page);
  const calls: string[] = [];
  const contextEarlier = modelRoute('context-earlier', calls);
  const contextLater = modelRoute('context-later', calls);
  const pageEarlier = modelRoute('page-earlier', calls);
  const pageLater = modelRoute('page-later', calls);
  await context.route(allEndpoints, contextEarlier);
  await context.route(allEndpoints, contextLater);
  await page.route(allEndpoints, pageEarlier);
  await page.route(allEndpoints, pageLater);

  expect(await browserFetch(page, models, 'manual')).toEqual({ data: [] });
  await expect(browserFetch(page, models, 'manual', 'GET', true)).rejects.toThrow(/AbortError/);
  expect(calls).toEqual([]);
  expect(await browserFetch(page, models, 'error')).toEqual({ handledBy: 'page-later', data: null });
  expect(await browserFetch(page, generation, 'error', 'POST')).toEqual({ handledBy: 'page-later', data: { input: '合成生成请求' } });
  expect(await browserFetch(page, models, 'manual', 'POST')).toEqual({ handledBy: 'page-later', data: { input: '合成生成请求' } });
  expect(await browserFetch(page, `${origin}/v1/health`, 'manual')).toEqual({ handledBy: 'page-later', data: null });
  const localModels = new URL('/v1/models', page.url()).href;
  await page.route(localModels, modelRoute('local-probe', calls));
  expect(await browserFetch(page, localModels, 'manual')).toEqual({ handledBy: 'local-probe', data: null });
  expect(calls).toEqual([
    'page-later GET /v1/models',
    'page-later POST /v1/chat/completions',
    'page-later POST /v1/models',
    'page-later GET /v1/health',
    'local-probe GET /v1/models',
  ]);

  await page.unroute(allEndpoints, pageLater);
  expect(await browserFetch(page, models, 'error')).toEqual({ handledBy: 'page-earlier', data: null });
  await page.unroute(allEndpoints, pageEarlier);
  expect(await browserFetch(page, models, 'error')).toEqual({ handledBy: 'context-later', data: null });
  await context.unroute(allEndpoints, contextLater);
  expect(await browserFetch(page, models, 'error')).toEqual({ handledBy: 'context-earlier', data: null });

  const sibling = await context.newPage();
  try {
    await openFixturePage(sibling);
    const previousCalls = calls.length;
    expect(await browserFetch(sibling, models, 'manual')).toEqual({ data: [] });
    expect(calls).toHaveLength(previousCalls);
  } finally {
    await sibling.close();
  }
});

test.describe('停用共享探针 Mock', () => {
  test.use({ mockGenerationProbe: false });

  test('生成探针沿用测试自己的网络路由', async ({ page }) => {
    await openFixturePage(page);
    const calls: string[] = [];
    await page.route(allEndpoints, modelRoute('explicit-probe', calls));
    expect(await browserFetch(page, models, 'manual')).toEqual({ handledBy: 'explicit-probe', data: null });
    expect(calls).toEqual(['explicit-probe GET /v1/models']);
  });
});
