import type { StoryWriting } from '../../src/domain/storyWriting';
import type { Page } from '@playwright/test';
import { expect } from './test';

export async function seed(page: Page, options: { history?: string; draft?: string; writing?: StoryWriting; baseUrl?: string; preset?: string }) {
  await page.goto('/');
  await page.evaluate(async options => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts', '/src/domain/drafts.ts', '/src/tests/fixtures/turn.ts', '/src/ui/settings/model.ts', '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts'];
    const [{ SaveRepository }, { worldState }, { createTurnDraft, rerollStory }, { completeDraft, submission }, { defaultSettings, settingsKey }, { defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }] = await Promise.all(paths.map(path => import(path)));
    const settings = defaultSettings(); settings.runtime.useEntityStage = false; settings.prompts.minNarrativeChars = 1; settings.prompts.actionOptions = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    if (options.baseUrl) {
      const channel = newChannel(), config = defaultAiConfig(); channel.baseUrl = options.baseUrl;
      config.channels = [channel]; config.routes.story = { channelId: channel.id, modelId: 'story' };
      config.routes.variables = { mode: 'independent', channelId: channel.id, modelId: 'variables' };
      config.routes.world = { mode: 'independent', channelId: channel.id, modelId: 'world' };
      saveAiConfig(localStorage, config); new CredentialVault(sessionStorage, localStorage).set(channel.id, 'mock-reading-key');
    }
    if (options.preset) {
      const { savePresetSettings } = await import('/src/presets/settings.ts' as string);
      savePresetSettings({ enabled: true, selected: options.preset, packages: {} });
    }
    const state = worldState(); state.protagonist.name = '吴杰';
    const repo = await SaveRepository.open();
    try {
      await repo.create(state);
      let draft;
      if (options.history) {
        const complete = await completeDraft(repo, { narrative: options.history, variables: { commands: [], rejectedSuggestions: [], unresolved: [] } });
        draft = (await repo.commitTurn(submission(complete, '看窗外'))).draft;
      } else { draft = createTurnDraft('save-a', 0, 'reading-opening', 'opening', '', true, true, false); await repo.saveDraft(draft, null); }
      if (options.draft) await repo.saveDraft(rerollStory(draft, { turnKind: draft.turnKind, narrative: options.draft, summary: '等雨停。', variableGuide: [] }, options.writing), draft.draftRevision);
    } finally { repo.close(); }
  }, options);
  await page.goto('/#game/save-a'); await page.reload();
  await expect(page.getByTestId('story-reader')).toBeVisible();
}
export async function stored(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try { return await repo.loadGame('save-a'); } finally { repo.close(); }
  });
}
