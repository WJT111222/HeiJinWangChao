import { expect, test } from './helpers/test';
import type { Page } from '@playwright/test';
import { defaultSettings } from '../src/ui/settings/model';

const settingsKey = 'heijin.settings.v1';
const difficulty = (page: Page, name: string) =>
  page.getByRole('radiogroup', { name: '剧情难度', exact: true }).getByRole('radio', { name, exact: true });
const savedDifficulty = (page: Page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}').prompts?.difficulty ?? null, settingsKey);

async function start(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await expect(page.getByRole('heading', { name: '玩法', exact: true })).toBeVisible();
}

async function finishProfile(page: Page) {
  const next = page.getByRole('button', { name: /下一步/ });
  await next.click();
  await next.click();
  await page.getByLabel('姓名', { exact: true }).fill('林舟');
  await page.getByLabel('年龄', { exact: true }).fill('30');
  await page.getByRole('radio', { name: '女性', exact: true }).check();
  await page.getByRole('button', { name: '跳过背景，继续' }).click();
  await page.getByRole('button', { name: '专业与公共服务', exact: true }).click();
  await page.getByRole('radio', { name: /^教师/ }).check();
  await next.click();
  await page.getByRole('button', { name: '跳过同伴，继续' }).click();
  await expect(page.getByRole('heading', { name: '确认与开局', exact: true })).toBeVisible();
}

test('玩法页的难度随草稿恢复，设置更新及玩家最后一次选择在确认建档时生效', async ({ page, context }) => {
  await start(page);
  await expect(difficulty(page, '标准')).toBeChecked();
  const original = await savedDifficulty(page);
  await difficulty(page, '宽松').check();
  await page.reload();
  await expect(difficulty(page, '宽松')).toBeChecked();
  expect(await savedDifficulty(page)).toBe(original);
  await finishProfile(page);

  // 在确认页收到其他标签的设置更新，旧的草稿选择随即失效。
  const other = await context.newPage();
  await other.goto('/');
  await other.evaluate(([key, raw]) => {
    const settings = JSON.parse(localStorage.getItem(key) || raw);
    settings.prompts.difficulty = 'hardcore';
    localStorage.setItem(key, JSON.stringify(settings));
  }, [settingsKey, JSON.stringify(defaultSettings())] as const);
  await other.close();
  await expect(page.locator('.creation-review')).toContainText('硬核');
  await page.getByRole('button', { name: '修改玩法' }).click();
  await expect(difficulty(page, '硬核')).toBeChecked();
  await difficulty(page, '宽松').check();
  await page.getByRole('button', { name: '返回确认' }).click();
  expect(await savedDifficulty(page)).toBe('hardcore');
  await page.getByRole('button', { name: '确认并创建存档', exact: true }).click();
  await expect.poll(() => savedDifficulty(page)).toBe('relaxed');
});

test('从未选过难度时玩法页默认标准，确认创建写入设置', async ({ page }) => {
  await start(page);
  await expect(difficulty(page, '标准')).toBeChecked();
  await finishProfile(page);
  await page.getByRole('button', { name: '确认并创建存档', exact: true }).click();
  await expect.poll(() => savedDifficulty(page)).toBe('standard');
});
