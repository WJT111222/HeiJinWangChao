import type { Page } from '@playwright/test';
import { expect, test } from './helpers/test';

const key = 'heijin.settings.v1';
const stored = (page: Page) => page.evaluate(k => localStorage.getItem(k), key);

async function appearance(page: Page) {
  await page.getByRole('button', { name: '设置', exact: true }).first().click();
  const panel = page.getByRole('dialog', { name: '设置', exact: true });
  await panel.getByRole('button', { name: '外观与提示音', exact: true }).click();
  return panel;
}

test('旧偏好只读启动，即时保存合并尚未通知页面的字段，刷新和重开后保持', async ({ page, context, isMobile }) => {
  const legacy = JSON.stringify({
    version: 1,
    prompts: { perspective: 'first', style: 'general', minNarrativeChars: 1500,
      noControl: true, naturalProse: true, actionOptions: false, realWorld: true },
    memory: { immediateWindowSize: 12, automaticMaintenance: false },
    runtime: { useVariableStage: false, useWorldStage: true, timeoutSeconds: 180, streamVariables: true },
    display: { appearance: 'night', readingSize: 'small', readingSpacing: 'compact', readingMargin: 'narrow' },
    theater: { length: 'short' },
  });
  await page.addInitScript(({ key, legacy }) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, legacy);
  }, { key, legacy });
  await page.goto('/');
  const panel = await appearance(page);
  await expect(panel.getByRole('radio', { name: /^夜间/ })).toBeChecked();
  expect(await stored(page)).toBe(legacy);

  // A same-window write emits no storage event. Saving just the theme must re-read both sections.
  await page.evaluate(k => {
    const data = JSON.parse(localStorage.getItem(k)!);
    data.display.weatherEffects = false;
    data.runtime.timeoutSeconds = 210;
    localStorage.setItem(k, JSON.stringify(data));
  }, key);
  await panel.getByRole('radio', { name: /^日间/ }).check();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'day');
  await expect(panel.getByRole('checkbox', { name: '天气动效' })).not.toBeChecked();
  const reading = panel.getByRole('region', { name: '手机阅读排版' });
  if (isMobile) {
    for (const [group, name] of [['正文字号', '特大'], ['正文行距', '宽松'], ['左右留白', '宽']]) {
      await reading.getByRole('group', { name: group }).getByRole('button', { name, exact: true }).click();
    }
  } else await expect(reading).toHaveCount(0);
  const saved = await stored(page);
  expect(JSON.parse(saved!)).toMatchObject({
    runtime: { timeoutSeconds: 210, useEntityStage: false, streamEntities: true },
    memory: { summaries: { short: { automatic: false }, medium: { automatic: false }, npc: { automatic: false } } },
    theater: { length: 'custom', customChars: 1500 },
    display: { appearance: 'day', weatherEffects: false, readingSize: isMobile ? 'larger' : 'small',
      readingSpacing: isMobile ? 'loose' : 'compact', readingMargin: isMobile ? 'wide' : 'narrow' },
  });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'day');
  expect(await stored(page)).toBe(saved);
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto('/');
  const restored = await appearance(reopened);
  await expect(restored.getByRole('radio', { name: /^日间/ })).toBeChecked();
  await expect(restored.getByRole('checkbox', { name: '天气动效' })).not.toBeChecked();
  if (isMobile) {
    const sample = restored.getByRole('region', { name: '手机阅读排版' });
    await expect(sample).toHaveAttribute('data-reading-size', 'larger');
    await expect(sample).toHaveAttribute('data-reading-spacing', 'loose');
    await expect(sample).toHaveAttribute('data-reading-margin', 'wide');
  }
  expect(await stored(reopened)).toBe(saved);
});

test('即时写入失败时两个标签仍保留原外观，玩家再次点选成功后才同步', async ({ page, context }) => {
  const peer = await context.newPage();
  await Promise.all([page.goto('/'), peer.goto('/')]);
  const panel = await appearance(page);
  const day = panel.getByRole('radio', { name: /^日间/ });
  expect(await stored(page)).toBeNull();
  await page.evaluate(k => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === k) {
        Storage.prototype.setItem = original;
        throw new DOMException('模拟配额不足', 'QuotaExceededError');
      }
      original.call(this, name, value);
    };
  }, key);
  await day.click();
  await expect(panel.getByText('外观保存失败，请检查浏览器存储权限后重试。')).toBeVisible();
  await expect(panel.getByRole('radio', { name: /^夜间/ })).toBeChecked();
  for (const tab of [page, peer]) await expect(tab.locator('html')).toHaveAttribute('data-appearance', 'night');
  expect(await stored(page)).toBeNull();
  await day.check();
  await expect(peer.locator('html')).toHaveAttribute('data-appearance', 'day');
  expect(JSON.parse((await stored(page))!).display.appearance).toBe('day');
});

test('损坏的本地设置启动时保留原数据，点选外观不会覆盖损坏文档', async ({ page }) => {
  await page.addInitScript(k => localStorage.setItem(k, '{'), key);
  await page.goto('/');
  await expect(page.getByText('本地设置无法读取，当前使用默认偏好；原数据未被覆盖。')).toBeVisible();
  expect(await stored(page)).toBe('{');
  await page.getByRole('button', { name: '关闭提示', exact: true }).click();
  const panel = await appearance(page);
  await panel.getByRole('radio', { name: /^日间/ }).click();
  await expect(panel.getByText('外观保存失败，请检查浏览器存储权限后重试。')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'night');
  expect(await stored(page)).toBe('{');
});
