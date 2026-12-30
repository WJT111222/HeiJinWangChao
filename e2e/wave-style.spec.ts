import type { Page } from '@playwright/test';
import { expect, test } from './helpers/test';
import { generateLiteraryOpening, seedLiteraryGame } from './helpers/literaryGame';
import { replyToModelProbe } from './helpers/modelProbe';

const stream = 'wave-style-stream-of-consciousness';
const europe = 'wave-style-old-europe';
const west = 'wave-style-contemporary-west';
const first = 'wave-person-first';
const blackbox = 'wave-mind-blackbox';
const conflicts = ['wave-person-third', 'wave-mind-inline', 'wave-dialogue-only'];

async function openEditor(page: Page, withGame = false) {
  // Give each style its own synthetic marker in this browser's overrides only.
  await page.addInitScript(styles => {
    const key = 'heijin.story-presets.v1';
    if (localStorage.getItem(key)) return;
    const selected = 'peinture-1228';
    const entries = Object.fromEntries(styles.map((id, i) => [id, { content: 'WAVE_R1_STYLE_' + i }]));
    const packages = { [selected]: { version: '1228-heijin.1', entries, scripts: {} } };
    localStorage.setItem(key, JSON.stringify({ enabled: true, selected, packages }));
  }, [stream, europe, west]);
  if (withGame) await seedLiteraryGame(page);
  else await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).first().click();
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await settings.getByRole('button', { name: '文学预设', exact: true }).click();
  await settings.getByRole('button', { name: '王朝预设设置' }).click();
  const panel = page.getByRole('dialog', { name: '王朝预设设置' });
  const section = (name: string) => panel.getByRole('navigation').getByText(name, { exact: true }).click();
  const option = (id: string) => panel.locator('button[value="' + id + '"]');
  const row = (id: string) => panel.locator('[data-entry="' + id + '"]');
  const checkbox = (id: string) => row(id).getByRole('checkbox');
  return { panel, section, option, row, checkbox };
}

test('R1 文风 · 1228 单选顺序、意识流联动及取消解锁', async ({ page }) => {
  const { panel, section, option } = await openEditor(page);
  await section('篇幅与文风');
  const styles = panel.getByRole('group', { name: '文风', exact: true });
  const none = styles.getByRole('button', { name: '不指定' });
  expect(await styles.locator('button[value]').evaluateAll(items => items.map(el => el.getAttribute('value')))).toEqual([
    'light-novel', 'japanese-fantasy', 'chinese-campus', 'classical-vernacular', 'xianxia', 'xianzi',
    'urban', 'rural', 'western', 'old-europe', 'contemporary-west', 'wuxia', 'essay', 'adaptive',
    'sensual', 'ear-whisper', 'custom', 'stream-of-consciousness',
  ].map(name => 'wave-style-' + name));
  await none.click();
  await section('互动与视角');
  for (const id of conflicts) await option(id).click();
  await section('篇幅与文风');
  await option(stream).click();
  await section('互动与视角');
  for (const id of [first, blackbox]) await expect(option(id)).toHaveAttribute('aria-pressed', 'true');
  for (const id of conflicts) {
    await expect(option(id)).toHaveAttribute('aria-pressed', 'false');
    await expect(option(id)).toBeDisabled();
  }
  await section('篇幅与文风');
  await none.click();
  await expect(none).toHaveAttribute('aria-pressed', 'true');
  await section('互动与视角');
  for (const id of conflicts) await expect(option(id)).toBeEnabled();
  await section('原版其他条目');
  await expect(panel.locator('input[value^="wave-style-"]')).toHaveCount(0);
});

test('R1 文风 · 1228 词条与菜单互斥，切换后解除联动锁定', async ({ page }) => {
  const { section, option, checkbox } = await openEditor(page);
  await section('篇幅与文风');
  await option(stream).click();
  await option(europe).click();
  await section('词条与排序');
  await expect(checkbox(stream)).not.toBeChecked();
  await expect(checkbox(europe)).toBeChecked();
  await checkbox(stream).check();
  await expect(checkbox(europe)).not.toBeChecked();
  for (const id of conflicts) await expect(checkbox(id)).toBeDisabled();
  await checkbox(west).check();
  await expect(checkbox(stream)).not.toBeChecked();
  for (const id of conflicts) await expect(checkbox(id)).toBeEnabled();
  await section('篇幅与文风');
  await expect(option(west)).toHaveAttribute('aria-pressed', 'true');
});

test('R1 文风 · 1228 切换后实际出站仅保留新文风', async ({ page }) => {
  const { panel, section, option } = await openEditor(page, true);
  await section('篇幅与文风');
  await option(stream).click();
  await option(west).click();
  await panel.getByRole('button', { name: '保存调整' }).click();
  await expect(panel.getByRole('status')).toContainText('已保存');

  const markers: string[][] = [];
  await page.route('https://peinture.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    markers.push(route.request().postData()?.match(/WAVE_R1_STYLE_\d+/g) ?? []);
    const content = '<正文>渡船靠岸。</正文><短期记忆>靠岸</短期记忆><变量规划>[]</变量规划>';
    await route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
  });
  await generateLiteraryOpening(page);
  await expect.poll(() => markers).toEqual([['WAVE_R1_STYLE_2']]);
});

test('R1 文风 · 1228 删除联动词条后明确提示，保留当前编辑且不部分切换', async ({ page }) => {
  const { panel, section, option, row, checkbox } = await openEditor(page);
  await section('篇幅与文风');
  await option(europe).click();
  await section('词条与排序');
  await checkbox('wave-person-third').check();
  await row(europe).locator('.literary-name').click();
  await row(europe).getByLabel('词条名称').fill('保留我的校样');
  await row(blackbox).locator('.literary-name').click();
  await row(blackbox).getByRole('button', { name: '删除词条' }).click();
  await section('篇幅与文风');
  await option(stream).click();
  await expect(panel.getByRole('alert')).toContainText(/意识流.*黑箱心声.*已删除/);
  await expect(option(europe)).toHaveAttribute('aria-pressed', 'true');
  await section('词条与排序');
  await expect(row(blackbox)).toHaveCount(0);
  await expect(row(europe).locator('.literary-name')).toContainText('保留我的校样');
  await expect(checkbox(stream)).not.toBeChecked();
  await expect(checkbox('wave-person-third')).toBeChecked();
  await expect(checkbox(first)).not.toBeChecked();
});
