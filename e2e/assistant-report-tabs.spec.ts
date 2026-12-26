import type { Page } from '@playwright/test';
import { expect, test } from './helpers/test';
import { localFeedback } from './helpers/feedbackServer';

const service = '/src/services/feedback/automatic.ts';
type Automatic = typeof import('../src/services/feedback/automatic');

async function prepare(page: Page) {
  await page.goto('/prompts/manifest.json');
  await page.evaluate(async path => {
    const api: Automatic = await import(path);
    await import('/src/services/storage/idb.ts' as string);
    await import('/src/tests/fixtures/automaticReport.ts' as string);
    api.startAutomaticReports();
  }, service);
}

function enabled(page: Page) {
  return page.evaluate(async path => ((await import(path)) as Automatic).readDiagnosticSettings().automatic, service);
}

async function toggle(page: Page, automatic: boolean) {
  expect(await page.evaluate(async ({ path, automatic }) =>
    ((await import(path)) as Automatic).updateDiagnosticSettings({ automatic }), { path: service, automatic })).toBe(true);
}

async function modelFailure(page: Page, text: string) {
  expect(await page.evaluate(async text => {
    const { captureModelFailure } = await import('/src/tests/fixtures/automaticReport.ts' as string);
    return captureModelFailure('world', text);
  }, text)).toBe('attached');
}

function capture(page: Page, time: string, stage: 'assistant' | 'storage' | 'story') {
  return page.evaluate(async ({ path, time, stage }) => {
    const api: Automatic = await import(path);
    if (stage === 'story') api.queueAutomaticReport({ time, stage, code: 'network', classification: 'channel' });
    else api.queueAutomaticReport({ time, stage, code: stage === 'assistant' ? 'tool_failed' : 'storage', classification: 'program' });
  }, { path: service, time, stage });
}

// Inspect the actual shared queue so "nothing was sent" cannot pass if capture itself failed.
function queued(page: Page) {
  return page.evaluate(async () => {
    const { request } = await import('/src/services/storage/idb.ts' as string) as typeof import('../src/services/storage/idb');
    const db = await request(indexedDB.open('heijin.feedback-outbox', 1));
    try {
      const queues = await request(db.transaction('queue').objectStore('queue').getAll());
      return queues.flat().map(task => ({
        id: task.submission.submissionId, closed: task.closed, error: task.submission.feedback.errors[0],
      }));
    } finally { db.close(); }
  });
}

test('同源两页离线捕获同一类故障，联网只发送一次，另一页关闭后彻底清队', async ({ context, page }) => {
  const reports: { submissionId: string; feedback: { source: string; errors: unknown[] } }[] = [];
  await context.route('**/api/feedback', route => {
    reports.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: { id: '776ffb65-f44a-47c7-a50b-153ad3e7fb2d' } });
  });
  const other = await context.newPage();
  await Promise.all([prepare(page), prepare(other)]);
  await toggle(page, true);
  await expect.poll(() => enabled(other)).toBe(true);
  await context.setOffline(true);
  await expect.poll(() => Promise.all([page, other].map(tab => tab.evaluate(() => navigator.onLine)))).toEqual([false, false]);
  const firstAt = new Date(Date.now() - 500).toISOString();
  const time = new Date().toISOString();
  await Promise.all([capture(page, firstAt, 'assistant'), capture(other, time, 'assistant')]);
  const error = { firstAt, time, count: 2, stage: 'assistant', code: 'tool_failed', classification: 'program', ref: 1, attachmentStatus: 'unavailable' };
  await expect.poll(() => queued(page)).toEqual([{ id: expect.any(String), closed: false, error }]);
  const [{ id }] = await queued(page);
  expect(reports).toHaveLength(0);
  await context.setOffline(false);
  await expect.poll(() => queued(other)).toEqual([{ id, closed: true, error }]);
  expect(reports).toHaveLength(1);
  expect(reports[0]).toMatchObject({ submissionId: id, feedback: { source: 'automatic', errors: [error] } });

  await context.setOffline(true);
  await expect.poll(() => other.evaluate(() => navigator.onLine)).toBe(false);
  await capture(other, new Date().toISOString(), 'storage');
  await expect.poll(() => queued(other)).toHaveLength(2);
  await toggle(page, false);
  await expect.poll(() => enabled(other)).toBe(false);
  await expect.poll(() => queued(other)).toEqual([]);
  await context.setOffline(false);
  await toggle(other, true);
  await expect.poll(() => enabled(page)).toBe(true);
  await capture(page, new Date().toISOString(), 'assistant');
  await expect.poll(() => reports.length).toBe(2);
  expect(reports[1].submissionId).not.toBe(id);
  expect(reports[1].feedback.errors).toEqual([expect.objectContaining({ stage: 'assistant', code: 'tool_failed' })]);
});

test('跨页重复及乱序的渠道故障在线重入后仍需第三次不同故障才发送，索引不外发', async ({ context, page }) => {
  const reports: { submissionId: string; feedback: { source: string; errors: unknown[] } }[] = [];
  await context.route('**/api/feedback', route => {
    reports.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: { id: '776ffb65-f44a-47c7-a50b-153ad3e7fb2d' } });
  });
  const other = await context.newPage();
  await Promise.all([prepare(page), prepare(other)]);
  await toggle(page, true);
  await expect.poll(() => enabled(other)).toBe(true);
  await context.setOffline(true);
  await expect.poll(() => Promise.all([page, other].map(tab => tab.evaluate(() => navigator.onLine)))).toEqual([false, false]);

  const now = Date.now();
  const [a, b, c] = [now - 500, now - 250, now].map(at => new Date(at).toISOString());
  const error = { stage: 'story', code: 'network', classification: 'channel', ref: 1, attachmentStatus: 'unavailable' };
  await Promise.all([capture(page, a, 'story'), capture(other, a, 'story')]);
  await expect.poll(() => queued(other)).toEqual([{ id: expect.any(String), closed: false, error: { ...error, time: a } }]);
  const [{ id }] = await queued(page);
  await capture(other, b, 'story');
  const pair = [{ id, closed: false, error: { ...error, firstAt: a, time: b, count: 2 } }];
  await expect.poll(() => queued(page)).toEqual(pair);
  await capture(page, a, 'story');
  await other.close();
  await context.setOffline(false);
  const reentered = await context.newPage();
  await prepare(reentered);
  await expect.poll(() => queued(reentered)).toEqual(pair);
  expect(reports).toHaveLength(0);

  await capture(reentered, c, 'story');
  const sent = { ...error, firstAt: a, time: c, count: 3 };
  await expect.poll(() => queued(page)).toEqual([{ id, closed: true, error: sent }]);
  expect(reports).toHaveLength(1);
  expect(reports[0].submissionId).toBe(id);
  expect(reports[0].feedback.source).toBe('automatic');
  expect(reports[0].feedback.errors).toEqual([sent]);
  expect(JSON.stringify(reports[0])).not.toContain('timestamps');
  expect(JSON.stringify(reports[0])).not.toContain(b);
});

test('离线队列落盘前脱敏，另一页关闭会清除附件，再开启仅发送新故障，刷新后保持幂等', async ({ context, page }) => {
  const server = await localFeedback(page);
  const other = await context.newPage();
  try {
    await Promise.all([prepare(page), prepare(other)]);
    await toggle(page, true);
    await expect.poll(() => enabled(other)).toBe(true);
    await context.setOffline(true);
    await expect.poll(() => other.evaluate(() => navigator.onLine)).toBe(false);
    await modelFailure(other, '旧故障\nCookie: TEST_COOKIE');
    await expect.poll(() => queued(other)).toHaveLength(1);
    const [{ id }] = await queued(other);
    expect(server.uploads).toHaveLength(0);
    await toggle(page, false);
    await expect.poll(() => queued(other)).toEqual([]);
    await toggle(other, true);
    await modelFailure(other, '新故障\nAuthorization: Bearer TEST_TOKEN');
    await expect.poll(() => queued(page)).toHaveLength(1);
    const stored = await page.evaluate(async () => {
      const { request } = await import('/src/services/storage/idb.ts' as string) as typeof import('../src/services/storage/idb');
      const db = await request(indexedDB.open('heijin.feedback-outbox', 1));
      try { return await request(db.transaction('queue').objectStore('queue').getAll()); }
      finally { db.close(); }
    });
    expect(stored.flat()).toHaveLength(1);
    const { submission } = stored.flat()[0];
    expect(submission.submissionId).not.toBe(id);
    expect(submission.feedback.attachments).toEqual([{ errorRef: 1, content: expect.stringContaining('新故障') }]);
    expect(JSON.stringify(stored)).not.toMatch(/旧故障|TEST_COOKIE|TEST_TOKEN/);
    await other.close();
    await page.goto('about:blank');
    await context.setOffline(false);
    await prepare(page);
    await expect.poll(() => server.rows().length).toBe(1);
    await expect.poll(() => queued(page)).toMatchObject([{ id: submission.submissionId, closed: true }]);
    expect(server.uploads).toEqual([submission]);
    expect(server.rows()[0].payload).toEqual(submission.feedback);
  } finally { server.close(); }
});
