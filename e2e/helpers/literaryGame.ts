import type { Page } from '@playwright/test';
import { loadGameReader } from './gameReader';
import { openGameTools, closeWorkflowSheet } from './gameLayout';
import fixture from '../fixtures/peinture-game.json' with { type: 'json' };

export async function seedLiteraryGame(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).first().waitFor();
  await page.evaluate(async sample => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('heijinwangchao');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const tx = db.transaction(['saves', 'drafts'], 'readwrite');
      for (const { name, records } of sample.rows) for (const record of records) tx.objectStore(name).put(record);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
    localStorage.setItem('heijin.ai.v1', JSON.stringify(sample.config));
    localStorage.setItem(sample.settingsKey, JSON.stringify({ ...sample.settings,
      runtime: { ...sample.settings.runtime, streamStory: false },
      prompts: { ...sample.settings.prompts, actionOptions: false } }));
    sessionStorage.setItem('heijin.credential.v1:fixture-channel', 'fixture-only');
  }, fixture);
}

export async function generateLiteraryOpening(page: Page) {
  await loadGameReader(page, () => page.goto('/?saved#game/peinture-smoke'));
  await openGameTools(page);
  await closeWorkflowSheet(page);
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
}
