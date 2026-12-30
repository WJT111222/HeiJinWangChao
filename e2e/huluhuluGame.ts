import fixture from './fixtures/peinture-game.json' with { type: 'json' };
import manifest from '../src/presets/huluhulu/manifest.json' with { type: 'json' };
import current from '../src/presets/huluhulu/manifest-125.json' with { type: 'json' };
import type { Page } from '@playwright/test';

/** Both Hulu releases use the same synthetic save, channel and opening. */
export async function seedHuluGame(page: Page, options: {
  preset: 'huluhulu-120' | 'huluhulu-125' | null;
  thinking?: boolean;
  actionOptions?: boolean;
  action?: string;
  secondSave?: boolean;
  autoRetry?: boolean;
  stream?: boolean;
  baseUrl?: string;
}) {
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).first().waitFor();
  await page.evaluate(async ({ sample, version, options }) => {
    const { thinking, actionOptions = false, action } = options;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('heijinwangchao');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const tx = db.transaction(['saves', 'drafts'], 'readwrite');
      for (const { name, records } of sample.rows)
        for (const record of records) {
          const original = action !== undefined && 'userInput' in record ? { ...record, userInput: action } : record;
          tx.objectStore(name).put(original);
          if (options.secondSave) tx.objectStore(name).put({ ...original, saveId: 'peinture-smoke-b',
            ...('title' in original ? { title: '第二存档' } : {}),
            ...('turnId' in original ? { turnId: 'turn-b' } : {}) });
        }
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
    const config = structuredClone(sample.config), settings = structuredClone(sample.settings);
    if (options.baseUrl) config.channels[0].baseUrl = options.baseUrl;
    settings.runtime = { ...settings.runtime, streamStory: options.stream ?? false,
      ...(options.autoRetry ? { failureAutoRetry: true, maxAutoRetries: 1 } : {}) };
    settings.prompts.actionOptions = actionOptions;
    localStorage.setItem('heijin.ai.v1', JSON.stringify(config));
    localStorage.setItem(sample.settingsKey, JSON.stringify(settings));
    if (options.preset) localStorage.setItem('heijin.story-presets.v1', JSON.stringify({ enabled: true, selected: options.preset,
      packages: thinking ? { [options.preset]: { version,
        entries: { 'show-thinking': { enabled: true } }, scripts: {} } } : {} }));
    sessionStorage.setItem('heijin.credential.v1:fixture-channel', 'fixture-only');
  }, { sample: fixture, version: options.preset === current.id ? current.version : manifest.version, options });
}
