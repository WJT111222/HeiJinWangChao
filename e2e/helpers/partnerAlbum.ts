import type { Page } from '@playwright/test';
import { createTurnDraft } from '../../src/domain/drafts';
import { partnerAlbum, type AlbumOptions } from '../../src/tests/fixtures/partnerAlbum';
import { waitForCommittedTurn } from './gameLayout';
import { configure } from './systemFlow';

export async function seedPartnerAlbum(page: Page, { theme = 'night', ...options }: AlbumOptions & { theme?: 'day' | 'night' } = {}) {
  await configure(page, theme);
  const state = partnerAlbum(options);
  const draft = createTurnDraft(state.saveId, state.revision, 'walk', 'regular', '');
  await page.evaluate(async entry => {
    const path = '/src/services/storage/saveRepository.ts', ai = '/src/services/ai/configuration.ts';
    const [{ SaveRepository }, { readAiConfig, saveAiConfig }] = await Promise.all([import(path), import(ai)]);
    const config = readAiConfig(localStorage);
    config.routes.diary = { mode: 'independent', channelId: config.routes.story.channelId, modelId: 'diary' };
    saveAiConfig(localStorage, config);
    const repo = await SaveRepository.open();
    try { await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation); }
    finally { repo.close(); }
  }, { state, draft });
  await page.goto('/#game/' + state.saveId);
  await waitForCommittedTurn(page, state.turnNumber);
  await page.evaluate(() => document.fonts.ready);
  return state;
}
