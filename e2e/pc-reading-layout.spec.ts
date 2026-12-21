import { openStoredSave } from './helpers/home';
import { workflowTrigger } from './helpers/gameLayout';
import { mkdir, writeFile } from 'node:fs/promises';
import { expect, test } from './helpers/test';
import { seedNightSeal, nightSealStored } from './helpers/nightSeal';


const sizes = [
  { width: 1650, height: 927 }, { width: 1440, height: 900 },
  { width: 1280, height: 800 }, { width: 1024, height: 768 },
  { width: 1024, height: 520 }, { width: 390, height: 844 },
];

test('PC 阅读布局：同场景视口截图与尺寸记录', async ({ page, hasTouch }, info) => {
  test.setTimeout(60000);
  const destination = info.outputPath('layout');
  await mkdir(destination, { recursive: true });
  const external: string[] = [];
  await page.route('https://**/*', async route => { external.push(route.request().url()); await route.abort(); });
  await seedNightSeal(page);
  await page.evaluate(async () => {
    const storagePath = '/src/services/storage/saveRepository.ts', turnPath = '/src/tests/fixtures/turn.ts';
    const { SaveRepository } = await import(storagePath), { completeDraft } = await import(turnPath);
    const repo = await SaveRepository.open(), draft = await repo.loadDraft('save-a');
    await repo.bindTurnAction(draft, '继续沿江采访', true, true);
    const candidate = await completeDraft(repo, {
      narrative: '【旁白】江边的风吹过街巷，沈砚停下脚步，记录采访中的细节。城市的灯光渐次亮起，新的线索还在等待确认。\n\n'.repeat(18)
        + '【沈砚】明天见面时，我会带上这些记录。\n\n【许知遥】沿着这条路走，前面就是旧书店。',
      actionOptions: ['回复编辑，确认明天的会面', '沿着江边步道走一走', '给熟悉的朋友打个电话'],
      variables: { commands: [{ type: 'SetWorldClock', commandId: 'pc-layout-clock', worldClock: '2026-10-18T08:30:00+08:00', evidence: '沈砚继续沿江采访。' }], rejectedSuggestions: [], unresolved: [] },
    });
    await repo.commitTurn({ draft: candidate, nextAction: '', useVariableStage: true, useWorldStage: true });
    repo.close();
  });
  // seedNightSeal already opened the library. Enter through the actual
  // desktop save card or mobile ticket without discarding the loaded app.
  await openStoredSave(page);
  const reader = page.getByTestId('story-reader');
  await expect(reader).toBeVisible();
  await page.locator('.action-options button').first().click();
  const stored = await nightSealStored(page);
  const phase = process.env.PC_LAYOUT_CAPTURE || 'after';
  const measurements = [];
  // 证据按被测 CSS 视口输出，保留手机项目真实设备像素比。
  const capture = (name: string) => page.screenshot({ path: `${destination}/${name}.png`, scale: 'css' });
  for (const size of sizes) {
    await page.setViewportSize(size);
    await reader.evaluate(el => { el.scrollTop = 0; });
    await capture(`${phase}-${size.width}x${size.height}`);
    measurements.push(await page.evaluate(({ width, height }) => {
      const box = (selector: string) => {
        const el = document.querySelector(selector)!, rect = el.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      };
      return { viewport: { width, height }, header: box('.app-header'), status: box(innerWidth > 900 ? '.bar' : '.mobile-city-pill'),
        story: box('.reader-heading'), composer: box('.composer-action-row'), reader: box('.reader'),
        overflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight };
    }, size));
    if (phase === 'before') continue;
    expect(measurements.at(-1)!.overflow).toBe(false);
    await expect(page.getByLabel('你的行动', { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: '发送', exact: true })).toBeInViewport({ ratio: 1 });
    if (size.width > 900) {
      await expect(page.locator('.app-header')).toBeHidden();
      expect(measurements.at(-1)!.status.y).toBe(0);
      await expect(page.locator('.bar-main .where .name')).toHaveText('重庆');
      const labels = page.locator('.bar-main .where > span, .workflow-summary > strong, .workflow-summary .rail .lbl');
      await expect(labels).toHaveCount(7);
      expect(await labels.evaluateAll(items => items
        .filter(el => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight)
        .map(el => el.textContent))).toEqual([]);
      const phone = page.locator('.bar-main [data-phone-entry="desktop"]');
      await expect(phone).toBeInViewport({ ratio: 1 });
      expect(await phone.evaluate(el => {
        const label = [...el.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent?.includes('手机'))!;
        const range = document.createRange();
        range.selectNodeContents(label);
        return new Set([...range.getClientRects()].map(rect => rect.top)).size;
      })).toBe(1);
      const left = size.width >= 1200 ? Math.max(232, Math.min(280, size.width * .17)) : 220;
      const rootFontSize = await page.locator('html').evaluate(el => parseFloat(getComputedStyle(el).fontSize));
      const column = size.width - left - Math.max(76, 5.4 * rootFontSize);
      const margin = Math.max(28, (column - 1120) / 2);
      const buttonSize = hasTouch ? 44 : 36;
      // The original gutter reserves the icon, 6px of rail padding, the
      // 10px outer inset and a 4px gap between the rail and the manuscript.
      const expected = column - margin - Math.max(margin, buttonSize + 2 * 3 + 10 + 4);
      const frame = page.locator('.story-reader-frame');
      const nav = frame.getByRole('navigation', { name: '正文快捷导航', exact: true });
      await expect(page.getByRole('complementary', { name: '世界资料' })
        .getByRole('navigation', { name: '正文快捷导航', exact: true })).toHaveCount(0);
      await expect(nav).toBeInViewport({ ratio: 1 });
      await expect(nav.getByRole('button')).toHaveCount(3);
      const controls = await nav.getByRole('button').all();
      for (const [index, label] of ['上一回合开头', '最新回合开头', '回到底部'].entries()) {
        const control = controls[index];
        await expect(control).toHaveAccessibleName(label);
        await expect(control).toHaveCSS('border-radius', '50%');
        const box = (await control.boundingBox())!;
        expect(box.width).toBe(buttonSize);
        expect(box.height).toBe(buttonSize);
        if (index) {
          const above = (await controls[index - 1].boundingBox())!;
          expect(box.x).toBe(above.x);
          expect(box.y - (above.y + above.height)).toBe(6);
        }
      }
      const rail = (await nav.boundingBox())!;
      const { story, composer } = measurements.at(-1)!;
      expect(story.x).toBeCloseTo(left + margin, 0);
      expect(rail.x - (story.x + story.width)).toBeGreaterThanOrEqual(4);
      const readingArea = (await frame.boundingBox())!;
      expect(readingArea.x + readingArea.width - (rail.x + rail.width)).toBeCloseTo(10, 1);
      expect(readingArea.y + readingArea.height - (rail.y + rail.height)).toBeCloseTo(14, 1);
      expect(rail.y + rail.height).toBeLessThanOrEqual(composer.y);
      expect(composer.width).toBeCloseTo(expected, 0);
      expect(measurements.at(-1)!.story.width).toBeCloseTo(expected, 0);
      expect(Math.abs(measurements.at(-1)!.story.width - measurements.at(-1)!.composer.width)).toBeLessThan(2);
      expect(Math.abs(measurements.at(-1)!.story.x - measurements.at(-1)!.composer.x)).toBeLessThan(2);
      await expect(page.locator('.bar-city')).toBeInViewport({ ratio: 1 });
      const brand = (await page.locator('.bar-city').boundingBox())!;
      const row = (await page.locator('.composer-action-row').boundingBox())!;
      expect(brand.x + brand.width).toBeLessThan(row.x);
      await expect(page.getByRole('navigation', { name: '世界资料分类' }).getByRole('button')).toHaveCount(10);
      const system = page.getByRole('navigation', { name: '系统操作' });
      await expect(system.locator('button > span:last-child')).toHaveText(['浮生智能助手', '设置', '返回首页']);
      await expect(system.getByRole('button', { name: '智能助手', exact: true })).toBeInViewport({ ratio: 1 });
      await system.getByRole('button', { name: '返回首页', exact: true }).scrollIntoViewIfNeeded();
      await expect(system.getByRole('button', { name: '返回首页', exact: true })).toBeInViewport({ ratio: .99 });
      if (size.height === 520) await capture(`after-short-dock`);
      await reader.evaluate(el => { el.scrollTop = el.scrollHeight; });
      const options = page.locator('.action-options');
      const buttons = options.getByRole('button');
      await expect(buttons).toHaveCount(3);
      if (size.height === 520) {
        // The short reader scrolls the list; every action must still be completely reachable.
        for (const button of await buttons.all()) {
          await button.scrollIntoViewIfNeeded();
          await expect(button).toBeInViewport({ ratio: 1 });
        }
      } else {
        await expect(options).toBeInViewport({ ratio: 1 });
      }
      await capture(`after-options-${size.width}x${size.height}`);
      const alignments = await page.locator('.reader-heading, .story-entry, .action-options, .workflow, .composer-action-row').evaluateAll(elements => elements.map(el => ({ className: el.className, inComposer: !!el.closest('.composer'), x: el.getBoundingClientRect().x, width: el.getBoundingClientRect().width })));
      for (const rect of alignments) {
        expect(Math.abs(rect.x - measurements.at(-1)!.story.x), rect.className).toBeLessThan(2);
        expect(Math.abs(rect.width - (rect.inComposer ? composer.width : story.width)), rect.className).toBeLessThan(2);
      }
      for (const bubble of await page.locator('.story-bubble').all()) {
        const box = (await bubble.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(measurements.at(-1)!.story.x);
        expect(box.x + box.width).toBeLessThanOrEqual(measurements.at(-1)!.story.x + measurements.at(-1)!.story.width + 1);
      }
      await reader.evaluate(el => { el.scrollTop = 250; });
      const position = await reader.evaluate(el => el.scrollTop);
      await system.getByRole('button', { name: '设置', exact: true }).click();
      await expect(page.getByRole('dialog', { name: '设置', exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(system.getByRole('button', { name: '设置', exact: true })).toBeFocused();
      expect(await reader.evaluate(el => el.scrollTop)).toBe(position);
      await workflowTrigger(page).click();
      await expect(page.getByRole('button', { name: '发送', exact: true })).toBeInViewport({ ratio: 1 });
      const details = (await page.locator('.workflow-details').boundingBox())!;
      expect(Math.abs(details.x - row.x)).toBeLessThan(2);
      expect(Math.abs(details.width - row.width)).toBeLessThan(2);
      await capture(`after-workflow-${size.width}x${size.height}`);
      await workflowTrigger(page).click();
    } else {
      await expect(page.getByRole('button', { name: '打开游戏菜单' })).toBeInViewport({ ratio: 1 });
      await expect(page.locator('.bar-city')).toBeHidden();
      const nav = page.getByRole('navigation', { name: '底部导航' });
      await expect(nav.getByRole('button')).toHaveCount(6);
      for (const name of ['故事', '人物', '世界资料', '手机', '设置', '智能助手'])
        await expect(nav.getByRole('button', { name, exact: true })).toBeVisible();
      await nav.getByRole('button', { name: '世界资料', exact: true }).click();
      await expect(page.getByRole('navigation', { name: '世界资料分类' }).getByRole('button')).toHaveCount(10);
      await expect(page.getByRole('navigation', { name: '系统操作' })).toHaveCount(0);
      await page.keyboard.press('Escape');
    }
  }
  expect(await nightSealStored(page)).toEqual(stored);
  expect(external).toEqual([]);
  await writeFile(info.outputPath(`${phase}-measurements.json`), JSON.stringify(measurements, null, 2) + '\n');
  if (phase === 'after') {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('navigation', { name: '系统操作' }).getByRole('button', { name: '返回首页', exact: true }).click();
    await expect(page.locator('.home-page')).toBeVisible();
    await expect(page.locator('.home-experience .topbar')).toBeVisible();
  }
});

test('PC 长状态限高、完整资料、九入口短屏可访问', async ({ page }, info) => {
  test.setTimeout(60000);
  const destination = info.outputPath('layout');
  await mkdir(destination, { recursive: true });
  await seedNightSeal(page, true);
  await openStoredSave(page);
  await expect(page.getByTestId('story-reader')).toBeVisible();
  const before = await nightSealStored(page);
  for (const size of [...sizes.filter(size => size.width > 900), { width: 901, height: 600 }, { width: 2560, height: 1080 }]) {
    await page.setViewportSize(size);
    expect((await page.locator('.bar').boundingBox())!.height).toBeLessThan(100);
    // Chromium can round the two fractional gutters outward by one layout unit.
    expect(Math.round((await page.locator('.reader-heading').boundingBox())!.width)).toBeLessThanOrEqual(1120);
    await expect(page.locator('.status-identity h2')).toHaveAttribute('title', '沈砚与城市旧事档案的长期记录者'.repeat(5));
    await expect(page.locator('.status-condition')).toBeVisible();
    await expect(page.locator('.status-online')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    for (const button of await page.locator('.game-layout > .world-sidebar button').all()) {
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport({ ratio: .99 });
    }
    await page.getByRole('button', { name: '人物档案', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '人物档案', exact: true })).toContainText('沈砚与城市旧事档案的长期记录者'.repeat(5));
    await expect(page.getByRole('dialog', { name: '人物档案', exact: true })).toContainText('身体状态保持稳定，需要适时休息。'.repeat(50));
    await page.keyboard.press('Escape');
  }
  await page.setViewportSize({ width: 1024, height: 520 });
  await page.screenshot({ path: `${destination}/after-long-status.png`, scale: 'css' });
  await page.setViewportSize({ width: 900, height: 700 });
  await expect(page.getByRole('button', { name: '打开游戏菜单' })).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.bar-city')).toBeHidden();
  await expect(page.getByRole('navigation', { name: '系统操作' })).toHaveCount(0);
  expect(await nightSealStored(page)).toEqual(before);
});
