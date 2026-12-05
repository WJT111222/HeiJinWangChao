import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

/** A fresh document loads the game lazily, after opening the save database. */
export async function loadGameReader(page: Page, navigate: () => Promise<unknown>) {
  const [module] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/src/ui/game/GameScreen.tsx'),
    navigate(),
  ]);
  await module.finished();
  await expect(page.getByTestId('story-reader')).toBeVisible();
}
