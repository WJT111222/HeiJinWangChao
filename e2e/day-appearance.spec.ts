import { expect, test } from './helpers/test';
import type { Page } from '@playwright/test';
import { openSettings } from './helpers/gameLayout';
import { paintedContrast } from './helpers/readabilityContrast';

// 日间外观：设置即时生效并保存；跟随系统随深浅色切换；弹出面板在日间下仍保持可读的夜间配色。
async function seed(page: Page, appearance?: 'night' | 'day' | 'system') {
  await page.goto('/');
  await page.evaluate(async (appearance) => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts', '/src/tests/fixtures/turn.ts', '/src/ui/settings/model.ts'];
    const [{ SaveRepository }, { worldState }, { completeDraft }, { defaultSettings, settingsKey }] = await Promise.all(paths.map((p) => import(p)));
    if (appearance) { const settings = defaultSettings(); settings.display.appearance = appearance; localStorage.setItem(settingsKey, JSON.stringify(settings)); }
    const repo = await SaveRepository.open(), state = worldState(); state.openingCityId = 'shanghai'; state.protagonist.name = '沈砚';
    await repo.create(state); const draft = await completeDraft(repo);
    await repo.commitTurn({ draft, nextAction: '', useVariableStage: true, useWorldStage: true }); repo.close();
  }, appearance);
  await page.goto('/#game/save-a'); await page.reload(); await expect(page.getByTestId('story-reader')).toBeVisible();
}
const html = (page: Page) => page.locator('html');
const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('heijin.settings.v1') || 'null')?.display?.appearance);
/** 计算元素文字颜色的相对亮度（0 黑 ~ 1 白）。 */
const textLuminance = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => {
  const [r, g, b] = getComputedStyle(el).color.match(/[\d.]+/g)!.map(Number);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
});
const shellBackground = (page: Page) => page.locator('.app-shell-game').evaluate((el) => getComputedStyle(el).getPropertyValue('--bg').trim().toLowerCase());

test('默认夜间；在设置「外观」中切换后立即生效、刷新后保留，可切回夜间', async ({ page }) => {
  await seed(page);
  await expect(html(page)).toHaveAttribute('data-appearance', 'night');
  await openSettings(page);
  await page.getByRole('button', { name: '外观与提示音', exact: true }).click();
  await expect(page.getByRole('radio', { name: /夜间/ })).toBeChecked();
  await page.getByRole('radio', { name: /日间/ }).check();
  await expect(html(page)).toHaveAttribute('data-appearance', 'day');
  expect(await stored(page)).toBe('day');
  await expect(page.getByRole('button', { name: '保存本地设置', exact: true })).toHaveCount(0);
  await page.reload(); await expect(page.getByTestId('story-reader')).toBeVisible();
  await expect(html(page)).toHaveAttribute('data-appearance', 'day');
  expect(await shellBackground(page)).toBe('#f1eee7');
  expect(await textLuminance(page, '.story-narration')).toBeLessThan(0.35);
  await openSettings(page);
  await page.getByRole('button', { name: '外观与提示音', exact: true }).click();
  await page.getByRole('radio', { name: /夜间/ }).check();
  await expect(html(page)).toHaveAttribute('data-appearance', 'night');
  expect(await stored(page)).toBe('night');
});

test('跟随系统：随设备深浅色实时切换', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await seed(page, 'system');
  await expect(html(page)).toHaveAttribute('data-appearance', 'day');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html(page)).toHaveAttribute('data-appearance', 'night');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html(page)).toHaveAttribute('data-appearance', 'day');
});

test('根墨系跟随外观，纸面色板独立待用，金色按钮保持对比度', async ({ page, isMobile }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await seed(page, 'system');
  await page.evaluate(() => {
    const probe = document.createElement('section');
    probe.id = 'palette-probe';
    probe.style.cssText = 'position:fixed;inset:8px auto auto 8px;z-index:100';
    probe.innerHTML = '<button class="primary">墨系主按钮</button><div data-tone="paper"><button style="background:var(--paper-gold);color:var(--paper-on-gold)">纸系色板预览</button></div>';
    document.body.append(probe);
  });
  const probe = page.locator('#palette-probe');
  const paper = probe.locator('[data-tone=paper]');
  const inkButton = probe.getByRole('button', { name: '墨系主按钮' });
  const paperSample = paper.getByRole('button', { name: '纸系色板预览' });
  const samples = [
    { scheme: 'light', appearance: 'day', bg: '#E8EBE9', paper: '#E0D0AE' },
    { scheme: 'dark', appearance: 'night', bg: '#0B0D0C', paper: '#E4DCCA' },
  ] as const;
  for (const sample of samples) {
    await page.emulateMedia({ colorScheme: sample.scheme });
    await expect(html(page)).toHaveAttribute('data-appearance', sample.appearance);
    await expect.poll(() => html(page).evaluate(el => getComputedStyle(el).getPropertyValue('--bg').trim())).toBe(sample.bg);
    expect(await paper.evaluate(el => getComputedStyle(el).getPropertyValue('--paper-sheet').trim())).toBe(sample.paper);
    expect(await paper.evaluate(el => getComputedStyle(el).getPropertyValue('--sheet').trim())).toBe('');
    expect(await inkButton.evaluate(el => getComputedStyle(el).getPropertyValue('--paper-sheet').trim())).toBe('');
    expect((await paintedContrast(page, inkButton)).ratio).toBeGreaterThanOrEqual(4.5);
    if (!isMobile) {
      await inkButton.hover();
      expect((await paintedContrast(page, inkButton)).ratio).toBeGreaterThanOrEqual(4.5);
      await page.mouse.move(0, 0);
    }
    expect((await paintedContrast(page, paperSample)).ratio).toBeGreaterThanOrEqual(4.5);
  }
});

test('日间创角与存档读取失败保留旧深色组件的文字对比度', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seed(page, 'day');
  await page.goto('/#create');
  await expect(page.locator('.creation-card').getByRole('heading', { name: '玩法', exact: true })).toBeVisible();
  await expect(html(page)).toHaveAttribute('data-appearance', 'day');
  if (!isMobile) {
    const header = page.locator('.app-header');
    await expect(header).toHaveCSS('background-color', 'rgb(11, 13, 12)');
    expect((await paintedContrast(page, header.locator('.version'))).ratio).toBeGreaterThanOrEqual(4.5);
  }

  const alert = page.locator('.app-error[role=alert]');
  const message = alert.locator('.feedback-text');
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'heijin.creation.v1') throw new DOMException('Mock storage quota', 'QuotaExceededError');
      return setItem.call(this, key, value);
    };
  });
  await page.getByRole('button', { name: /下一步/ }).click();
  await expect(message).toContainText('填写内容暂未保存');
  expect((await paintedContrast(page, message)).ratio).toBeGreaterThanOrEqual(4.5);
  await alert.getByRole('button', { name: '关闭提示' }).click();
  await expect(alert).toHaveCount(0);

  await page.goto('/#game/missing-day-save');
  await expect(message).toContainText('无法读取此存档');
  expect((await paintedContrast(page, message)).ratio).toBeGreaterThanOrEqual(4.5);
  await alert.getByRole('button', { name: '关闭提示' }).click();
  await expect(alert).toHaveCount(0);
});

const backgroundLuminance = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => {
  const [r, g, b] = getComputedStyle(el).backgroundColor.match(/[\d.]+/g)!.map(Number);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
});

test('日间正文保留纸色，资料与工作流面板在两种主题下均采用墨色底与浅字', async ({ page }, info) => {
  await seed(page, 'day');
  expect(await textLuminance(page, '.story-narration')).toBeLessThan(0.35);
  if (info.project.name === 'mobile') {
    await page.locator('[data-mobile-status]').click();
    const sheet = 'dialog.mobile-status-sheet[open]';
    await expect(page.locator(sheet)).toBeVisible();
    expect(await backgroundLuminance(page, sheet)).toBeLessThan(0.2);
    expect(await textLuminance(page, `${sheet} .st-place h3`)).toBeGreaterThan(0.55);
    await page.keyboard.press('Escape'); await expect(page.locator(sheet)).toHaveCount(0);
    await page.getByRole('button', { name: '四阶段工作流详情', exact: true }).click();
    await expect(page.locator('.workflow-floating-drawer')).toBeVisible();
    expect(await backgroundLuminance(page, '.workflow-floating-drawer')).toBeLessThan(0.2);
    expect(await textLuminance(page, '.workflow-floating-drawer .dialog-title h3')).toBeGreaterThan(0.55);
    await page.evaluate(() => { document.documentElement.dataset.appearance = 'night'; });
    expect(await backgroundLuminance(page, '.workflow-floating-drawer')).toBeLessThan(0.2);
  } else {
    await page.getByRole('button', { name: '详情', exact: true }).click();
    await expect(page.locator('#workflow-pop')).toBeVisible();
    expect(await backgroundLuminance(page, '#workflow-pop')).toBeLessThan(0.2);
    expect(await textLuminance(page, '#workflow-pop .dialog-title h3')).toBeGreaterThan(0.55);
    await page.evaluate(() => { document.documentElement.dataset.appearance = 'night'; });
    expect(await backgroundLuminance(page, '#workflow-pop')).toBeLessThan(0.2);
  }
});

test('日间下天际线转为浅色剪影，夜间保持原样', async ({ page }) => {
  const skyline = () => page.locator('.atmo .skyline').first().evaluate((el) => {
    const style = getComputedStyle(el);
    return { filter: style.filter, opacity: Number(style.opacity) };
  });
  await seed(page, 'day');
  await expect(page.locator('.atmo .skyline svg').first()).toBeAttached();
  const day = await skyline();
  expect(day.filter).toContain('invert(1)');
  expect(day.opacity).toBeLessThanOrEqual(0.5);
  await page.evaluate(() => { document.documentElement.dataset.appearance = 'night'; });
  expect((await skyline()).filter).toBe('none');
});
