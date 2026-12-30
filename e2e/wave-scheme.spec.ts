import type { Page } from '@playwright/test';
import { expect, test } from './helpers/test';
import { chooseStoryPreset } from './helpers/storyPreset';

const key = 'heijin.story-presets.v1';
const slow = 'wave-pace-slow';
const fast = 'wave-pace-fast';
const format = { format: 'wave-console-scheme', version: 1, family: 'wave-1103-dame' };
const file = (scheme: unknown) => ({
  name: '方案.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(scheme)),
});

async function open(page: Page) {
  await page.getByRole('button', { name: '设置', exact: true }).first().click();
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await settings.getByRole('button', { name: '文学预设', exact: true }).click();
  await settings.getByRole('button', { name: '王朝预设设置' }).click();
  const panel = page.getByRole('dialog', { name: '王朝预设设置' });
  await panel.getByRole('navigation').getByText('我的方案', { exact: true }).click();
  return { settings, panel, input: panel.getByLabel('导入方案 JSON'),
    consent: panel.getByRole('checkbox', { name: /同时导入共有正文/u }),
    apply: panel.getByRole('button', { name: '载入编辑区' }),
    save: panel.getByRole('button', { name: '保存调整' }) };
}

for (const [from, to] of [['1203', '1228'], ['1228', '1203']]) {
  async function seed(page: Page) {
    const source = 'peinture-' + from, target = 'peinture-' + to;
    const localKey = 'heijin.peinture-' + to + '.schemes';
    const scheme = { ...format, name: '跨版',
      layout: { presetId: source, version: from + '-heijin.1', entries: {} },
      prompts: [{ id: slow, enabled: false, content: '源慢' }, { id: fast, enabled: true, content: '源快' }],
    };
    const original = { version: from + '-heijin.1', entries: { [slow]: { content: '原版编辑' } }, scripts: {} };
    const local = { version: to + '-heijin.1', scripts: {}, entries: {
      [slow]: { name: '本地慢', content: '目标慢', enabled: true }, [fast]: { content: '目标快', enabled: false },
    } };
    const initial = { enabled: true, selected: target, packages: { [source]: original, [target]: local } };
    await page.addInitScript(data => {
      if (localStorage.getItem(data.key)) return;
      localStorage.setItem(data.key, JSON.stringify(data.initial));
      localStorage.setItem(data.localKey, JSON.stringify([data.scheme]));
    }, { key, localKey, initial, scheme });
    const requests: string[] = [];
    page.on('request', req => { if (req.method() === 'POST') requests.push(req.url()); });
    const read = () => page.evaluate(k => JSON.parse(localStorage.getItem(k)!), key);
    await page.goto('/');
    return { ...await open(page), source, target, scheme, initial, requests, read, localKey, original };
  }

  test('R1 方案 · ' + from + ' → ' + to + ' 预览、取消、失败、重选与切版重置授权', async ({ page }) => {
    const { panel, settings, input, consent, apply, save, source, target, scheme, initial, requests, read, localKey } = await seed(page);
    await input.setInputFiles(file(scheme));
    await expect(panel).toContainText('来源 ' + source);
    await expect(panel).toContainText('目标 我即浪潮 · ' + to);
    await expect(consent).not.toBeChecked();
    await expect(panel).toContainText('覆盖 2 项，含关闭项');
    await panel.getByText('查看勾选后会覆盖的正文').click();
    await expect(panel.locator('details li')).toHaveCount(2);
    await expect(panel.locator('details')).toContainText('本地慢');
    await consent.check();
    await input.setInputFiles(file(scheme));
    await expect(consent).not.toBeChecked();
    await consent.check();
    await panel.getByRole('button', { name: '调用', exact: true }).click();
    await expect(consent).not.toBeChecked();
    await panel.getByRole('button', { name: '取消', exact: true }).click();
    await expect(apply).toHaveCount(0);
    await input.setInputFiles(file({}));
    await expect(panel).toContainText('浪潮方案格式、名称或条目无效');
    await expect(save).toBeDisabled();
    expect(await read()).toEqual(initial);
    await panel.getByRole('button', { name: '调用', exact: true }).click();
    await expect(consent).not.toBeChecked();
    await consent.check();
    await panel.getByRole('button', { name: '关闭预设设置' }).click();
    await chooseStoryPreset(settings, source);
    await Promise.all([page.waitForNavigation(), settings.getByRole('button', { name: '保存预设并刷新' }).click()]);
    await open(page);
    await input.setInputFiles(file({ ...scheme, layout: { ...scheme.layout, presetId: target, version: to + '-heijin.1' } }));
    await expect(consent).not.toBeChecked();
    expect(await page.evaluate(k => JSON.parse(localStorage.getItem(k)!), localKey)).toEqual([scheme]);
    expect(requests).toEqual([]);
  });

  for (const include of [false, true]) test('R1 方案 · ' + from + ' → ' + to +
    (include ? ' 主动导入共有正文' : ' 默认只导入开关'), async ({ page }) => {
    const { panel, settings, input, consent, apply, save, source, target, scheme, initial, requests, read, localKey, original } = await seed(page);
    await input.setInputFiles(file(scheme));
    await expect(consent).not.toBeChecked();
    if (include) await consent.check();
    await apply.click();
    await expect(panel).toContainText(include ? '已载入共有正文' : '已保留当前正文');
    expect(await read()).toEqual(initial);
    await save.click();
    await expect(panel.getByText('已保存，下次生成生效。')).toBeVisible();
    const expected = {
      [slow]: { name: '本地慢', enabled: false, content: include ? '源慢' : '目标慢' },
      [fast]: { enabled: true, content: include ? '源快' : '目标快' },
    };
    await page.reload();
    await open(page);
    expect((await read()).packages[target].entries).toMatchObject(expected);
    await panel.getByRole('button', { name: '调用', exact: true }).click();
    await expect(consent).not.toBeChecked();
    await panel.getByRole('button', { name: '关闭预设设置' }).click();
    await chooseStoryPreset(settings, source);
    await Promise.all([page.waitForNavigation(), settings.getByRole('button', { name: '保存预设并刷新' }).click()]);
    await expect(page.getByRole('button', { name: '设置', exact: true }).first()).toBeVisible();
    expect(await read()).toMatchObject({ selected: source, packages: { [source]: original, [target]: { entries: expected } } });
    expect(await page.evaluate(k => JSON.parse(localStorage.getItem(k)!), localKey)).toEqual([scheme]);
    expect(requests).toEqual([]);
  });
}

test('R1 方案 · 1228 旧方案冲突说明生效项，原始记录保持不变', async ({ page }) => {
  const storageKey = 'heijin.peinture-1228.schemes';
  const scheme = { ...format, name: '未标版本',
    prompts: ['wave-style-stream-of-consciousness', 'wave-style-old-europe']
      .map(id => ({ id, enabled: true, content: id })) };
  await page.addInitScript(data => {
    localStorage.setItem(data.key, JSON.stringify({ enabled: true, selected: 'peinture-1228', packages: {} }));
    localStorage.setItem(data.storageKey, JSON.stringify([data.scheme]));
  }, { key, storageKey, scheme });
  await page.goto('/');
  const { panel, consent, apply } = await open(page);
  await panel.getByRole('button', { name: '调用', exact: true }).click();
  await expect(panel).toContainText('来源 版本未知');
  await expect(consent).not.toBeChecked();
  await apply.click();
  await expect(panel.getByRole('status')).toContainText(/按方案顺序取最后一项.*旧日欧陆/u);
  expect(await page.evaluate(k => JSON.parse(localStorage.getItem(k)!), storageKey)).toEqual([scheme]);
  expect(await page.evaluate(k => JSON.parse(localStorage.getItem(k)!).packages, key)).toEqual({});
});
