import type { Page } from '@playwright/test';
import { feedbackAdmin } from '../../src/feedback/admin';
import { receiveFeedback } from '../../src/feedback/handler';
import { feedbackPath } from '../../src/services/feedback/contract';
import type { FeedbackPayload } from '../../src/services/feedback/contract';
import { localFeedbackDatabase } from '../../src/tests/fixtures/feedbackDatabase';

export async function localFeedback(page: Page) {
  const { sqlite, db } = localFeedbackDatabase();
  const password = crypto.randomUUID();
  const env = { FEEDBACK: db, FEEDBACK_ADMIN_PASSWORD: password };
  const uploads: { submissionId: string; feedback: FeedbackPayload }[] = [];
  // Intercept before network I/O, including reloads and other tabs in this test.
  await page.context().route(/^https?:\/\/[^/]+\/(?:api|admin)\/feedback(?:[/?#]|$)/, async route => {
    const browser = route.request();
    const url = new URL(browser.url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    const isUpload = url.pathname === feedbackPath;
    const headers = new Headers(browser.headers());
    if (isUpload) uploads.push(browser.postDataJSON());
    else headers.set('Authorization', 'Basic ' + btoa('developer:' + password));
    const request = new Request(url, { method: browser.method(), headers, body: browser.postData() });
    const response = await (isUpload ? receiveFeedback : feedbackAdmin)(request, env);
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
  });
  return {
    uploads,
    rows: () => sqlite.prepare('SELECT id, payload FROM feedback ORDER BY rowid').all().map(row =>
      ({ id: String(row.id), payload: JSON.parse(String(row.payload)) as FeedbackPayload })),
    close: () => sqlite.close(),
  };
}
