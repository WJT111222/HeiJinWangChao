import type { Page } from '@playwright/test';
import { openSettings, openWorldArchive, waitForCommittedTurn } from './helpers/gameLayout';
import { replyToModelProbe } from './helpers/modelProbe';
import { seedPartnerAlbum } from './helpers/partnerAlbum';
import { state } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

async function diary(page: Page) {
  await openWorldArchive(page);
  await page.getByRole('button', { name: '伴侣', exact: true }).click();
  const panel = page.getByRole('dialog', { name: '伴侣档案', exact: true });
  await panel.getByRole('button', { name: '伴侣日记', exact: true }).click();
  return panel;
}

const weatherText = '雨停了，江面起了一层薄雾。';

async function stageWeatherEdit(page: Page) {
  await openSettings(page);
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await settings.getByRole('button', { name: '变量管理', exact: true }).click();
  await settings.getByRole('button', { name: '路径修订' }).click();
  await settings.getByLabel('变量路径').fill('/weatherText');
  await settings.getByLabel('变量值（JSON）').fill(JSON.stringify(weatherText));
  await settings.getByRole('button', { name: '加入待保存修改' }).click();
  await expect(settings.getByLabel('修改差异')).toContainText(weatherText);
  return async () => {
    await settings.getByRole('button', { name: '保存变量修改' }).click();
    await expect(settings.getByRole('status').filter({ hasText: '已保存' })).toBeVisible();
  };
}

test('编辑变量期间日记完成归档，保存与刷新后保留玩家修改和完整日记', async ({ page }) => {
  const body = '  今天终于接好了桥边的那道裂口。\n\n　　远处响起了轮渡的汽笛。  \n';
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const models: string[] = [];
  await page.route('https://system-flow.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    models.push(route.request().postDataJSON().model);
    await pending;
    await route.fulfill({ json: { choices: [{ message: { content: body }, finish_reason: 'stop' }] } });
  });
  const before = await seedPartnerAlbum(page);
  const panel = await diary(page);
  try {
    await panel.getByRole('button', { name: '手动生成日记' }).click();
    await expect.poll(() => models).toEqual(['diary']);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    const save = await stageWeatherEdit(page);
    expect((await state(page)).pureLove!.diaries).toEqual(before.pureLove!.diaries);
    release();
    await expect.poll(async () => (await state(page)).pureLove!.diaries.at(-1)?.body).toBe(body);
    const archived = await state(page);
    expect(archived.weatherText).toBe(before.weatherText);
    expect(archived.pureLove!.diaries.slice(0, -1)).toEqual(before.pureLove!.diaries);
    expect(archived.pureLove!.diaries.at(-1)).toMatchObject({
      body, segmentId: before.pureLove!.activeSegmentId, turnId: before.journal.at(-1)!.turnId,
    });
    await save();
    await page.reload();
    await waitForCommittedTurn(page, before.turnNumber);
    const saved = await state(page);
    expect(saved.weatherText).toBe(weatherText);
    expect(saved.pureLove).toEqual(archived.pureLove);
    expect(models).toEqual(['diary']);
  } finally { release(); }
});

test('编辑变量期间另一标签关闭自动写作，保存与刷新后保留新开关和原日记', async ({ page, context }) => {
  const before = await seedPartnerAlbum(page);
  const models: string[] = [];
  await context.route('https://system-flow.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    models.push(route.request().postDataJSON().model);
    await route.abort();
  });
  const other = await context.newPage();
  try {
    await other.goto(page.url());
    await waitForCommittedTurn(other, before.turnNumber);
    const toggle = (await diary(other)).getByRole('checkbox', { name: '自动写日记' });
    await expect(toggle).toBeChecked();
    const save = await stageWeatherEdit(page);
    await toggle.uncheck();
    await expect.poll(async () => (await state(page)).pureLove!.autoDiary).toBe(false);
    await save();
    await page.reload();
    await waitForCommittedTurn(page, before.turnNumber);
    const saved = await state(page);
    expect(saved.weatherText).toBe(weatherText);
    expect(saved.pureLove).toEqual({ ...before.pureLove, autoDiary: false });
    await expect((await diary(page)).getByRole('checkbox', { name: '自动写日记' })).not.toBeChecked();
    expect(models).toEqual([]);
  } finally { await other.close(); }
});
