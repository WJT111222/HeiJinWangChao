import type { BrowserContext, Route } from '@playwright/test';

export async function installModelProbeMock(context: BrowserContext) {
  await context.addInitScript(() => {
    const originalFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = async (input, init) => {
      // Generation uses manual redirect mode. Model-list refresh uses error mode,
      // even when its URL and authentication headers are identical to the probe's.
      if (init?.method === 'GET' && init.redirect === 'manual' && init.credentials === 'omit'
        && init.cache === 'no-store' && init.referrerPolicy === 'no-referrer') {
        const url = new URL(input instanceof Request ? input.url : String(input), location.href);
        if (url.protocol === 'https:' && /\/models$/i.test(url.pathname)) {
          init.signal?.throwIfAborted();
          return new Response('{"data":[]}', { headers: { 'Content-Type': 'application/json' } });
        }
      }
      return originalFetch(input, init);
    };
  });
}

export async function replyToModelProbe(route: Route): Promise<boolean> {
  const request = route.request();
  if (request.method() !== 'GET' || !new URL(request.url()).pathname.endsWith('/models')) return false;
  await route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, json: { data: [] } });
  return true;
}
