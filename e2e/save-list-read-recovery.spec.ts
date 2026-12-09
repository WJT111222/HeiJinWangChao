import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { openLibrary, openStoredSave, waitForTicket } from './helpers/home';
import { expect, test } from './helpers/test';

const unreadable = { saveId: 'unreadable', title: '旧存档原始记录', schemaVersion: 99, marker: '保留原文' };
const unreadableDraft = { saveId: 'save-b', marker: '保留草稿原文' };

async function seed(page: Page) {
  await page.route('**/*', route => route.request().method() === 'POST' ? route.abort() : route.continue());
  await page.goto('/');
  const original = await page.evaluate(async ({ unreadable, unreadableDraft }) => {
    const gamePath = '/src/tests/fixtures/game.ts', repoPath = '/src/services/storage/saveRepository.ts';
    const draftPath = '/src/domain/drafts.ts';
    const { game } = await import(gamePath), { SaveRepository } = await import(repoPath);
    const { createTurnDraft } = await import(draftPath);
    const repo = await SaveRepository.open(); repo.close();
    const { openingCityId, ...state } = game(); void openingCityId;
    const legacy = { ...state, title: '可恢复的旧档 · 重庆', schemaVersion: 13 };
    const legacyDraft = createTurnDraft(legacy.saveId, legacy.revision, 'legacy-opening', 'opening', '');
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('heijinwangchao'); open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result, tx = db.transaction(['saves', 'drafts'], 'readwrite');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
        tx.objectStore('saves').put(legacy);
        tx.objectStore('saves').put(unreadable);
        tx.objectStore('saves').put({ ...game('save-b'), title: '存有损坏草稿' });
        tx.objectStore('drafts').put(legacyDraft);
        tx.objectStore('drafts').put(unreadableDraft);
      };
    });
    return { legacy, legacyDraft };
  }, { unreadable, unreadableDraft });
  await page.reload();
  await openLibrary(page);
  return original;
}

async function readRaw(page: Page, saveId: string) {
  return page.evaluate(async id => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try { return (await repo.exportRaw(id)).records; } finally { repo.close(); }
  }, saveId);
}

test('列表刷新失败仍显示已读存档，无法读取的条目可下载和上报', async ({ page, isMobile }) => {
  await seed(page);
  const cards = page.locator(isMobile ? '.mh-ticket.bad' : '.save-card.bad');
  await expect(cards).toContainText(unreadable.title);
  await page.evaluate(() => {
    const getAll = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (...args) {
      if (this.name === 'saves' && args[0] === undefined) throw new DOMException('mock listing failure', 'UnknownError');
      return getAll.apply(this, args);
    };
    Reflect.set(window, 'restoreSaveList', () => { IDBObjectStore.prototype.getAll = getAll; });
  });
  const refresh = page.getByRole('button', { name: '刷新列表' });
  await refresh.click();
  await expect(page.getByText('以下是上次读取到的存档。', { exact: false })).toBeVisible();
  await expect(cards).toContainText(unreadable.title);
  await expect(page.getByText('还没有开始的人生。')).toHaveCount(0);
  await page.evaluate(() => Reflect.get(window, 'restoreSaveList')());
  await refresh.click();
  await expect(page.getByText('以下是上次读取到的存档。', { exact: false })).toHaveCount(0);
  if (isMobile) {
    const index = await page.locator('.mh-ticket-wrap').evaluateAll(items => items.findIndex(item => item.querySelector('.mh-ticket.bad')));
    await page.getByRole('button', { name: new RegExp(`^第 ${index + 1} 张`) }).click();
    await waitForTicket(page, index);
  }
  const actions = isMobile ? page.locator('.mh-acts') : cards;
  const pendingDownload = page.waitForEvent('download');
  await actions.getByRole('button', { name: '导出原始数据' }).click();
  const file = await pendingDownload;
  const download = JSON.parse(await readFile((await file.path())!, 'utf8'));
  expect(download.records.saves).toEqual([{ key: unreadable.saveId, value: unreadable }]);
  await actions.getByRole('button', { name: '上报读档问题' }).click();
  const dialog = page.getByRole('dialog', { name: '上报读档问题' });
  await expect(dialog.getByLabel('反馈类型')).toHaveValue('problem');
  await expect(dialog.getByLabel('反馈内容')).toHaveValue('');
  expect((await readRaw(page, unreadable.saveId)).saves).toEqual(download.records.saves);
});

test('写入失败时旧档仍可打开，草稿损坏时仍可导出原记录', async ({ page }) => {
  const original = await seed(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'saves') throw new DOMException('mock quota', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await openStoredSave(page, '可恢复的旧档');
  await expect(page).toHaveURL(/#game\/save-a$/);
  await expect(page.locator('.game-layout')).toBeVisible();
  await expect(page.getByText('未能打开存档，请返回首页重新选择。')).toHaveCount(0);
  const raw = await readRaw(page, 'save-a');
  expect(raw.saves).toEqual([{ key: 'save-a', value: original.legacy }]);
  expect(raw.drafts).toEqual([{ key: 'save-a', value: original.legacyDraft }]);
  expect(raw.saveControls).toEqual([]);
  await expect(page.getByText('无法核对本地总结记录。', { exact: false })).toHaveCount(0);

  await page.goto('/#game/save-b');
  await expect(page.getByText('未能打开存档，请返回首页重新选择。')).toBeVisible();
  const pendingDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出原始数据' }).click();
  const file = await pendingDownload;
  const download = JSON.parse(await readFile((await file.path())!, 'utf8'));
  expect(download.records.drafts).toEqual([{ key: 'save-b', value: unreadableDraft }]);
  expect((await readRaw(page, 'save-b')).drafts).toEqual(download.records.drafts);
});
