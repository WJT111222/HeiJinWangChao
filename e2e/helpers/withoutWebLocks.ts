import type { BrowserContext, Page } from '@playwright/test';
import { musicKey } from '../../src/services/music/preferences';

// These scenarios remove a browser API mid-session. Isolate the feature under test
// from the unrelated music ownership timer, which also uses this API.
export async function prepareLockLoss(context: BrowserContext) {
  await context.addInitScript(key => {
    if (window === window.top && location.origin !== 'null') localStorage.setItem(key, JSON.stringify({ enabled: false }));
  }, musicKey);
}

export async function removeWebLocks(page: Page) {
  await page.evaluate(() => Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined }));
}
