import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { settingsCategory } from './helpers/aiSettings';
import { seedLiteraryGame } from './helpers/literaryGame';
import { chooseStoryPreset } from './helpers/storyPreset';
import { expect, test } from './helpers/test';

async function manager(page: Page) {
  await page.getByRole('button', { name: '设置', exact: true }).first().click();
  await settingsCategory(page, '提示词管理');
}

test('保存文学预设后重新组装，世界书仍只注入一次，全文和剪贴板逐字脱敏', async ({ page, context }) => {
  await seedLiteraryGame(page);
  let posts = 0;
  page.on('request', request => { if (request.method() === 'POST') posts++; });
  await page.evaluate(async () => {
    const settings = JSON.parse(localStorage.getItem('heijin.settings.v1')!);
    settings.prompts.playerInstructions = '仅原生正文使用的写作要求';
    localStorage.setItem('heijin.settings.v1', JSON.stringify(settings));
    const { WorldbookLibrary } = await import('/src/services/storage/worldbookLibrary.ts' as string);
    const { library } = await WorldbookLibrary.open();
    try {
      const { release: { bookId, versionId } } = await library.createBook('灯塔志');
      // 只把合成渠道的测试值写进合成条目，验证预览及复制均使用脱敏后的消息。
      const added = await library.reviseBook(bookId, { add: [{
        entryId: 'beacon', constant: true, content: '北岸灯塔 🏮\n编号：fixture-only',
      }] }, { baseVersionId: versionId });
      if (!added.ok || !(await library.setEnabled(bookId, true)).ok) throw Error('测试世界书启用失败');
    } finally { library.close(); }
  });
  await page.goto('/?saved#game/peinture-smoke');
  const assembly = page.getByRole('region', { name: '完整组装' });
  async function inspect() {
    await page.getByTestId('story-reader').waitFor();
    await manager(page);
    await assembly.getByText(/世界书离线预览/).click();
    await expect(assembly.getByRole('listitem').filter({ hasText: '灯塔志 · beacon' })).toContainText('已注入');
    const blocks = assembly.locator('.pm-message-list > li');
    const text = await blocks.evaluateAll(items => items.map((item, index) =>
      '[' + (index + 1) + ' · ' + item.querySelector('summary span')!.textContent + ']\n' +
      item.querySelector('pre')!.textContent).join('\n\n'));
    expect(text.includes('fixture-only')).toBe(false);
    expect(text.split(JSON.stringify('北岸灯塔 🏮\n编号：[密钥已隐藏]')).length).toBe(2);
    return text;
  }
  const native = await inspect();
  expect(native.includes('仅原生正文使用的写作要求')).toBe(true);
  await settingsCategory(page, '文学预设');
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  await chooseStoryPreset(dialog, 'peinture-1124');
  await Promise.all([page.waitForNavigation(), dialog.getByRole('button', { name: '保存预设并刷新' }).click()]);
  const literary = await inspect();
  expect(literary.includes('仅原生正文使用的写作要求')).toBe(false);
  await assembly.getByRole('button', { name: '完整视图' }).click();
  const full = assembly.getByLabel('完整组装全文');
  expect(await full.textContent() === literary).toBe(true);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const copy = assembly.getByRole('button', { name: '复制全文' });
  await copy.click();
  await expect(assembly.getByRole('status')).toHaveText('已复制。');
  expect(await page.evaluate(() => navigator.clipboard.readText()) === literary).toBe(true);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async () => { throw new DOMException('denied', 'NotAllowedError'); } },
  }));
  await copy.click();
  await expect(assembly.getByRole('status')).toHaveText('未能访问剪贴板，可选中文本复制。');
  expect(await full.textContent() === literary).toBe(true);
  expect(posts).toBe(0);
});

test('导出提示词方案保留旧小剧场、空覆盖和文件字节，下载异常沿用原行为', async ({ page }) => {
  await page.goto('/prompts/manifest.json');
  const theaterPrompt = '旧版舞台';
  const overrides = { 'identity.fusheng': '', 'retired.example': '  🏮\r\n行末  \n' };
  await page.evaluate(async ({ theaterPrompt, overrides }) => {
    const { defaultSettings, settingsKey } = await import('/src/ui/settings/model.ts' as string);
    localStorage.setItem(settingsKey, JSON.stringify({ ...defaultSettings(), theaterPrompt }));
    localStorage.setItem('heijin.prompt-overrides.v1', JSON.stringify({ overrides }));
  }, { theaterPrompt, overrides });
  await page.goto('/');
  await manager(page);
  const library = page.getByRole('region', { name: '模块库' });
  await library.getByRole('button', { name: '提示词方案', exact: true }).click();
  const button = library.getByRole('button', { name: '导出全部自定义' });
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  expect(download.suggestedFilename()).toBe('heijin-prompt-overrides.json');
  const expected = JSON.stringify({ overrides: { 'theater.novel': theaterPrompt, ...overrides } }, null, 2) + '\n';
  expect((await readFile(await download.path())).equals(Buffer.from(expected))).toBe(true);

  const notice = library.getByRole('status');
  const before = await notice.allTextContents();
  await page.evaluate(() => {
    HTMLAnchorElement.prototype.click = () => { throw Error('synthetic download failure'); };
  });
  await Promise.all([page.waitForEvent('pageerror', error => error.message === 'synthetic download failure'), button.click()]);
  expect(await notice.allTextContents()).toEqual(before);
  await expect(button).toBeEnabled();
});

test('无档与默认设置下查看原文、复制并关闭，重新打开回到模块库', async ({ page, context }) => {
  await page.goto('/');
  await manager(page);
  const library = page.getByRole('region', { name: '模块库' });
  await library.getByRole('button', { name: '高级', exact: true }).click();
  const advanced = page.getByRole('region', { name: '高级' });
  await expect(advanced.getByLabel('预览存档')).toHaveValue('');
  await expect(advanced.getByRole('button', { name: '生成四阶段组装预览（不联网）' })).toBeDisabled();
  await expect(advanced.getByText('模型路由：未配置可用路由 / 未知', { exact: true })).toBeVisible();
  await advanced.getByRole('button', { name: /返回列表/ }).click();
  await library.locator('[data-prompt-id="identity.fusheng"] .pm-open').click();
  const source = page.getByRole('region', { name: '模块原文' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await source.getByRole('button', { name: '复制内容' }).click();
  await expect(source.getByRole('status')).toHaveText('已复制。');
  const text = await source.getByLabel('模块完整原文').textContent();
  expect(text).toBeTruthy();
  expect(await page.evaluate(() => navigator.clipboard.readText()) === text).toBe(true);
  await page.keyboard.press('Escape');
  await expect(source).toHaveCount(0);
  await manager(page);
  await expect(library).toBeVisible();
  await expect(advanced).toHaveCount(0);
  await expect(library.getByRole('status')).toHaveCount(0);
});
