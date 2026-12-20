import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { defaultSettings, settingsKey } from '../src/ui/settings/model';
import { mobileCreation } from './helpers/creation';
import { openSettings } from './helpers/gameLayout';
import { loadGameReader } from './helpers/gameReader';
import { expect, test } from './helpers/test';

const names = { v2: 'V2.0 · 现代中国', v3: 'V3.0 · 全球篇' };
const files = {
  v2: ['01_worldview.md', '02_modern_underworld.md'],
  v3: ['03_global_worldview.md', '04_global_modern_underworld.md'],
};
type Edition = keyof typeof names;
const text = (edition: Edition, slot: number) => readFileSync('prompts/worldbooks/heijin/' + files[edition][slot], 'utf8');
const panel = (page: Page) => page.getByRole('region', { name: '内置主世界书' });
const button = (page: Page, edition: Edition) => panel(page).getByRole('button', { name: names[edition], exact: true });

async function seed(page: Page, appearance: 'day' | 'night' = 'night') {
  const settings = defaultSettings();
  settings.display.appearance = appearance;
  await page.addInitScript(({ settingsKey, settings }) => {
    if (!localStorage.getItem(settingsKey)) localStorage.setItem(settingsKey, JSON.stringify(settings));
  }, { settingsKey, settings });
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).waitFor();
  await page.evaluate(async () => {
    const [{ SaveRepository }, { game }, { createTurnDraft }] = await Promise.all([
      '/src/services/storage/saveRepository.ts', '/src/tests/fixtures/game.ts', '/src/domain/drafts.ts',
    ].map(path => import(path)));
    const repo = await SaveRepository.open();
    try {
      for (const id of ['edition-a', 'edition-b']) {
        await repo.create(game(id));
        await repo.saveDraft(createTurnDraft(id, 0, 'opening-' + id, 'opening', '出门看看。'), null);
      }
    } finally { repo.close(); }
  });
  await loadGameReader(page, () => page.goto('/#game/edition-a'));
}

async function openBooks(page: Page, scope = '当前存档') {
  if (scope === '当前存档') await expect(page.locator('.game-layout')).toBeVisible();
  if (scope === '当前创角草稿' && mobileCreation(page)) {
    await page.getByRole('button', { name: '设置快捷入口', exact: true }).click();
  } else await openSettings(page);
  await page.getByRole('button', { name: /^世界书/ }).click();
  await expect(panel(page).getByText(scope, { exact: true })).toBeVisible();
}

async function closeBooks(page: Page) {
  await page.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '关闭资料界面' }).click();
  await expect(panel(page)).toHaveCount(0);
}

async function check(page: Page, edition: Edition) {
  await expect(button(page, edition)).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, edition === 'v2' ? 'v3' : 'v2')).toHaveAttribute('aria-pressed', 'false');
}

async function switchTo(page: Page, edition: Edition) {
  await button(page, edition).click();
  await check(page, edition);
}

for (const theme of ['day', 'night'] as const) {
  test(theme + ' 存档内双向切换，逐字核对两套官方世界书与全文查看', { tag: '@ui-webkit' }, async ({ page }, info) => {
    await seed(page, theme);
    await openBooks(page);
    await expect(page.locator('html')).toHaveAttribute('data-appearance', theme);
    const overview = panel(page);
    await expect(overview).toContainText('已有剧情与草稿不变');
    const capture = async (name: string) => {
      expect(await overview.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (process.env.WORLDBOOK_SHOTS && !info.repeatEachIndex) {
        await page.evaluate(() => document.fonts.ready);
        await page.mouse.move(0, 0);
        const path = [process.env.WORLDBOOK_SHOTS, info.project.name + '-' + theme + '-' + name + '.png'].join('/');
        await page.screenshot({ path, animations: 'disabled', scale: 'css' });
      }
    };
    await check(page, 'v2');
    for (const edition of ['v2', 'v3'] as const) {
      if (edition === 'v3') await switchTo(page, edition);
      await overview.getByRole('heading').scrollIntoViewIfNeeded();
      await capture(edition);
      for (const slot of [0, 1]) {
        const card = overview.locator('article').nth(slot);
        await expect(card.locator('strong')).toContainText(edition === 'v2' ? 'V2.0' : 'V3.0');
        await card.locator('summary').click();
        const body = card.locator('pre');
        await expect(body).toBeVisible();
        await expect.poll(() => body.textContent()).toBe(text(edition, slot));
        await card.evaluate(el => el.scrollIntoView({ block: 'start' }));
        await capture(edition + '-book-' + (slot + 1));
        await card.locator('summary').click();
      }
    }
    await switchTo(page, 'v2');
    await expect(overview.locator('article strong')).toHaveText([/V2.0/, /V2.0/]);
  });
}

test('首页仅预览，刷新后保留选择，同一浏览器中两个存档互不影响',
  { tag: ['@core', '@ui-webkit'] }, async ({ page, context }) => {
    await seed(page);
    await openBooks(page);
    await switchTo(page, 'v3');
    await loadGameReader(page, () => page.reload());
    await openBooks(page);
    await check(page, 'v3');
    await closeBooks(page);
    await page.goto('/#');
    await expect(page.locator('.game-layout')).toHaveCount(0);
    await openBooks(page, '版本预览');
    await switchTo(page, 'v3');
    await switchTo(page, 'v2');
    await closeBooks(page);
    await page.goto('/#game/edition-b');
    await openBooks(page);
    await check(page, 'v2');
    const reopened = await context.newPage();
    await loadGameReader(reopened, () => reopened.goto('/#game/edition-a'));
    await openBooks(reopened);
    await check(reopened, 'v3');
    await switchTo(reopened, 'v2');
    await switchTo(page, 'v3');
    await check(reopened, 'v2');
  });

test('同档跨标签同步，关闭后重开仍保留已选版本', { tag: '@ui-webkit' }, async ({ page, context }) => {
  await seed(page);
  await openBooks(page);
  const other = await context.newPage();
  await loadGameReader(other, () => other.goto('/#game/edition-a'));
  await openBooks(other);
  await check(other, 'v2');
  await switchTo(page, 'v3');
  await check(other, 'v3');
  await page.close();
  await other.close();
  const reopened = await context.newPage();
  await loadGameReader(reopened, () => reopened.goto('/#game/edition-a'));
  await openBooks(reopened);
  await check(reopened, 'v3');
});

test('关闭单槽及双槽、复制编辑替换、恢复当前版本的两本官方书', { tag: '@ui-webkit' }, async ({ page }) => {
  await seed(page);
  await openBooks(page);
  const first = page.getByLabel('主世界书槽位 1'), second = page.getByLabel('主世界书槽位 2');
  await second.selectOption('off');
  await switchTo(page, 'v3');
  await expect(first).toHaveValue('official');
  await expect(second).toHaveValue('off');
  await first.selectOption('off');
  await switchTo(page, 'v2');
  await expect(first).toHaveValue('off');
  await expect(second).toHaveValue('off');
  await switchTo(page, 'v3');
  await panel(page).getByRole('button', { name: '复制为自定义世界书' }).first().click();
  const detail = page.locator('.wb-detail');
  await detail.locator('.wb-entry-title').click();
  const editor = detail.getByRole('textbox', { name: '内容', exact: true });
  await expect(editor).toHaveValue(text('v3', 0));
  await editor.fill('港口钟声响了三遍。');
  await detail.getByRole('button', { name: '保存修改' }).click();
  await expect(detail.locator('.wb-savebar')).toHaveCount(0);
  const value = await first.locator('option[value^="book:"]').getAttribute('value');
  expect(value).toMatch(/^book:/);
  await first.selectOption(value!);
  await switchTo(page, 'v2');
  await expect(first).toHaveValue(value!);
  await expect(second).toHaveValue('off');
  await switchTo(page, 'v3');
  await expect(first).toHaveValue(value!);
  await expect(second).toHaveValue('off');
  await panel(page).getByText('恢复官方默认开关').click();
  await expect(first).toHaveValue('official');
  await expect(second).toHaveValue('official');
  await expect(panel(page).locator('article strong')).toHaveText([/V3.0/, /V3.0/]);
  await expect(detail.locator('.wb-entry-title')).toHaveAttribute('aria-expanded', 'false');
  await detail.locator('.wb-entry-title').click();
  await expect(editor).toHaveValue('港口钟声响了三遍。');
});

test('创角显式选择随草稿刷新并带入国内新存档', { tag: '@ui-webkit' }, async ({ page }) => {
  await page.goto('/prompts/manifest.json');
  await page.evaluate(async () => {
    const path = '/src/ui/creation/model.ts';
    const { newCreation, creationStep, creationKey } = await import(path);
    const draft = newCreation();
    Object.assign(draft.person, { name: '江晨', age: '26', gender: '女性' });
    Object.assign(draft, { customProfession: '教师', cityConfirmed: true, step: creationStep.confirm });
    localStorage.setItem(creationKey, JSON.stringify(draft));
  });
  await page.goto('/#create');
  await openBooks(page, '当前创角草稿');
  await check(page, 'v2');
  await switchTo(page, 'v3');
  await page.reload();
  await openBooks(page, '当前创角草稿');
  await check(page, 'v3');
  await closeBooks(page);
  await loadGameReader(page, () => page.getByRole('button', { name: '确认并创建存档', exact: true }).click());
  if (mobileCreation(page)) {
    // 未配置 AI 时，建档仍成功。关闭手机端自动展示的诊断，再回设置检查存档。
    const diagnostics = page.locator('.mobile-diagnostics-sheet');
    await expect(diagnostics).toContainText('configuration');
    await diagnostics.getByRole('button', { name: '关闭资料界面' }).click();
  }
  await openBooks(page);
  await check(page, 'v3');
});

test('恢复所选版官方原文需明确确认，独立保留另一版、停用槽及玩家主书', { tag: '@ui-webkit' }, async ({ page }) => {
  await seed(page);
  const original = {
    'worldbooks.heijin.worldview': '本地旧版设定',
    'worldbooks.heijin.global_worldview': '本地全球版设定',
    'worldbooks.heijin.global_modern_underworld': '',
  };
  await page.evaluate(async custom => {
    const path = '/src/prompts/overrides.ts';
    (await import(path)).savePromptOverrides(custom);
  }, original);
  const read = () => page.evaluate(async () => {
    const path = '/src/prompts/overrides.ts';
    return (await import(path)).promptOverrides();
  });
  await openBooks(page);
  await switchTo(page, 'v3');
  await panel(page).getByText('恢复官方默认开关').click();
  const restore = panel(page).getByRole('button', { name: '恢复此版官方原文' });
  await expect(restore).toBeEnabled();
  expect(await read()).toEqual(original);
  await panel(page).getByRole('button', { name: '新建并替换' }).first().click();
  const first = page.getByLabel('主世界书槽位 1'), second = page.getByLabel('主世界书槽位 2');
  await expect(first).toHaveValue(/^book:/);
  const book = await first.inputValue();
  await second.selectOption('off');
  await restore.click();
  await expect(panel(page)).toContainText('本机所有存档');
  await panel(page).getByRole('button', { name: '取消', exact: true }).click();
  expect(await read()).toEqual(original);
  await restore.click();
  await panel(page).getByRole('button', { name: '确认恢复原文' }).click();
  await expect(restore).toHaveCount(0);
  await expect(first).toHaveValue(book);
  await expect(second).toHaveValue('off');
  expect(await read()).toEqual({ 'worldbooks.heijin.worldview': '本地旧版设定' });
  await switchTo(page, 'v2');
  await expect(restore).toBeVisible();
});
