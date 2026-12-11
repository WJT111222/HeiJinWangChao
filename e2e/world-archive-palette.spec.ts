import type { Locator } from '@playwright/test';
import { test, expect } from './helpers/test';
import { openArchive, seedMobileArchives } from './helpers/mobileArchives';

test.use({ reducedMotion: 'reduce' });

for (const variant of [
  { appearance: 'night', sheet: 'rgb(228, 220, 202)', card: 'rgb(239, 232, 217)' },
  { appearance: 'day', sheet: 'rgb(224, 208, 174)', card: 'rgb(236, 225, 202)' },
] as const) {
  test(`世界档案 ${variant.appearance}：纸面、详情和嵌套选择`, async ({ page, isMobile }, info) => {
    await page.route('**/*', route => {
      const host = new URL(route.request().url()).hostname;
      return host === '127.0.0.1' || host === 'localhost' ? route.continue() : route.abort();
    });
    await seedMobileArchives(page, 0, false, variant.appearance);

    async function paperSurface(surface: Locator) {
      await expect(surface).toHaveAttribute('data-tone', 'paper');
      await expect(surface).toHaveAttribute('data-paper-palette', '');
      await expect(surface).toHaveCSS('background-color', variant.sheet);
      await expect(surface).toHaveCSS('color', 'rgb(43, 39, 35)');
      await expect(surface).toHaveCSS('background-image', /feTurbulence/);
      await expect(surface).not.toHaveCSS('box-shadow', 'none');
      await expect(surface).toHaveCSS('border-top-width', variant.appearance === 'day' ? '1px' : '0px');
    }

    if (isMobile) {
      await page.getByRole('navigation', { name: '底部导航' }).getByRole('button', { name: '世界资料', exact: true }).click();
      const directory = page.getByRole('dialog', { name: '世界资料', exact: true });
      await paperSurface(directory);
      await expect(directory.locator('.modal-heading')).toHaveCSS('background-color', variant.card);
      await page.keyboard.press('Escape');
    }

    const inventory = await openArchive(page, '物品栏');
    await paperSurface(inventory);
    const item = inventory.locator('[data-item-id="ui5-coat"]');
    await expect(item).toHaveCSS('background-color', variant.card);
    await item.click();
    if (isMobile) {
      const detail = inventory.getByRole('dialog', { name: '日常棉布外套', exact: true });
      await paperSurface(detail);
      await expect(detail.getByText('棉布', { exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(item).toBeFocused();
    } else {
      await expect(inventory.getByRole('heading', { name: '日常棉布外套', exact: true })).toBeFocused();
    }
    await page.mouse.move(0, 0);
    await page.screenshot({ path: info.outputPath('world-archive.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(inventory).toHaveCount(0);

    const history = await openArchive(page, '历史时间轴');
    const year = history.getByRole('combobox', { name: '年代', exact: true });
    if (isMobile) {
      await year.click();
      const popup = history.getByRole('dialog', { name: '年代', exact: true });
      await paperSurface(popup);
      await expect(popup.getByRole('option', { name: '全部年代' })).toHaveCSS('color', 'rgb(43, 39, 35)');
      await page.keyboard.press('Escape');
      await expect(year).toBeFocused();
    } else {
      await expect(year).toHaveCSS('background-color', variant.card);
    }
  });
}
