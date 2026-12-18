import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { openLibrary, openStoredSave, waitForTicket } from './helpers/home';
import { expect, test } from './helpers/test';

const unreadable = { saveId: 'unreadable', title: '旧存档原始记录', schemaVersion: 99, marker: '保留原文' };
const unreadableDraft = { saveId: 'save-b', marker: '保留草稿原文' };

async function seed(page: Page, schemaVersion = 13) {
  await page.goto('/');
  const original = await page.evaluate(async ({ unreadable, unreadableDraft, schemaVersion }) => {
    const gamePath = '/src/tests/fixtures/game.ts', repoPath = '/src/services/storage/saveRepository.ts';
    const draftPath = '/src/domain/drafts.ts';
    const { game } = await import(gamePath), { SaveRepository } = await import(repoPath);
    const { createTurnDraft } = await import(draftPath);
    const repo = await SaveRepository.open(); repo.close();
    const { openingCityId, ...state } = game(); void openingCityId;
    const legacyMoneyPath = '/src/tests/fixtures/legacyMoney.ts';
    const { legacyMoneyFixture } = await import(legacyMoneyPath);
    const legacy = legacyMoneyFixture({ ...state, title: '可恢复的旧档 · 重庆', schemaVersion });
    if (schemaVersion === 14) legacy.protagonist.birthDate = { year: 1996, month: 10, day: 18 };
    const legacyDraft = createTurnDraft(legacy.saveId, legacy.revision, 'legacy-opening', 'opening', '');
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('heijinwangchao'); open.onerror = () => reject(open.error);
      open.onsuccess = () => {
      const db = open.result, tx = db.transaction(['saves', 'drafts', 'turnReceipts'], 'readwrite');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
        tx.objectStore('saves').put(legacy);
        tx.objectStore('saves').put(unreadable);
        tx.objectStore('saves').put({ ...game('save-b'), title: '存有损坏草稿' });
        tx.objectStore('drafts').put(legacyDraft);
        tx.objectStore('drafts').put(unreadableDraft);
        tx.objectStore('turnReceipts').put({ saveId: legacy.saveId, turnId: 'old-receipt',
          requestHash: 'a'.repeat(64), revision: 0, nextTurnId: legacyDraft.turnId });
      };
    });
    return { legacy, legacyDraft };
  }, { unreadable, unreadableDraft, schemaVersion });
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

test('旧确认不能删除同键替换后的不可读存档，重新选择才能删除', async ({ page, context, isMobile }) => {
  const posts: string[] = [];
  context.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await failListReads(page);
  await seed(page);
  const other = await context.newPage();
  await other.goto('/');
  const replacement = { ...unreadable, title: '另一份不可读存档', marker: '替换后的原文', schemaVersion: 100 };

  const remove = (title: string) => (isMobile ? page.locator('.mh-acts') : page.locator('.save-card').filter({ hasText: title }))
    .getByRole('button', { name: '删除存档', exact: true });
  if (isMobile) await selectTicket(page, unreadable.title);
  await remove(unreadable.title).click();
  const dialog = page.getByRole('dialog', { name: '删除这份存档？' });
  const confirm = dialog.getByRole('button', { name: '确认删除' });
  await expect(dialog).toContainText(unreadable.title);
  await expect(confirm).toBeEnabled();
  await page.evaluate(() => {
    sessionStorage.setItem('test.fail-list', '1');
    window.dispatchEvent(new Event('focus'));
  });
  await expect(dialog).toContainText('请先刷新存档列表');
  await expect(confirm).toBeDisabled();
  await other.evaluate(async value => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('heijinwangchao');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['saves', 'drafts', 'turnReceipts', 'turnUndo', 'saveControls'], 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        const saveId = value.saveId, turnId = 'replacement-turn';
        tx.objectStore('saves').put(value);
        tx.objectStore('drafts').put({ saveId, turnId, marker: '替换草稿' });
        tx.objectStore('turnReceipts').put({ saveId, turnId, marker: '替换回执' });
        tx.objectStore('turnUndo').put({ saveId, turnId, stateJSON: JSON.stringify(value) });
        tx.objectStore('saveControls').put({ saveId, marker: '替换控制记录' });
      });
    } finally { db.close(); }
  }, replacement);
  const raw = await readRaw(other, unreadable.saveId);
  expect(raw.saves).toEqual([{ key: unreadable.saveId, value: replacement }]);
  for (const store of ['drafts', 'turnReceipts', 'turnUndo', 'saveControls'] as const) expect(raw[store]).toHaveLength(1);

  await page.evaluate(() => {
    sessionStorage.removeItem('test.fail-list');
    window.dispatchEvent(new Event('focus'));
  });
  await expect(page.locator(isMobile ? '.mh-ticket.bad' : '.save-card.bad')).toContainText(replacement.title);
  await expect(dialog).toContainText(unreadable.title);
  await confirm.evaluate((button: HTMLButtonElement) => button.click());
  expect(await readRaw(other, unreadable.saveId)).toEqual(raw);
  await expect(confirm).toBeDisabled();
  await expect(dialog).toContainText('再从最新列表选择');

  // Only dismiss the old dialog after the attempted deletion has been rejected.
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  if (isMobile) await selectTicket(page, replacement.title);
  await remove(replacement.title).click();
  await expect(dialog).toContainText(replacement.title);
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('存档及关联草稿、提交回执已删除。')).toBeVisible();
  await expect(readRaw(other, unreadable.saveId)).rejects.toThrow('此存档已不存在');
  expect(posts).toEqual([]);
  await other.close();
});

test('已打开的删除确认在列表变旧后停用，迟到的成功不能重新授权', async ({ page, isMobile }) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await seed(page);
  const before = await readRaw(page, 'save-a');
  const open = isMobile ? page.locator('.mh-acts') : page.locator('.save-card').filter({ hasText: '可恢复的旧档' });
  if (isMobile) await selectTicket(page, '可恢复的旧档');
  await open.getByRole('button', { name: '删除', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: '删除这份存档？' });
  await expect(dialog).toContainText('可恢复的旧档');
  const confirm = dialog.getByRole('button', { name: '确认删除' });
  await expect(confirm).toBeEnabled();
  await page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const list = SaveRepository.prototype.list;
    let hold = true;
    SaveRepository.prototype.list = async function () {
      if (!hold) throw new DOMException('mock listing failure', 'UnknownError');
      hold = false;
      const original = await list.call(this);
      await new Promise<void>(resolve => Reflect.set(window, 'releaseSaveList', resolve));
      return original;
    };
    Reflect.set(window, 'restoreSaveList', () => { SaveRepository.prototype.list = list; });
  });
  // A synchronous attempt at confirmation can run before React paints the disabled button.
  await confirm.evaluate((button: HTMLButtonElement) => { window.dispatchEvent(new Event('focus')); button.click(); });
  await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, 'releaseSaveList'))).toBe('function');
  await page.evaluate(async () => {
    const path = '/src/services/storage/theaters.ts';
    const { theaterChangeKey } = await import(path);
    window.dispatchEvent(new StorageEvent('storage', { key: theaterChangeKey }));
  });
  await expect(dialog).toContainText('请先刷新存档列表');
  await expect(confirm).toBeDisabled();
  await confirm.evaluate((button: HTMLButtonElement) => button.click());
  await page.evaluate(() => Reflect.get(window, 'releaseSaveList')());
  expect(await readRaw(page, 'save-a')).toEqual(before);
  await expect(confirm).toBeDisabled();
  await page.evaluate(() => {
    Reflect.get(window, 'restoreSaveList')();
    window.dispatchEvent(new Event('focus'));
  });
  await expect(dialog).toContainText('再从最新列表选择');
  await confirm.evaluate((button: HTMLButtonElement) => button.click());
  expect(await readRaw(page, 'save-a')).toEqual(before);
  await expect(confirm).toBeDisabled();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  const remove = open.getByRole('button', { name: '删除', exact: true });
  await expect(remove).toBeEnabled();
  await remove.click();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('存档及关联草稿、提交回执已删除。')).toBeVisible();
  expect(posts).toEqual([]);
});

for (const phase of ['写入成功但尚未提交', '事务已经提交'] as const) test(`${phase}时列表失效，按实际删除结果提示`, async ({ page, isMobile }) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await failListReads(page);
  await seed(page);
  const before = await readRaw(page, 'save-a');
  if (isMobile) await selectTicket(page, '可恢复的旧档');
  const actions = isMobile ? page.locator('.mh-acts') : page.locator('.save-card').filter({ hasText: '可恢复的旧档' });
  await actions.getByRole('button', { name: '删除', exact: true }).click();
  await page.evaluate(committed => {
    const remove = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function (...args) {
      const result = remove.apply(this, args);
      if (this.name !== 'saves' || args[0] !== 'save-a') return result;
      const invalidate = () => {
        sessionStorage.setItem('test.fail-list', '1');
        window.dispatchEvent(new Event('focus'));
      };
      // The delete request can succeed before the transaction commits.
      if (committed) this.transaction.addEventListener('complete', invalidate, { once: true });
      else result.addEventListener('success', invalidate, { once: true });
      return result;
    };
  }, phase === '事务已经提交');
  const dialog = page.getByRole('dialog', { name: '删除这份存档？' });
  await dialog.getByRole('button', { name: '确认删除' }).click();
  const deletedNotice = page.getByText('存档及关联草稿、提交回执已删除。');
  if (phase === '写入成功但尚未提交') {
    await expect(dialog).toContainText('本次未删除数据');
    await expect(dialog.getByRole('button', { name: '确认删除' })).toBeDisabled();
    expect(await readRaw(page, 'save-a')).toEqual(before);
    await expect(deletedNotice).toHaveCount(0);
  } else {
    await expect(dialog).toHaveCount(0);
    await expect(deletedNotice).toBeVisible();
    await expect(page.getByText('存档已删除，存档列表暂时无法刷新', { exact: false }).last()).toBeVisible();
    await expect(page.getByText('以下是上次读取到的存档。', { exact: false })).toBeVisible();
    await expect(page.getByText('本次未删除数据', { exact: false })).toHaveCount(0);
    await expect(readRaw(page, 'save-a')).rejects.toThrow('此存档已不存在');
  }
  expect(posts).toEqual([]);
});

test('较早的手动刷新成功不能覆盖更新的跨标签查询失败', async ({ page }) => {
  await seed(page);
  await page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const list = SaveRepository.prototype.list;
    let hold = true;
    SaveRepository.prototype.list = async function () {
      if (!hold) throw new DOMException('mock listing failure', 'UnknownError');
      hold = false;
      const result = await list.call(this);
      await new Promise<void>(resolve => Reflect.set(window, 'releaseSaveList', resolve));
      return result;
    };
  });
  await page.getByRole('button', { name: '刷新列表' }).click();
  await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, 'releaseSaveList'))).toBe('function');
  await page.evaluate(async () => {
    const path = '/src/services/storage/theaters.ts';
    const { theaterChangeKey } = await import(path);
    window.dispatchEvent(new StorageEvent('storage', { key: theaterChangeKey }));
  });
  const warning = page.getByText('以下是上次读取到的存档。', { exact: false });
  await expect(warning).toBeVisible();
  await page.evaluate(async () => {
    Reflect.get(window, 'releaseSaveList')();
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await expect(warning).toBeVisible();
  await expect(page.getByRole('button', { name: '删除', exact: true }).first()).toBeDisabled();
});

async function selectTicket(page: Page, title: string) {
  const index = await page.locator('.mh-ticket-wrap').evaluateAll((items, text) =>
    items.findIndex(item => item.querySelector('article')?.getAttribute('aria-label')?.includes(text)), title);
  expect(index).toBeGreaterThanOrEqual(0);
  await page.getByRole('button', { name: new RegExp(`^第 ${index + 1} 张`) }).click();
  await waitForTicket(page, index);
}

async function failListReads(page: Page) {
  await page.addInitScript(() => {
    const getAll = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (...args) {
      if (this.name === 'saves' && args[0] === undefined && sessionStorage.getItem('test.fail-list'))
        throw new DOMException('mock listing failure', 'UnknownError');
      return getAll.apply(this, args);
    };
  });
}

test('首次存档列表查询失败可以刷新，未误报没有存档', async ({ page, isMobile }) => {
  await failListReads(page);
  await seed(page);
  await page.evaluate(() => sessionStorage.setItem('test.fail-list', '1'));
  await page.reload();
  if (!isMobile) await openLibrary(page);
  await expect(page.getByText('存档列表暂时无法访问', { exact: false }).last()).toBeVisible();
  await expect(page.getByText('还没有开始的人生。')).toHaveCount(0);
  const refresh = page.getByRole('button', { name: '刷新列表' });
  await expect(refresh).toBeEnabled();
  await page.evaluate(() => sessionStorage.removeItem('test.fail-list'));
  await refresh.click();
  await expect(page.locator(isMobile ? '.mh-ticket.bad' : '.save-card.bad')).toContainText(unreadable.title);
});

test('列表持续失败时仍能读档、导出、上报，双端暂停删除', async ({ page, isMobile }) => {
  await failListReads(page);
  await page.addInitScript(() => {
    const calls: string[] = [];
    Reflect.set(window, 'storagePersistenceCalls', calls);
    const grant = new Promise<boolean>(resolve => {
      Reflect.set(window, 'grantStoragePersistence', () => resolve(true));
    });
    navigator.storage.persisted = async () => { calls.push('persisted'); return false; };
    navigator.storage.persist = () => { calls.push('persist'); return grant; };
  });
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(new URL(request.url()).pathname); });
  const uploads: unknown[] = [];
  const receipt = '5b6f41eb-810e-42b7-9bb4-36dd82afba83';
  await page.route('**/api/feedback', route => {
    uploads.push(route.request().postDataJSON().feedback);
    return route.fulfill({ status: 201, json: { id: receipt } });
  });
  await seed(page);
  const cards = page.locator(isMobile ? '.mh-ticket.bad' : '.save-card.bad');
  await expect(cards).toContainText(unreadable.title);
  await page.evaluate(() => sessionStorage.setItem('test.fail-list', '1'));
  const refresh = page.getByRole('button', { name: '刷新列表' });
  await refresh.click();
  await expect(page.getByText('以下是上次读取到的存档。', { exact: false })).toBeVisible();
  await expect(cards).toContainText(unreadable.title);
  await expect(page.getByText('还没有开始的人生。')).toHaveCount(0);
  if (isMobile) await selectTicket(page, unreadable.title);
  const actions = isMobile ? page.locator('.mh-acts') : cards;
  await expect(actions.getByRole('button', { name: '删除存档', exact: true })).toBeDisabled();
  const pendingDownload = page.waitForEvent('download');
  await actions.getByRole('button', { name: '导出原始数据' }).click();
  const file = await pendingDownload;
  const download = JSON.parse(await readFile((await file.path())!, 'utf8'));
  expect(download.records.saves).toEqual([{ key: unreadable.saveId, value: unreadable }]);
  await actions.getByRole('button', { name: '上报读档问题' }).click();
  const dialog = page.getByRole('dialog', { name: '上报读档问题' });
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'storagePersistenceCalls'))).toEqual(['persisted', 'persist']);
  await page.evaluate(() => Reflect.get(window, 'grantStoragePersistence')());
  await dialog.getByText('存档库诊断', { exact: true }).click();
  await expect(dialog.getByText('granted', { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('反馈类型')).toHaveValue('problem');
  await expect(dialog.getByLabel('反馈内容')).toHaveValue('');
  await dialog.getByLabel('反馈内容').fill('列表查询失败但仍可导出主档');
  await dialog.getByRole('button', { name: '提交反馈' }).click();
  await expect(dialog.getByRole('status')).toContainText(receipt);
  expect(uploads).toEqual([expect.objectContaining({ kind: 'suggestion', category: 'problem', text: '列表查询失败但仍可导出主档' })]);
  expect(uploads[0]).not.toHaveProperty('attachments');
  expect(JSON.stringify(uploads[0])).not.toContain('granted');
  expect(await page.evaluate(() => Reflect.get(window, 'storagePersistenceCalls'))).toEqual(['persisted', 'persist']);
  await dialog.getByRole('button', { name: '关闭资料界面' }).click();
  expect((await readRaw(page, unreadable.saveId)).saves).toEqual(download.records.saves);
  if (isMobile) await selectTicket(page, '可恢复的旧档');
  const readableActions = isMobile ? page.locator('.mh-acts') : page.locator('.save-card').filter({ hasText: '可恢复的旧档' });
  await expect(readableActions.getByRole('button', { name: '删除', exact: true })).toBeDisabled();
  await openStoredSave(page, '可恢复的旧档');
  await expect(page.locator('.game-layout')).toBeVisible();
  expect(posts).toEqual(['/api/feedback']);
});

for (const schemaVersion of [13, 14]) test(`写入失败时 V${schemaVersion} 仍可打开和刷新，损坏草稿可导出`, async ({ page }) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if ((this.name === 'saves' || this.name === 'saveControls') && sessionStorage.getItem('test.reject-put')) {
        sessionStorage.setItem('test.write-attempted', '1');
        throw new DOMException('mock quota', 'QuotaExceededError');
      }
      return put.apply(this, args);
    };
  });
  const original = await seed(page, schemaVersion);
  const before = await readRaw(page, 'save-a');
  await page.evaluate(() => sessionStorage.setItem('test.reject-put', '1'));
  await openStoredSave(page, '可恢复的旧档');
  await expect(page).toHaveURL(/#game\/save-a$/);
  await expect(page.locator('.game-layout')).toBeVisible();
  await page.reload();
  await expect(page.locator('.game-layout')).toBeVisible();
  await expect(page.getByText('未能打开存档，请返回首页重新选择。')).toHaveCount(0);
  const raw = await readRaw(page, 'save-a');
  expect(raw.saves).toEqual([{ key: 'save-a', value: original.legacy }]);
  expect(raw.drafts).toEqual([{ key: 'save-a', value: original.legacyDraft }]);
  expect(raw).toEqual(before);
  await expect(page.getByText('无法核对本地总结记录。', { exact: false })).toHaveCount(0);

  await page.goto('/#game/save-b');
  await expect(page.getByText('未能打开存档，请返回首页重新选择。')).toBeVisible();
  const pendingDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出原始数据' }).click();
  const file = await pendingDownload;
  const download = JSON.parse(await readFile((await file.path())!, 'utf8'));
  expect(download.records.drafts).toEqual([{ key: 'save-b', value: unreadableDraft }]);
  expect((await readRaw(page, 'save-b')).drafts).toEqual(download.records.drafts);
  expect(await page.evaluate(() => sessionStorage.getItem('test.write-attempted'))).toBeNull();
  expect(posts).toEqual([]);
});
