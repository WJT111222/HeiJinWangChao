import fs from 'node:fs';
import type { Download, Page } from '@playwright/test';
import { expect, test } from './helpers/test';
import { openLibrary } from './helpers/home';
import { rawSnapshot, ticketAt } from './helpers/mobileHome';

// 存档备份界面：导出、导入、覆盖、多份与出错。全部只在本机进行，过程中不允许任何 POST。
let posts = 0;
test.beforeEach(async ({ context }) => {
  test.setTimeout(90_000);
  posts = 0;
  await context.route('**/*', route => {
    if (route.request().method() === 'POST') { posts++; return route.abort('blockedbyclient'); }
    return route.continue();
  });
});
test.afterEach(() => expect(posts).toBe(0));

type Seed = { id: string; title: string; turns: number };
/** 已玩过若干回合的存档只能经由正式导入路径写入；这里不绕过仓库直接改库。 */
async function seed(page: Page, saves: Seed[]) {
  await page.goto('/');
  await page.evaluate(async saves => {
    const rp = '/src/services/storage/saveRepository.ts', fp = '/src/tests/fixtures/game.ts';
    const { SaveRepository } = await import(rp), { game } = await import(fp), repo = await SaveRepository.open();
    try {
      for (const save of saves) {
        const base = game(save.id), journal = Array.from({ length: save.turns }, (_, i) => ({ turnId: `${save.id}-t${i}`, revision: i + 1,
          relatedActorRefs: [], story: { turnKind: i ? 'regular' : 'opening', narrative: `【旁白】第 ${i + 1} 回合。`, summary: `第 ${i + 1} 回合`, variableGuide: [] } }));
        const entry = { state: { ...base, openingTimePending: undefined, openingInitializationPending: undefined, title: save.title,
          revision: save.turns, turnNumber: save.turns, journal, createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-11-10T15:41:00Z' } };
        await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation);
      }
    } finally { repo.close(); }
    localStorage.removeItem('heijin.backup.status.v1');
  }, saves);
  await page.reload();
}
/** 模拟本机继续游玩/撤回：用正式覆盖路径改动回合数与版本号。 */
async function setProgress(page: Page, id: string, revision: number, turns: number) {
  await page.evaluate(async ({ id, revision, turns }) => {
    const rp = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(rp), repo = await SaveRepository.open();
    try {
      const { state } = await repo.loadGame(id);
      const journal = Array.from({ length: turns }, (_, i) => state.journal[i] ?? { turnId: `${id}-n${i}`, revision: Math.min(revision, i + 1),
        relatedActorRefs: [], story: { turnKind: i ? 'regular' : 'opening', narrative: `【旁白】第 ${i + 1} 回合。`, summary: `第 ${i + 1} 回合`, variableGuide: [] } });
      const entry = { state: { ...state, revision, turnNumber: turns, journal } };
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation, { overwrite: true });
    } finally { repo.close(); }
  }, { id, revision, turns });
}
async function removeSave(page: Page, id: string) {
  await page.evaluate(async id => {
    const rp = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(rp), repo = await SaveRepository.open();
    try {
      const summary = (await repo.list()).find((s: { saveId?: string }) => s.saveId === id);
      await repo.delete(id, summary.revision, summary.instance ?? null);
    } finally { repo.close(); }
  }, id);
}
async function backupFile(download: Download) {
  const file = await download.path();
  return { name: download.suggestedFilename(), file, json: JSON.parse(fs.readFileSync(file!, 'utf8')) };
}
const desktopOnly = () => test.skip(test.info().project.name !== 'desktop', '电脑端存档馆');
const mobileOnly = () => test.skip(test.info().project.name !== 'mobile', '手机端车票');
const card = (page: Page, title: string) => page.locator('.save-card').filter({ hasText: title });
const dialog = (page: Page) => page.locator('.backup-import-dialog');

test('电脑端：单份导出生成文件、标记已备份、提醒消失，存档库原样不动', async ({ page }) => {
  desktopOnly();
  await seed(page, [{ id: 'save-a', title: '沈砚 · 重庆', turns: 6 }, { id: 'save-b', title: '周远 · 上海', turns: 2 }]);
  await openLibrary(page);
  await expect(page.locator('.backup-banner')).toHaveText('有 1 份存档从未备份。清除浏览器数据会丢失进度。');
  await expect(card(page, '沈砚').locator('.backup-line')).toHaveText('从未备份');
  await expect(page.locator('.lib-foot')).toContainText('备份文件不含 AI 密钥与设置');
  const before = await rawSnapshot(page);

  const downloading = page.waitForEvent('download');
  await card(page, '沈砚').getByRole('button', { name: '导出备份' }).click();
  const { name, json } = await backupFile(await downloading);
  expect(name).toMatch(/\.heijin\.json$/);
  expect(json.saves).toHaveLength(1);
  expect(JSON.stringify(json)).not.toMatch(/apiKey|sk-/);
  await expect(page.locator('.status-msg')).toContainText(`已导出「沈砚 · 重庆」第 6 回合的备份：${name}`);
  await expect(card(page, '沈砚').locator('.backup-line')).toHaveText('已备份 · 今天');
  await expect(card(page, '沈砚').locator('.backup-line')).toHaveClass(/ok/);
  await expect(page.locator('.backup-banner')).toHaveCount(0);
  expect(await rawSnapshot(page)).toEqual(before);

  await page.reload(); await openLibrary(page);
  await expect(card(page, '沈砚').locator('.backup-line')).toHaveText('已备份 · 今天');
  // 继续游玩两回合后提示差值；撤回到备份之前（回合回退、版本号仍增加）只说有变动。
  await setProgress(page, 'save-a', 8, 8); await page.reload(); await openLibrary(page);
  await expect(card(page, '沈砚').locator('.backup-line')).toHaveText('备份后又玩了 2 回合');
  await setProgress(page, 'save-a', 9, 5); await page.reload(); await openLibrary(page);
  await expect(card(page, '沈砚').locator('.backup-line')).toHaveText('备份后存档有变动');
});

test('电脑端：导入新存档、同一文件再导入显示已是最新、本机更新时覆盖需要明确确认', async ({ page }) => {
  desktopOnly();
  await seed(page, [{ id: 'save-a', title: '沈砚 · 重庆', turns: 6 }]);
  await openLibrary(page);
  const downloading = page.waitForEvent('download');
  await card(page, '沈砚').getByRole('button', { name: '导出备份' }).click();
  const { file } = await backupFile(await downloading);

  await removeSave(page, 'save-a'); await page.reload(); await openLibrary(page);
  await expect(page.locator('.save-card')).toHaveCount(0);
  await page.getByRole('button', { name: '导入备份', exact: true }).click();
  await expect(dialog(page)).toContainText('只读取文件，不会联网');
  await dialog(page).locator('input[type=file]').setInputFiles(file!);
  await expect(dialog(page)).toContainText('第 6 回合');
  await expect(dialog(page).locator('.bk-tag')).toHaveText('新存档');
  await dialog(page).getByRole('button', { name: '导入存档' }).click();
  await expect(page.locator('.status-msg')).toContainText('已导入「沈砚 · 重庆」，它已出现在存档馆里。');
  await expect(dialog(page)).toHaveCount(0);
  await expect(card(page, '沈砚').locator('.backup-line')).toHaveText('已备份 · 今天');

  await page.getByRole('button', { name: '导入备份', exact: true }).click();
  await dialog(page).locator('input[type=file]').setInputFiles(file!);
  await expect(dialog(page).getByRole('button', { name: '已是最新' })).toBeDisabled();
  await dialog(page).getByRole('button', { name: '关闭', exact: true }).click();

  await setProgress(page, 'save-a', 9, 9); await page.reload(); await openLibrary(page);
  const before = await rawSnapshot(page);
  await page.getByRole('button', { name: '导入备份', exact: true }).click();
  await dialog(page).locator('input[type=file]').setInputFiles(file!);
  await expect(page.getByRole('heading', { name: '覆盖本机存档？' })).toBeVisible();
  await expect(dialog(page).locator('.bk-compare')).toContainText('第 9 回合');
  await expect(dialog(page)).toContainText('本机进度比备份更新');
  await dialog(page).getByRole('button', { name: '取消', exact: true }).click();
  expect(await rawSnapshot(page)).toEqual(before);

  await page.getByRole('button', { name: '导入备份', exact: true }).click();
  await dialog(page).locator('input[type=file]').setInputFiles(file!);
  await dialog(page).getByRole('button', { name: '覆盖并导入' }).click();
  await expect(page.locator('.status-msg')).toContainText('已导入「沈砚 · 重庆」');
  const turns = await page.evaluate(async () => {
    const rp = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(rp), repo = await SaveRepository.open();
    try { return (await repo.loadGame('save-a')).state.turnNumber; } finally { repo.close(); }
  });
  expect(turns).toBe(6);
  await expect(card(page, '沈砚').locator('.backup-line')).toHaveText('已备份 · 今天');
});

test('电脑端：导出全部、多份导入只默认勾选新存档、坏文件明确报错且不改库', async ({ page }) => {
  desktopOnly();
  await seed(page, [{ id: 'save-a', title: '沈砚 · 重庆', turns: 6 }, { id: 'save-b', title: '周远 · 上海', turns: 3 }]);
  await openLibrary(page);
  await page.getByRole('button', { name: '导出全部' }).click();
  await expect(page.getByRole('heading', { name: '导出全部存档' })).toBeVisible();
  await expect(page.locator('.dialog-consequences')).toContainText('不包含：AI 密钥、渠道与设置、撤回记录');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 2 份存档' }).click();
  const { file, json } = await backupFile(await downloading);
  expect(json.saves).toHaveLength(2);
  await expect(page.locator('.status-msg')).toContainText('已导出 2 份存档的备份');
  await expect(page.locator('.backup-line.ok')).toHaveCount(2);

  const bad = test.info().outputPath('broken.heijin.json');
  fs.writeFileSync(bad, 'not a backup');
  const before = await rawSnapshot(page);
  await page.getByRole('button', { name: '导入备份', exact: true }).click();
  await dialog(page).locator('input[type=file]').setInputFiles(bad);
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: '选择备份文件' })).toBeEnabled();
  await dialog(page).getByRole('button', { name: '取消', exact: true }).click();
  expect(await rawSnapshot(page)).toEqual(before);

  await removeSave(page, 'save-b'); await page.reload(); await openLibrary(page);
  await page.getByRole('button', { name: '导入备份', exact: true }).click();
  await dialog(page).locator('input[type=file]').setInputFiles(file!);
  await expect(page.getByRole('heading', { name: '导入备份 · 2 份存档' })).toBeVisible();
  const rows = dialog(page).locator('.bk-row');
  await expect(rows.filter({ hasText: '周远' }).locator('.bk-tag')).toHaveText('新存档');
  await expect(rows.filter({ hasText: '周远' }).getByRole('checkbox')).toBeChecked();
  await expect(rows.filter({ hasText: '沈砚' }).locator('.bk-tag')).toHaveText('已是最新');
  await expect(rows.filter({ hasText: '沈砚' }).getByRole('checkbox')).toBeDisabled();
  await dialog(page).getByRole('button', { name: '导入 1 份存档' }).click();
  await expect(page.locator('.status-msg')).toContainText('已导入「周远 · 上海」');
  await expect(page.locator('.save-card')).toHaveCount(2);
});

test('手机端：车票上导出备份并显示状态，导入直接调起系统文件选择', async ({ page }) => {
  mobileOnly();
  await seed(page, [{ id: 'save-a', title: '沈砚 · 重庆', turns: 6 }]);
  await openLibrary(page);
  await ticketAt(page, 0);
  const activeTicket = page.locator('.mh-ticket-wrap[aria-current="true"]');
  await expect(page.locator('.mh-reminder')).toHaveText('有 1 份存档从未备份。清除浏览器数据会丢失进度。');
  await expect(activeTicket.locator('.mh-backup')).toHaveText('从未备份');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('main', { name: '游戏首页与存档馆' }).getByRole('button', { name: '导出备份', exact: true }).click(),
  ]);
  const { file } = await backupFile(download);
  await expect(activeTicket.locator('.mh-backup')).toHaveText('已备份 · 今天');
  await expect(page.locator('.mh-reminder')).toHaveCount(0);
  await expect(page.locator('.mh-status')).toContainText('已导出「沈砚 · 重庆」第 6 回合的备份');

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入备份', exact: true }).click();
  await (await chooser).setFiles(file!);
  await expect(dialog(page)).toHaveClass(/mobile-sheet/);
  await expect(dialog(page).getByRole('button', { name: '已是最新' })).toBeDisabled();
  await dialog(page).getByRole('button', { name: '关闭', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
});

test('跨标签手动编辑以后旧删除确认拒绝，刷新列表方可删除', async ({ page, context }) => {
  await seed(page, [{ id: 'save-a', title: '防误删 · 重庆', turns: 1 }]);
  await openLibrary(page);
  const remove = page.getByRole('button', { name: '删除', exact: true }).first();
  const confirmation = page.getByRole('dialog', { name: '删除这份存档？' });
  await remove.click();
  await confirmation.getByRole('button', { name: '取消', exact: true }).first().click();
  await expect(confirmation).not.toBeVisible();

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出备份', exact: true }).first().click();
  await download;
  await remove.click();
  const other = await context.newPage();
  await other.goto('/');
  await other.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try {
      const current = await repo.loadVariableSnapshot('save-a');
      await repo.savePlayerVariables(current, { ...current.state, weatherText: '小雨' });
    } finally { repo.close(); }
  });
  await confirmation.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(confirmation.getByRole('alert')).toContainText('存档可能已更新');
  await expect(confirmation).toBeVisible();
  await other.close();

  await page.reload();
  await openLibrary(page);
  await expect(page.getByText('备份后存档有变动', { exact: true }).first()).toBeVisible();
  await remove.click();
  await confirmation.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(confirmation).not.toBeVisible();
  await expect(remove).toHaveCount(0);
});

test('备份比较：跨标签更新使旧覆盖确认失效，重新比较后导入并刷新读档', async ({ page, context, isMobile }, info) => {
  const id = 'save-a', title = '沈砚 · 重庆';
  await seed(page, [{ id, title, turns: 6 }]);
  await openLibrary(page);
  if (isMobile) await ticketAt(page, 0);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出备份', exact: true }).click();
  const { file } = await backupFile(await download);
  const panel = dialog(page);
  const action = (name: string) => panel.getByRole('button', { name, exact: true });
  const pick = async () => {
    const button = page.getByRole('button', { name: '导入备份', exact: true });
    if (isMobile) {
      const chooser = page.waitForEvent('filechooser');
      await button.click();
      await (await chooser).setFiles(file!);
    } else {
      await button.click();
      await panel.locator('input[type=file]').setInputFiles(file!);
    }
  };
  const read = () => page.evaluate(async id => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try { return await repo.loadGame(id); } finally { repo.close(); }
  }, id);

  await removeSave(page, id);
  await page.reload();
  await openLibrary(page);
  await pick();
  await expect(panel.locator('.bk-tag')).toHaveText('新存档');
  await action('导入存档').click();
  await expect(panel).toHaveCount(0);
  const imported = await read();
  expect(imported.state).toMatchObject({ saveId: id, title, turnNumber: 6 });
  await pick();
  await expect(action('已是最新')).toBeDisabled();
  await action('关闭').click();
  await expect(panel).toHaveCount(0);

  const other = await context.newPage();
  await other.goto('/');
  await setProgress(other, id, 8, 8);
  const beforeCancel = await rawSnapshot(other);
  await pick();
  await expect(panel.locator('.bk-compare')).toContainText('第 8 回合');
  await action('取消').click();
  await expect(panel).toHaveCount(0);
  expect(await rawSnapshot(page)).toEqual(beforeCancel);

  await pick();
  await expect(panel.locator('.bk-compare')).toContainText('第 8 回合');
  await setProgress(other, id, 9, 9);
  const changed = await rawSnapshot(other);
  await other.close();
  await action('覆盖并导入').click();
  await expect(panel.getByRole('alert')).toContainText('本机存档在确认后又有变化，这份没有导入');
  expect(await rawSnapshot(page)).toEqual(changed);
  const preserved = await read();
  expect(preserved.state.turnNumber).toBe(9);
  await page.screenshot({ path: info.outputPath('stale-confirmation.png') });

  await action('重新比较').click();
  await expect(panel.locator('.bk-compare')).toContainText('第 9 回合');
  await page.screenshot({ path: info.outputPath('updated-comparison.png') });
  await action('覆盖并导入').click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: '已导入「沈砚 · 重庆」' })).toBeVisible();
  const restored = await read();
  expect(restored.state).toEqual(imported.state);
  expect(restored.instance).toBeTruthy();
  expect(restored.instance).not.toBe(preserved.instance);
  await page.reload();
  await openLibrary(page);
  expect(await read()).toEqual(restored);
});

// 同键、同修订号、同正文。分别覆盖延迟创建控制行、显式版本和已导入的实例。
for (const scenario of [
  { title: '默认国内档', edition: undefined, restored: false },
  { title: '指定 V2', edition: 'v2', restored: false },
  { title: '指定 V3', edition: 'v3', restored: false },
  { title: '已导入 V2', edition: 'v2', restored: true },
  { title: '已导入 V3', edition: 'v3', restored: true },
] as const) {
  test(`同版本覆盖后旧删除确认失效，重读后可删除 · ${scenario.title}`, async ({ page, context }) => {
    await page.goto('/');
    await page.evaluate(async ({ edition, restored }) => {
      const rp = '/src/services/storage/saveRepository.ts', fp = '/src/tests/fixtures/game.ts';
      const { SaveRepository } = await import(rp), { game } = await import(fp), repo = await SaveRepository.open();
      try {
        const state = await repo.create({ ...game(), openingCityId: 'chongqing' }, edition);
        if (restored) {
          const entry = { state, officialEdition: edition };
          await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation, { overwrite: true });
        }
      } finally { repo.close(); }
    }, scenario);
    await page.reload();
    await openLibrary(page);
    const remove = page.getByRole('button', { name: '删除', exact: true }).first();
    const dialog = page.getByRole('dialog', { name: '删除这份存档？' });
    const confirm = dialog.getByRole('button', { name: '确认删除', exact: true });
    await remove.click();
    await dialog.getByRole('button', { name: '取消', exact: true }).first().click();
    await expect(dialog).not.toBeVisible();
    await remove.click();
    await expect(dialog).toBeVisible();

    const other = await context.newPage();
    await other.goto('/');
    const { before, after, staleDelete } = await other.evaluate(async edition => {
      const rp = '/src/services/storage/saveRepository.ts';
      const { SaveRepository } = await import(rp), repo = await SaveRepository.open();
      try {
        const before = await repo.loadGame('save-a');
        const entry = { state: before.state, officialEdition: edition };
        await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation, { overwrite: true });
        const after = await repo.loadGame('save-a');
        const staleDelete = await repo.delete('save-a', before.state.revision, before.instance ?? null)
          .then(() => 'deleted', (error: { code: string }) => error.code);
        return { before, after, staleDelete };
      } finally { repo.close(); }
    }, scenario.edition);
    expect(Boolean(before.instance)).toBe(scenario.restored);
    expect(after.state).toEqual(before.state);
    expect(staleDelete).toBe('REVISION_CONFLICT');
    expect(after.instance).toBeTruthy();
    expect(after.instance).not.toBe(before.instance);
    const saved = await rawSnapshot(other);
    await expect(dialog.getByRole('alert')).toContainText('此删除确认已失效');
    await expect(confirm).toBeDisabled();
    expect(await rawSnapshot(other)).toEqual(saved);
    await other.close();

    await page.reload();
    await openLibrary(page);
    expect(await rawSnapshot(page)).toEqual(saved);
    await remove.click();
    await confirm.click();
    await expect(dialog).not.toBeVisible();
    await expect(remove).toHaveCount(0);
    await page.reload();
    expect(await rawSnapshot(page)).toEqual([]);
  });
}
