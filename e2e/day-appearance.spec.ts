import { expect, test } from './helpers/test';
import { writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { openSettings } from './helpers/gameLayout';
import { paintedContrast } from './helpers/readabilityContrast';

// 外观设置即时生效并保存，正文与工作流随主题切换。
async function seed(page: Page, appearance?: 'night' | 'day' | 'system', weather?: string) {
  await page.goto('/');
  await page.evaluate(async ({ appearance, weather }) => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts', '/src/tests/fixtures/turn.ts', '/src/ui/settings/model.ts'];
    const [{ SaveRepository }, { worldState }, { completeDraft }, { defaultSettings, settingsKey }] = await Promise.all(paths.map((p) => import(p)));
    if (appearance) { const settings = defaultSettings(); settings.display.appearance = appearance; localStorage.setItem(settingsKey, JSON.stringify(settings)); }
    const repo = await SaveRepository.open(), state = worldState(); state.openingCityId = 'shanghai'; state.protagonist.name = '沈砚';
    if (weather) state.weatherText = weather;
    await repo.create(state); const draft = await completeDraft(repo);
    await repo.commitTurn({ draft, nextAction: '', useVariableStage: true, useWorldStage: true }); repo.close();
  }, { appearance, weather });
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
  expect(await shellBackground(page)).toBe('#e8ebe9');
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

test('日间创角使用墨色和纸面，创角与存档读取失败提示可读', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seed(page, 'day');
  await page.goto('/#create');
  await expect(page.locator('.creation-card').getByRole('heading', { name: '玩法', exact: true })).toBeVisible();
  await expect(html(page)).toHaveAttribute('data-appearance', 'day');
  const creation = page.locator('.creation-page');
  await expect(creation).toHaveAttribute('data-tone', 'ink');
  await expect(creation).toHaveCSS('color', 'rgb(25, 32, 28)');
  if (isMobile) {
    const ticket = creation.getByRole('button', { name: '展开完整车票预览' });
    await expect(ticket).toHaveAttribute('data-tone', 'paper');
    await expect(ticket).toHaveCSS('background-color', 'rgb(224, 208, 174)');
    expect((await paintedContrast(page, ticket.locator('.mini-info'))).ratio).toBeGreaterThanOrEqual(4.5);
    await ticket.click();
    const preview = page.getByRole('dialog', { name: '车票预览' });
    const fullTicket = preview.getByRole('article', { name: '人生车票' });
    await expect(fullTicket).toHaveAttribute('data-paper-palette', '');
    await expect(fullTicket.locator('.creation-ticket-paper')).toHaveCSS('background-color', 'rgb(224, 208, 174)');
    expect((await paintedContrast(page, fullTicket.locator('.creation-ticket-stub small'))).ratio).toBeGreaterThanOrEqual(4.5);
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);
    await expect(ticket).toBeFocused();
  } else {
    const header = page.locator('.app-header');
    await expect(header).toHaveCSS('background-color', 'rgb(232, 235, 233)');
    expect((await paintedContrast(page, header.locator('.version'))).ratio).toBeGreaterThanOrEqual(4.5);
    const desk = creation.locator('.creation-desk');
    const dossier = creation.locator('.creation-dossier');
    await expect(desk).toHaveCSS('background-color', 'rgb(232, 235, 233)');
    await expect(dossier).toHaveAttribute('data-tone', 'paper');
    await expect(dossier).toHaveCSS('background-color', 'rgb(224, 208, 174)');
    await expect(dossier).toHaveCSS('border-top-width', '1px');
    await expect(dossier).not.toHaveCSS('box-shadow', 'none');
    await expect(dossier.locator('.dz-big-seal')).toHaveCSS('color', 'rgb(154, 59, 38)');
    expect((await paintedContrast(page, dossier.locator('.dz-fields dt').first())).ratio).toBeGreaterThanOrEqual(4.5);
  }

  const alert = page.locator('.app-error[role=alert]');
  const message = alert.locator('.feedback-text');
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'heijin.creation.v2') throw new DOMException('Mock storage quota', 'QuotaExceededError');
      return setItem.call(this, key, value);
    };
  });
  await page.getByRole('button', { name: /下一步/ }).click();
  await expect(message).toContainText('填写内容暂未保存');
  await expect(alert).toHaveAttribute('data-tone', 'paper');
  await expect(alert).toHaveCSS('background-color', 'rgb(224, 208, 174)');
  expect((await paintedContrast(page, message)).ratio).toBeGreaterThanOrEqual(4.5);
  await alert.getByRole('button', { name: '关闭提示' }).click();
  await expect(alert).toHaveCount(0);

  await readFailure(page, 'day');
});

// 与创角存储配额失败后的跳转分开，覆盖正常动画下直接读档的两个主题。
for (const appearance of ['day', 'night'] as const) {
  test(appearance + ' 存档读取失败提示与浮生卡片互不遮挡', { tag: '@ui-webkit' }, async ({ page }) => {
    await seed(page, appearance);
    await readFailure(page, appearance);
  });
}

async function readFailure(page: Page, appearance: 'day' | 'night') {
  await page.goto('/#game/missing-day-save');
  const alert = page.locator('.app-error[role=alert]');
  const message = alert.locator('.feedback-text');
  await expect(message).toContainText('无法读取此存档');
  await expect(html(page)).toHaveAttribute('data-appearance', appearance);
  const assistant = page.locator('.fault-notice');
  await expect(assistant).toBeVisible();
  await alert.evaluate(async el => { await Promise.allSettled(el.getAnimations().map(animation => animation.finished)); });
  await expect(message).toBeInViewport({ ratio: 1 });
  const box = (await alert.boundingBox())!;
  const recovery = (await page.getByRole('main').boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(recovery.y);
  expect(recovery.y + recovery.height).toBeLessThanOrEqual((await assistant.boundingBox())!.y);
  // 在真实文本的每行上确认命中正文，再用原有像素探针比较合成前景和背景。
  const lines = await message.evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return [...range.getClientRects()].map(r => [r.left + 1, r.right - 1].every(x =>
      document.elementFromPoint(x, r.top + r.height / 2) === el));
  });
  expect(lines.length).toBeGreaterThan(0);
  expect(lines.every(Boolean)).toBe(true);
  const contrast = await paintedContrast(page, message);
  await writeFile(test.info().outputPath('read-' + appearance + '.json'), JSON.stringify({ lines, contrast, box, recovery }, null, 2));
  expect(contrast.ratio).toBeGreaterThanOrEqual(4.5);
  await page.screenshot({ path: test.info().outputPath('read-' + appearance + '.png'), animations: 'disabled', scale: 'css' });
  await alert.getByRole('button', { name: '关闭提示' }).click();
  await expect(alert).toHaveCount(0);
  await expect(assistant).toBeVisible();
}

const backgroundLuminance = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => {
  const [r, g, b] = getComputedStyle(el).backgroundColor.match(/[\d.]+/g)!.map(Number);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
});

test('正文与四阶段工作流采用当前墨系，手机场景资料保持独立配色', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seed(page, 'day');
  expect(await textLuminance(page, '.story-narration')).toBeLessThan(0.35);
  if (isMobile) {
    await page.locator('[data-mobile-status]').click();
    const sheet = 'dialog.mobile-status-sheet[open]';
    await expect(page.locator(sheet)).toBeVisible();
    expect(await backgroundLuminance(page, sheet)).toBeLessThan(0.2);
    expect(await textLuminance(page, `${sheet} .st-place h3`)).toBeGreaterThan(0.55);
    await page.keyboard.press('Escape'); await expect(page.locator(sheet)).toHaveCount(0);
    await page.getByRole('button', { name: '四阶段工作流详情', exact: true }).click();
  } else {
    await page.getByRole('button', { name: '详情', exact: true }).click();
  }
  const panel = page.locator(isMobile ? '.workflow-floating-drawer' : '#workflow-pop');
  const heading = panel.locator('.wf-hd h3');
  await expect(panel).toBeVisible();
  await expect(panel).toHaveCSS('background-color', 'rgb(243, 245, 244)');
  await expect(panel.locator('.workflow-stages > li')).toHaveCount(4);
  expect((await paintedContrast(page, heading)).ratio).toBeGreaterThanOrEqual(4.5);
  await page.evaluate(() => { document.documentElement.dataset.appearance = 'night'; });
  await expect(panel).toHaveCSS('background-color', 'rgb(19, 22, 20)');
  expect((await paintedContrast(page, heading)).ratio).toBeGreaterThanOrEqual(4.5);
});

test('桌面天际线跟随系统日夜换色，手机不生成贴图且保留天气层', async ({ page, isMobile }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  const citySkyline = page.locator('.city-skyline');
  const colors = () => citySkyline.locator('svg [fill^="#"], svg [stroke^="#"]').evaluateAll(nodes =>
    nodes.map(node => [node.getAttribute('fill'), node.getAttribute('stroke')]),
  );
  await seed(page, 'system', '阵雨');
  await expect(html(page)).toHaveAttribute('data-appearance', 'day');
  if (isMobile) {
    await expect(citySkyline).toHaveCount(0);
    await expect(page.locator('.atmo .wx-rain')).toBeAttached();
    return;
  }
  await expect(citySkyline.locator('svg')).toBeAttached();
  await expect(citySkyline).toHaveCSS('filter', 'none');
  const day = await colors();
  expect(day.length).toBeGreaterThan(0);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html(page)).toHaveAttribute('data-appearance', 'night');
  await expect.poll(colors).not.toEqual(day);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html(page)).toHaveAttribute('data-appearance', 'day');
  await expect.poll(colors).toEqual(day);
});
