import type { Page, TestInfo } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from './helpers/test';
import { openSettings } from './helpers/gameLayout';
import { importWorldbookValue } from '../src/domain/worldbook/importWorldbook';
import { exportNativeText } from '../src/domain/worldbook/export';
import { characterCardV2 } from '../src/tests/fixtures/worldbooks';

const objectBook = (name: string, content = name) => ({
  name, entries: { '7': { uid: 7, comment: '同名条目', key: ['河港'], content } },
});
const jsonFile = (name: string, value: unknown) => ({
  name: name + '.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)),
});
const library = (page: Page) => page.locator('.worldbook-library');
const files = (page: Page) => library(page).getByLabel('选择世界书文件', { exact: true });
const results = (page: Page) => library(page).getByRole('list', { name: '世界书导入结果' });
const shelf = (page: Page) => library(page).getByRole('list', { name: '已导入的世界书' });
const openBook = (page: Page, name: string) =>
  shelf(page).locator('.wb-info').filter({ has: page.getByText(name, { exact: true }) }).click();

async function openLibrary(page: Page) {
  await openSettings(page);
  await page.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '世界书', exact: true }).click();
  await expect(library(page).getByRole('heading', { name: '玩家世界书库' })).toBeVisible();
}

async function screenshot(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath('worldbook-evidence-' + name + '.png');
  await page.screenshot({ path });
  await info.attach(name, { path, contentType: 'image/png' });
}

test('普通书批量导入保留逐文件结果，支持格式与合集错误均可核对 @ui-webkit', async ({ page }, info) => {
  const native = await importWorldbookValue(objectBook('王朝港志', '原生唯一资料'));
  if (!native.ok) throw Error('原生样本创建失败');
  const nativeFile = { name: '王朝港志.json', mimeType: 'application/json', buffer: Buffer.from(exportNativeText(native.release)) };
  const object = objectBook('对象港志', '对象式独有资料');
  const array = { name: '数组港志', entries: [
    { uid: 7, comment: '同名条目', key: ['河港'], content: '数组第一条' },
    { uid: 7, comment: '同名条目', key: ['河港'], content: '数组第二条' },
  ] };
  await page.goto('/');
  await openLibrary(page);
  expect(await files(page).evaluate((input: HTMLInputElement) => input.multiple)).toBe(true);
  expect(await library(page).getByLabel('选择主书替换文件').evaluate((input: HTMLInputElement) => input.multiple)).toBe(false);
  await files(page).setInputFiles([
    jsonFile('对象', object), jsonFile('数组合集', [object, array]),
    jsonFile('数组', array), jsonFile('角色卡', characterCardV2()), nativeFile,
    jsonFile('嵌套合集', { library: { books: [object, array] } }),
    { ...nativeFile, name: '重复王朝港志.json' },
  ]);
  const result = (name: string) => results(page).locator(':scope>li').filter({ has: page.getByText(name, { exact: true }) });
  // A batch validates each file in its own worker. Wait for the last result before inspecting the report.
  await result('重复王朝港志.json').waitFor();
  await expect(result('重复王朝港志.json')).toContainText('没有重复导入');
  await expect(results(page).locator(':scope>li')).toHaveCount(7);
  await expect(result('数组合集.json')).toContainText('暂不支持数组形式的多书合集');
  await expect(result('嵌套合集.json')).toContainText('请拆成独立文件后分别导入');
  await expect(result('对象.json')).toContainText('已导入「对象港志」，共 1 条。');
  await expect(result('数组.json')).toContainText('已导入「数组港志」，共 2 条。');
  await result('数组.json').locator('summary').click();
  await expect(result('数组.json')).toContainText('条目 ID 7 重复');
  await result('角色卡.json').locator('summary').click();
  await expect(result('角色卡.json')).toContainText('只导入了角色卡里的世界书');
  await expect(result('王朝港志.json')).toContainText('已启用');
  await expect(shelf(page)).toBeVisible();
  await expect(shelf(page).locator('.wb-item')).toHaveCount(4);
  await expect(library(page).locator('.wb-count')).toHaveText('书库 4 本 · 已启用 4 本 · 同时启用上限 16 本');
  await expect(library(page).getByLabel('主世界书槽位 1')).toHaveValue('official');
  await expect(library(page).getByLabel('主世界书槽位 2')).toHaveValue('official');
  await result('数组合集.json').scrollIntoViewIfNeeded();
  await screenshot(page, info, '批量导入结果');
  await openBook(page, '数组港志');
  await expect(library(page).locator('.wb-entry-preview')).toHaveText(['数组第一条', '数组第二条']);
  await expect(library(page).locator('.wb-entry .wb-key')).toHaveText(['河港', '河港']);
  await library(page).getByRole('button', { name: /返回书库/ }).click();
  await expect(shelf(page)).toBeVisible();
});

test('书库 3 到 16 本持续同步，超出原启用上限仍保存书籍 @ui-webkit', async ({ page, context }, info) => {
  await page.goto('/');
  await openLibrary(page);
  const second = await context.newPage();
  await second.goto('/');
  await openLibrary(second);
  let last = 0;
  for (const total of [3, 5, 10, 16]) {
    await files(page).setInputFiles(Array.from({ length: total - last }, (_, index) => {
      const name = '河港普通书 ' + (last + index + 1);
      return jsonFile(name, objectBook(name));
    }));
    for (const tab of [page, second]) {
      await expect(library(tab).locator('.wb-count')).toHaveText(`书库 ${total} 本 · 已启用 ${total} 本 · 同时启用上限 16 本`);
      await expect(shelf(tab).getByRole('checkbox', { checked: true })).toHaveCount(total);
    }
    last = total;
  }
  const name = '第十七本留待启用';
  await files(page).setInputFiles(jsonFile(name, objectBook(name)));
  await expect(results(page)).toContainText('已保留在书库，导入时未启用');
  await expect(library(second).locator('.wb-count')).toContainText('书库 17 本 · 已启用 16 本');
  await expect(shelf(second).getByRole('checkbox', { name: '启用「' + name + '」' })).not.toBeChecked();
  await library(page).getByRole('button', { name: /返回书库/ }).click();
  await expect(shelf(page).getByRole('checkbox', { name: '启用「' + name + '」' })).not.toBeChecked();
  await library(page).locator('.wb-count').scrollIntoViewIfNeeded();
  await screenshot(page, info, '十七本书库');
  await second.reload();
  await openLibrary(second);
  await expect(shelf(second).locator('.wb-item')).toHaveCount(17);
  const old = shelf(second).getByRole('checkbox', { name: '启用「河港普通书 1」', exact: true });
  const next = shelf(second).getByRole('checkbox', { name: '启用「' + name + '」' });
  await old.click();
  await expect(old).not.toBeChecked();
  await next.click();
  await expect(next).toBeChecked();
  await expect(shelf(page).getByRole('checkbox', { name: '启用「' + name + '」' })).toBeChecked();
  await expect(shelf(page).getByRole('checkbox', { name: '启用「河港普通书 1」', exact: true })).not.toBeChecked();
  await second.close();
});

test('退出浏览器进程再打开同一独立配置，书籍和启用状态仍在 @ui-webkit', async ({ browser }, info) => {
  const profile = await mkdtemp(join(tmpdir(), 'worldbook-restart-'));
  const { baseURL, viewport, launchOptions, isMobile, hasTouch, deviceScaleFactor, userAgent } = info.project.use;
  const start = () => browser.browserType().launchPersistentContext(profile, {
    ...launchOptions, baseURL, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent,
  });
  const harness = '/src/tests/support/worldbook-harness.html';
  try {
    const first = await start();
    try {
      const page = await first.newPage();
      await page.goto(harness);
      const ordinary = ['甲港卷', '乙港卷', '丙港卷'];
      await files(page).setInputFiles(ordinary.map(name => jsonFile(name, objectBook(name))));
      await expect(shelf(page).getByRole('checkbox', { checked: true })).toHaveCount(3);
      const toggle = shelf(page).getByRole('checkbox', { name: '启用「乙港卷」' });
      await toggle.click();
      await expect(toggle).not.toBeChecked();
    } finally { await first.close(); }
    const reopened = await start();
    try {
      const page = await reopened.newPage();
      await page.goto(harness);
      await expect(shelf(page).locator('.wb-item')).toHaveCount(3);
      await expect(shelf(page).getByRole('checkbox', { name: '启用「甲港卷」' })).toBeChecked();
      await expect(shelf(page).getByRole('checkbox', { name: '启用「乙港卷」' })).not.toBeChecked();
      await expect(shelf(page).getByRole('checkbox', { name: '启用「丙港卷」' })).toBeChecked();
      await openBook(page, '乙港卷');
      await expect(library(page).locator('.wb-entry-preview')).toHaveText('乙港卷');
    } finally { await reopened.close(); }
  } finally { await rm(profile, { recursive: true, force: true }); }
});

test('搜索与分页保留条目，展开和保存各自独立 @ui-webkit', async ({ page }, info) => {
  const file = jsonFile('条目索引', {
    name: '河港条目索引', entries: [
      { uid: '__proto__', comment: '甲处航标', key: ['河港'], content: '甲原文' },
      { uid: 7, comment: '乙处航标', key: ['河港'], content: '乙原文' },
      ...Array.from({ length: 54 }, (_, i) => ({
        uid: 100 + i, comment: '检索条目 ' + (i + 1), key: ['街道 ' + (i + 1)], content: '附录 ' + (i + 1),
        ...(i === 1 ? { constant: true } : i === 53 ? { disable: true } : {}),
      })),
    ],
  });
  await page.goto('/');
  await openLibrary(page);
  await files(page).setInputFiles(file);
  const detail = library(page).getByRole('region', { name: '世界书「河港条目索引」' });
  const entries = detail.getByRole('list', { name: '条目', exact: true });
  await expect(entries.getByRole('listitem')).toHaveCount(50);
  await detail.getByRole('button', { name: '显示更多（还有 6 条）' }).click();
  await expect(entries.getByRole('listitem')).toHaveCount(56);
  await detail.getByRole('searchbox', { name: '搜索条目' }).fill('街道 54');
  await expect(entries.getByRole('listitem')).toHaveCount(1);
  await expect(entries).toContainText('检索条目 54');
  await detail.getByRole('searchbox', { name: '搜索条目' }).clear();
  const filters = detail.getByRole('group', { name: '筛选条目' });
  await filters.getByRole('button', { name: '已停用' }).click();
  await expect(entries.getByRole('listitem')).toHaveCount(1);
  await filters.getByRole('button', { name: '常驻' }).click();
  await expect(entries).toContainText('检索条目 2');
  await filters.getByRole('button', { name: '全部' }).click();
  const first = detail.getByRole('button', { name: '甲处航标', exact: true });
  const second = detail.getByRole('button', { name: '乙处航标', exact: true });
  await first.click();
  await second.click();
  for (const button of [first, second]) await expect(button).toHaveAttribute('aria-expanded', 'true');
  const findContent = (title: string) =>
    entries.getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) }).getByRole('textbox', { name: '内容', exact: true });
  await expect(findContent('甲处航标')).toHaveValue('甲原文');
  await expect(findContent('乙处航标')).toHaveValue('乙原文');
  await findContent('甲处航标').scrollIntoViewIfNeeded();
  await screenshot(page, info, '独立展开');
  await findContent('甲处航标').fill('甲单独保存');
  await findContent('乙处航标').fill('乙单独保存');
  await expect(detail.getByText('有 2 项修改未保存')).toBeVisible();
  await detail.getByRole('button', { name: '保存修改' }).click();
  await expect(detail.getByText('有 2 项修改未保存')).toHaveCount(0);
  await page.reload();
  await openLibrary(page);
  await openBook(page, '河港条目索引');
  await expect(entries).toContainText('甲单独保存');
  await expect(entries).toContainText('乙单独保存');
});
