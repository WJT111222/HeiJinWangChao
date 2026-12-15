import { expect, test } from './helpers/test';
import { generateLiteraryOpening, seedLiteraryGame } from './helpers/literaryGame';
import { replyToModelProbe } from './helpers/modelProbe';
import type { PresetRegistration } from '../src/presets/registrations';

test('普通文学预设仅注册资源即可自由编辑、持久化、组装请求并恢复默认', async ({ page }, info) => {
  test.slow();
  const definition: PresetRegistration['definition'] = {
    id: 'lantern-' + crypto.randomUUID(), title: '灯下手记', author: '测试作者', version: '1.0', lockedOff: [],
  };
  const prompts = [
    { identifier: 'heading', name: '开篇', role: 'system', content: '手记：原稿开头' },
    { identifier: 'aside', name: '旁白', role: 'assistant', content: '手记：原稿旁白' },
    { identifier: 'note', name: '附注', role: 'user', content: '手记：附注' },
    { identifier: 'chatHistory', name: '历史', role: 'system', content: '手记：被历史替换的占位文本' },
  ];
  const order = prompts.map(({ identifier }) => ({ identifier, enabled: identifier !== 'note' }));
  const raw = JSON.stringify({ prompts, prompt_order: [{ character_id: 100001, order }] });
  // Add only the same two fields a regular preset supplies, before the app reads its registry.
  await page.route('**/src/presets/registrations.ts*', async route => {
    const response = await route.fetch();
    const addition = { definition, raw };
    await route.fulfill({ response, body: (await response.text()) +
      '\n{ const fixture = ' + JSON.stringify(addition) +
      '; registrations.push({definition: fixture.definition, read: async () => fixture.raw}); }' });
  });
  await seedLiteraryGame(page);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const settings = async () => {
    await button('设置').first().click();
    await button('文学预设').click();
  };
  await settings();
  const card = page.getByRole('radio', { name: definition.title, exact: true });
  await card.click();
  await expect(card).toContainText(definition.author);
  await expect(button('编辑词条')).toBeDisabled();
  await Promise.all([page.waitForNavigation(), button('保存预设并刷新').click()]);

  const panel = page.locator('.literary-entries');
  const rows = panel.locator('.literary-row');
  const entry = (id: string) => panel.locator('[data-entry="' + id + '"]');
  const screenshot = async (name: string) => {
    if (process.env.ENTRY_SCREENSHOTS)
      await page.screenshot({ scale: 'css', path: process.env.ENTRY_SCREENSHOTS + '/' + name + '-' + info.project.name + '.png' });
  };
  const open = async (capture = false) => {
    await settings();
    await expect(card).toBeChecked();
    if (capture) {
      await button('编辑词条').evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await button('编辑词条').click({ trial: true });
      await screenshot('registered-card');
    }
    await button('编辑词条').click();
    await expect(rows.first()).toBeVisible();
  };
  const save = async () => {
    await button('保存调整').click();
    await expect(page.getByRole('status').filter({ hasText: '已保存' })).toBeVisible();
  };
  const snapshot = () => rows.evaluateAll(items => items.map(item => ({
    id: item.getAttribute('data-entry'), label: item.querySelector('.literary-name')?.textContent,
    enabled: item.querySelector('input')?.checked,
  })));
  const text = panel.getByLabel('词条内容');
  await open(true);
  const original = await snapshot();
  expect(original.map(({ id, enabled }) => ({ identifier: id, enabled }))).toEqual(order);
  await entry('heading').locator('.literary-name').click();
  await panel.getByLabel('词条名称').fill('灯下开篇');
  await text.fill('手记：{{user}}推门');
  await entry('heading').getByLabel('在下方插入').click();
  await panel.getByLabel('词条名称').fill('雨夜');
  await panel.getByLabel('消息角色').selectOption('assistant');
  await text.fill('手记：雨声渐近');
  await panel.getByLabel('移动至').selectOption('0');
  await entry('aside').locator('.literary-name').click();
  await button('删除词条').click();
  await entry('note').getByRole('checkbox').check();
  await entry('chatHistory').locator('.literary-name').click();
  const prefix = panel.getByLabel('动态资料前的附加内容');
  await expect(prefix).toHaveValue('');
  await prefix.fill('手记：{{user}}的回忆');
  await button('＋ 末尾插入').click();
  await text.fill('手记：临时稿');
  await button('删除词条').click();
  const changed = await snapshot();
  expect(changed.map(row => row.id)).toEqual([expect.stringMatching(/^custom-/), 'heading', 'note', 'chatHistory']);
  await save();
  await page.reload();
  await open();
  expect(await snapshot()).toEqual(changed);
  await expect(entry('heading')).toContainText('灯下开篇');
  await expect(rows.first()).toContainText('雨夜');
  await rows.first().locator('.literary-name').click();
  await expect(text).toHaveValue('手记：雨声渐近');
  await expect(panel.getByLabel('消息角色')).toHaveValue('assistant');
  expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await screenshot('registered');

  const requests: { role: string; content: string }[][] = [];
  await page.route('https://peinture.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    requests.push(route.request().postDataJSON().messages);
    const content = '<正文>林舟站在灯下。</正文><短期记忆>林舟到达</短期记忆><变量规划>[]</变量规划>';
    await route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
  });
  const generate = async () => {
    const index = requests.length;
    await generateLiteraryOpening(page);
    await expect.poll(() => requests.length).toBe(index + 1);
    return requests[index].filter(message => message.content.includes('手记：'));
  };
  expect(await generate()).toEqual([
    { role: 'assistant', content: '手记：雨声渐近' },
    { role: 'system', content: '手记：林舟推门' },
    { role: 'user', content: '手记：附注' },
    { role: 'system', content: '手记：林舟的回忆' },
  ]);
  await seedLiteraryGame(page);
  await open();
  await button('恢复默认词条').click();
  expect(await snapshot()).toEqual(original);
  await save();
  await page.reload();
  await open();
  expect(await snapshot()).toEqual(original);
  await entry('heading').locator('.literary-name').click();
  await expect(text).toHaveValue('手记：原稿开头');
  await entry('chatHistory').locator('.literary-name').click();
  await expect(prefix).toHaveValue('');
  expect(await generate()).toEqual([
    { role: 'system', content: '手记：原稿开头' },
    { role: 'assistant', content: '手记：原稿旁白' },
  ]);
});
