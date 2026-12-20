import { type Page, test as firstVisit } from '@playwright/test';
import { expect, test } from './helpers/test';
import { saveDatabaseVersion } from '../src/services/storage/saveRepository';
import { installHistoricalDatabase, storageHistory, worldbookBaseline, type HistoricalDatabase, type HistoricalKey } from '../src/tests/fixtures/storageHistory';

const saveName = 'heijinwangchao';
const worldbookName = 'heijinwangchao-worldbooks';

function recordUpgradeReads(page: Page, database: string) {
  return page.addInitScript(database => {
    const reads: string[] = [];
    Reflect.set(window, 'upgradeReads', reads);
    for (const prototype of [IDBObjectStore.prototype, IDBIndex.prototype]) {
      for (const method of ['openCursor', 'openKeyCursor', 'get', 'getKey', 'getAll', 'getAllKeys', 'getAllRecords', 'count']) {
        const descriptor = Object.getOwnPropertyDescriptor(prototype, method);
        if (!descriptor || typeof descriptor.value !== 'function') continue;
        const original = descriptor.value;
        Object.defineProperty(prototype, method, { ...descriptor, value(this: IDBObjectStore | IDBIndex, ...args: unknown[]) {
          const source = this instanceof IDBIndex ? this.objectStore : this;
          if (source.transaction.mode === 'versionchange' && source.transaction.db.name === database) {
            const name = this instanceof IDBIndex ? `${source.name}.${this.name}` : source.name;
            reads.push(`${name}.${method}`);
          }
          return Reflect.apply(original, this, args);
        } });
      }
    }
  }, database);
}

function upgradeReads(page: Page): Promise<string[]> {
  return page.evaluate(() => Reflect.get(window, 'upgradeReads'));
}

async function seedDatabase(page: Page, fixture: HistoricalDatabase) {
  await page.route('**/storage-fixture-origin', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>种档页面</title>',
  }));
  await page.goto('/storage-fixture-origin');
  await page.evaluate(installHistoricalDatabase, fixture);
}

function readDatabase(page: Page, { name, store, key }: { name: string; store: string; key: HistoricalKey }) {
  return page.evaluate(({ name, store, key }) => new Promise<{ version: number; value: unknown }>((resolve, reject) => {
    const open = indexedDB.open(name);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(store);
      const row = tx.objectStore(store).get(key);
      tx.onabort = () => { db.close(); reject(tx.error); };
      tx.oncomplete = () => { db.close(); resolve({ version: db.version, value: row.result }); };
    };
  }), { name, store, key });
}

function expectOpenHome(page: Page) {
  return expect(page.getByRole('button', { name: /刷新列表/ })).toBeEnabled();
}

firstVisit('首次打开生产首页时创建空存档库', async ({ page }) => {
  await recordUpgradeReads(page, saveName);
  await page.route('**/api/announcement', route => route.fulfill({ status: 503 }));
  await page.goto('/');
  await page.getByRole('button', { name: '关闭免责声明' }).click();
  await page.getByRole('button', { name: '关闭王朝公告' }).click();
  await expect(page.getByRole('button', { name: /开始新游戏/ })).toBeEnabled();
  expect(await readDatabase(page, { name: saveName, store: 'saves', key: 'save-a' }))
    .toEqual({ version: saveDatabaseVersion, value: undefined });
  expect(await upgradeReads(page)).toEqual([]);
});

test('首次打开世界书时建库不读取刚创建的版本仓库', async ({ page }) => {
  await recordUpgradeReads(page, worldbookName);
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: /^世界书/ }).click();
  await expect(page.getByText('还没有导入任何世界书。')).toBeVisible();
  const setting = await readDatabase(page, { name: worldbookName, store: 'mainSettings', key: 'worldbooks.heijin.worldview' });
  expect(setting).toEqual({version: 5, value: true});
  expect(await upgradeReads(page)).toEqual([]);
});

for (const fixture of [...storageHistory, worldbookBaseline]) {
  test(`启动历史数据库 ${fixture.label} (V${fixture.version})`, async ({ page }) => {
    if (fixture.kind === 'saves') await recordUpgradeReads(page, fixture.name);
    await seedDatabase(page, fixture);
    await page.goto('/');
    if (fixture.kind === 'saves') {
      await expectOpenHome(page);
      const save = fixture.stores.find(store => store.name === 'saves')!.rows[0];
      expect(await readDatabase(page, { name: fixture.name, store: 'saves', key: save.key }))
        .toEqual({ version: saveDatabaseVersion, value: save.value });
      const draft = fixture.stores.find(store => store.name === 'drafts')!.rows[0];
      expect(await readDatabase(page, { name: fixture.name, store: 'drafts', key: draft.key }))
        .toEqual({ version: saveDatabaseVersion, value: draft.value });
      if (fixture.version === 6) {
        expect(await readDatabase(page, { name: fixture.name, store: 'theaterVersions', key: save.key }))
          .toEqual({ version: saveDatabaseVersion, value: expect.any(String) });
      }
      const legacyControl = fixture.stores.find(store => store.name === 'saveControls')?.rows[0]?.value;
      if (legacyControl && typeof legacyControl === 'object' && 'oracleNote' in legacyControl) {
        expect(await readDatabase(page, { name: fixture.name, store: 'oracleNotes', key: save.key }))
          .toMatchObject({ version: saveDatabaseVersion, value: { note: legacyControl.oracleNote } });
      }
      const names = fixture.stores.map(store => store.name);
      expect((await upgradeReads(page)).sort()).toEqual([
        ...(names.includes('saveControls') && !names.includes('oracleNotes') ? ['saveControls.openCursor'] : []),
        ...(names.includes('theaterIndex') && !names.includes('theaterVersions') ? ['theaterIndex.saveId.openKeyCursor'] : []),
      ]);
      return;
    }

    await page.getByRole('button', { name: '设置', exact: true }).click();
    if (fixture.kind === 'worldbook') {
      await page.getByRole('button', { name: /^世界书/ }).click();
      await expect(page.getByText('历史书库', { exact: true }).first()).toBeVisible();
      const books = fixture.stores.find(store => store.name === 'books')!;
      expect(await readDatabase(page, { name: fixture.name, store: books.name, key: books.rows[0].key }))
        .toMatchObject({ version: 5, value: { title: '历史书库' } });
      if (fixture === worldbookBaseline) {
        await expect(page.getByLabel('主世界书槽位 1')).toHaveValue('book:' + books.rows[0].key);
        await expect(page.getByLabel('主世界书槽位 2')).toHaveValue('off');
        for (const store of fixture.stores) for (const row of store.rows) {
          expect(await readDatabase(page, { name: fixture.name, store: store.name, key: row.key }))
            .toEqual({ version: fixture.version, value: row.value });
        }
      }
    } else {
      await page.getByRole('button', { name: '文生图', exact: true }).click();
      await expect(page.getByLabel('启用文生图')).toBeChecked();
      const [store] = fixture.stores;
      expect(await readDatabase(page, { name: fixture.name, store: store.name, key: store.rows[0].key }))
        .toEqual({ version: 1, value: store.rows[0].value });
    }
  });
}

for (const version of [19, 20, 21]) test(`V${version} 跨标签升级后旧连接不能再写或重连，原有回执和撤回链保留`, async ({ page, context }) => {
  const fixture = storageHistory.find(item => item.kind === 'saves' && item.version === version)!;
  const old = await context.newPage();
  await seedDatabase(old, fixture);
  const client = await old.evaluateHandle(({ name, version }) => new Promise<{ db: IDBDatabase; upgrades: (number | null)[] }>((resolve, reject) => {
    const open = indexedDB.open(name, version);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, upgrades: (number | null)[] = [];
      db.onversionchange = event => { upgrades.push(event.newVersion); db.close(); };
      resolve({ db, upgrades });
    };
  }), { name: fixture.name, version: fixture.version });
  await page.goto('/');
  await expectOpenHome(page);
  const attempts = await client.evaluate(async ({ db, upgrades }) => {
    let writeError;
    try { db.transaction('saves', 'readwrite'); }
    catch (error) { if (error instanceof DOMException) writeError = error.name; else throw error; }
    const reopenError = await new Promise(resolve => {
      const open = indexedDB.open(db.name, db.version);
      open.onerror = () => resolve(open.error?.name);
      open.onsuccess = () => { open.result.close(); resolve('opened'); };
    });
    return { upgrades, writeError, reopenError };
  });
  expect(attempts).toEqual({ upgrades: [saveDatabaseVersion], writeError: 'InvalidStateError', reopenError: 'VersionError' });
  await old.close();
  for (const store of fixture.stores) for (const row of store.rows) {
    expect(await readDatabase(page, { name: fixture.name, store: store.name, key: row.key }))
      .toEqual({ version: saveDatabaseVersion, value: row.value });
  }
});

test('旧纸条的未知格式不会中止整库升级', async ({ page }) => {
  const fixture = structuredClone(storageHistory.find(item => item.label === 'saves-234641d2')!);
  const row = fixture.stores.find(store => store.name === 'saveControls')!.rows[0];
  const control = row.value as Record<string, unknown>;
  control.oracleNote = { format: 'unknown', text: '仍可从旧记录恢复' };
  await seedDatabase(page, fixture);
  await page.goto('/');
  if (process.env.STORAGE_BASELINE) {
    await page.getByText('存档库诊断', { exact: true }).click();
    await expect(page.getByText(/AbortError/).first()).toBeVisible();
  } else {
    await expectOpenHome(page);
  }
  expect(await readDatabase(page, { name: fixture.name, store: 'saveControls', key: row.key }))
    .toEqual({ version: process.env.STORAGE_BASELINE ? fixture.version : saveDatabaseVersion, value: control });
});

test('首页诊断同时显示升级回调异常和打开失败', async ({ page }) => {
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.createIndex;
    IDBObjectStore.prototype.createIndex = function (name, keyPath, options) {
      if (this.name === 'imageJobs' && name === 'subject') throw new TypeError('测试：无法创建图片索引');
      return original.call(this, name, keyPath, options);
    };
  });
  await page.goto('/');
  const diagnostics = page.locator('details').filter({ hasText: '存档库诊断' });
  await diagnostics.locator('summary').click();
  await expect(diagnostics.getByText('AbortError', { exact: false }).first()).toBeVisible();
  await expect(diagnostics.getByText(`0 → ${saveDatabaseVersion}`, { exact: true }).first()).toBeVisible();
  await expect(diagnostics.getByText('imageJobs.subject · 检查或创建索引', { exact: true }).first()).toBeVisible();
  await expect(diagnostics.getByText('TypeError · 测试：无法创建图片索引', { exact: true }).first()).toBeVisible();
  const userAgent = await page.evaluate(() => navigator.userAgent);
  await expect(diagnostics.getByText(userAgent, { exact: true }).first()).toBeVisible();
});

for (const { label, store, step } of [
  { label: 'saves-112c8d06', store: 'theaterVersions', step: 'theaterVersions.add · 回填旧小剧场版本' },
  { label: 'saves-234641d2', store: 'oracleNotes', step: 'oracleNotes.add · 写入旧纸条' },
]) {
  test(`异步迁移失败按请求归责并回滚旧库：${store}`, async ({ page }) => {
    const fixture = storageHistory.find(item => item.label === label)!;
    await page.addInitScript(({ database, store }) => {
      const createObjectStore = IDBDatabase.prototype.createObjectStore;
      IDBDatabase.prototype.createObjectStore = function (name, options) {
        const created = createObjectStore.call(this, name, options);
        if (this.name === database && name === store) {
          if (name === 'theaterVersions') created.add('duplicate', 'save-a');
          else created.add({ saveId: 'save-a' });
        }
        return created;
      };
    }, { database: fixture.name, store });
    await seedDatabase(page, fixture);
    await page.goto('/');
    const diagnostics = page.locator('details').filter({ hasText: '存档库诊断' });
    await diagnostics.locator('summary').click();
    await expect(diagnostics.getByText('失败的迁移请求', { exact: true }).first()).toBeVisible();
    await expect(diagnostics.getByText(step, { exact: true }).first()).toBeVisible();
    await expect(diagnostics.getByText(/ConstraintError/).first()).toBeVisible();
    const save = fixture.stores.find(store => store.name === 'saves')!.rows[0];
    expect(await readDatabase(page, { name: fixture.name, store: 'saves', key: save.key }))
      .toEqual({ version: fixture.version, value: save.value });
  });
}
