import { expect, test, type Page } from '@playwright/test';
import type { CustomTalent } from '../src/domain/protagonist/customTalent';

type Fixture = typeof import('../src/tests/fixtures/talentStorageBrowser');
type Library = typeof import('../src/services/storage/talentLibrary');

async function open(page: Page) {
  // 空页面加载正式仓储和历史 Worker，避免首页并发操作测试草稿。
  await page.route('**/talent-storage', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto('/talent-storage');
}

const fixture = (page: Page) => page.evaluateHandle(async () =>
  await import('/src/tests/fixtures/talentStorageBrowser.ts' as string) as Fixture);
const library = (page: Page) => page.evaluateHandle(async () =>
  await import('/src/services/storage/talentLibrary.ts' as string) as Library);

test('同一自定义天赋两版建档后从库中删除，草稿、开局包、撤回和收藏回溯仍读各自快照', { tag: '@ui-webkit' }, async ({ page }) => {
  await open(page);
  const source = await fixture(page);
  const { original, edited } = await source.evaluate(f => f.createPair());
  await page.reload();
  const saves = await fixture(page);
  expect(await saves.evaluate(f => f.readDocuments())).toEqual({ draft: original, pack: original });
  const first = { custom: original, story: original, official: false, turn: 0, draft: 'opening' };
  const second = { ...first, custom: edited, story: edited };
  expect(await saves.evaluate(f => f.readPair())).toEqual({ library: [], a: first, b: second });
  expect(await saves.evaluate(f => f.restoreTimeline())).toEqual([1, 2, 1, 2, 2].map(turn => ({ talent: original, turn })));
  await page.reload();
  const reopened = await fixture(page);
  expect(await reopened.evaluate(f => f.readPair())).toEqual({
    library: [], a: { ...first, turn: 2, draft: 'regular' }, b: second,
  });
});

test('全新的浏览器环境仅导入正式备份，两个存档保留同 ID 的不同定义且不回填天赋库', { tag: '@ui-webkit' }, async ({ page, browser }) => {
  await open(page);
  const source = await fixture(page);
  const { original, edited } = await source.evaluate(f => f.createPair());
  const backup = await source.evaluate(f => f.portablePair());
  const fresh = await browser.newContext();
  try {
    const target = await fresh.newPage();
    await open(target);
    const destination = await fixture(target);
    expect(await destination.evaluate((f, file) => f.importPair(file), backup)).toEqual({
      before: { library: [], saves: [] }, checksum: 'valid', count: 2,
    });
    await target.reload();
    const imported = await fixture(target);
    expect(await imported.evaluate(f => f.conflictingBackup())).toBe('TALENT_BINDING_CONFLICT');
    expect(await imported.evaluate(f => f.readPair())).toEqual({
      library: [],
      a: { custom: original, story: original, official: false, turn: 0, draft: 'opening' },
      b: { custom: edited, story: edited, official: false, turn: 0, draft: 'opening' },
    });
  } finally { await fresh.close(); }
});

test('同源双标签同时编辑只提交一份，旧版删除和同 ID 导入都不能覆盖获胜版本', { tag: '@ui-webkit' }, async ({ page, context }) => {
  const other = await context.newPage();
  await Promise.all([open(page), open(other)]);
  const [a, b] = await Promise.all([library(page), library(other)]);
  const source = await fixture(page);
  const original = await source.evaluate(f => f.originalTalent());
  // 正式应用启动时已读过本地偏好。裸页也先连接该来源的 localStorage，
  // 让 WebKit 在首次写入前就订阅跨页通知，且接收页保持前台。
  await other.bringToFront();
  const changeKey = 'heijin.talents.changed';
  const watch = await b.evaluateHandle(async ({ talentLibrary }, key) => {
    const previous = localStorage.getItem(key);
    const initial = await talentLibrary.list();
    const notices: (string | null)[] = [];
    const received = (event: StorageEvent) => {
      if (event.isTrusted && event.key === key) notices.push(event.newValue);
    };
    window.addEventListener('storage', received);
    const changes: CustomTalent[][] = [];
    const unsubscribe = talentLibrary.subscribe(() => { void talentLibrary.list().then(rows => changes.push(rows)); });
    return { previous, initial, notices, changes, stop() {
      unsubscribe();
      window.removeEventListener('storage', received);
    } };
  }, changeKey);
  try {
    expect(await watch.evaluate(w => w.initial)).toEqual([]);
    expect(await a.evaluate(({ talentLibrary }, value) => talentLibrary.save(value), original)).toBe('created');
    const token = await page.evaluate(key => localStorage.getItem(key), changeKey);
    expect(token).toBeTruthy();
    expect(token).not.toBe(await watch.evaluate(w => w.previous));
    await expect.poll(() => watch.evaluate(w => w.notices)).toContain(token);
    await expect.poll(() => watch.evaluate(w => w.changes.at(-1))).toEqual([original]);
  } finally { await watch.evaluate(w => w.stop()); }

  const edit = (tab: typeof a, mechanism: string) =>
    tab.evaluate(async ({ talentLibrary, TalentLibraryError }, { original, mechanism }) => {
      try { return await talentLibrary.save({ ...original, mechanism }, original); }
      catch (error) { if (error instanceof TalentLibraryError) return error.code; throw error; }
    }, { original, mechanism });
  const writes = await Promise.all([edit(a, '甲的机制'), edit(b, '乙的机制')]);
  expect([...writes].sort()).toEqual(['conflict', 'updated']);
  const winner = { ...original, mechanism: writes[0] === 'updated' ? '甲的机制' : '乙的机制' };
  const stale = writes[0] === 'updated' ? b : a;
  const conflicts = await stale.evaluate(async ({ talentLibrary, TalentLibraryError, readTalentFile, exportTalentJson }, old) => {
    const file = new File([exportTalentJson(old)], 'old.json', { type: 'application/json' });
    const imported = await readTalentFile(file);
    return Promise.all([talentLibrary.remove(old), talentLibrary.save(imported)].map(async operation => {
      try { await operation; return 'unexpected'; }
      catch (error) { if (error instanceof TalentLibraryError) return error.code; throw error; }
    }));
  }, original);
  expect(conflicts).toEqual(['conflict', 'conflict']);
  for (const tab of [a, b])
    expect(await tab.evaluate(({ talentLibrary }) => talentLibrary.list())).toEqual([winner]);
  await other.close();
});
