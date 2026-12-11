import type { Page } from '@playwright/test';
import { expect, test } from './helpers/test';
import { closeWorkflowSheet, openGameTools } from './helpers/gameLayout';
import { chooseStoryPreset } from './helpers/storyPreset';
import fixture from './fixtures/peinture-game.json' with { type: 'json' };

async function seed(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: '设置', exact: true }).first().waitFor();
  await page.evaluate(async sample => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('heijinwangchao');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const tx = db.transaction(['saves', 'drafts'], 'readwrite');
      for (const { name, records } of sample.rows) for (const record of records) tx.objectStore(name).put(record);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
    localStorage.setItem('heijin.ai.v1', JSON.stringify(sample.config));
    localStorage.setItem(sample.settingsKey, JSON.stringify({ ...sample.settings,
      runtime: { ...sample.settings.runtime, streamStory: false },
      prompts: { ...sample.settings.prompts, actionOptions: false } }));
    sessionStorage.setItem('heijin.credential.v1:fixture-channel', 'fixture-only');
  }, fixture);
}

test('创世回廊可独立启用、保存文本槽并从工具交付中读取正文', { tag: '@core' }, async ({ page }) => {
  const requests: { header: boolean; action: boolean; tool: boolean; instruction: boolean }[] = [];
  await page.route('https://peinture.mock.invalid/**', async route => {
    // 生成前的可达性探测（GET /models）不参与预设请求断言。
    if (route.request().method() === 'GET') return route.fulfill({ json: { data: [] } });
    const body = route.request().postDataJSON() as {
      messages: { role: string; content: string }[];
      tools?: { function: { name: string; description?: string; parameters?: unknown } }[];
    };
    const delivery = body.tools?.find(row => row.function.name === 'output_everything_here');
    requests.push({
      header: body.messages.some(row => row.role === 'system' && row.content.includes('合成头部槽')),
      action: body.messages.some(row => row.role === 'user' && row.content.includes('合成用户槽')),
      tool: body.tools?.length === 1 && Boolean(delivery),
      instruction: Boolean(delivery?.function.description?.includes('已传入的完整对话消息')
        && !/read_everything_here|full_prompt/u.test(JSON.stringify(delivery.function))),
    });
    const content = '<scene_time>预设时间条</scene_time><now_plot>船靠岸了，林舟沿着石阶往上走。<action>预设选项</action></now_plot><summary>林舟上岸</summary><变量规划>[]</变量规划>';
    return route.fulfill({ json: { choices: [{ message: { content: null, tool_calls: [
      { id: 'delivery', type: 'function', function: { name: 'output_everything_here', arguments: JSON.stringify({ content }) } },
    ] }, finish_reason: 'tool_calls' }] } });
  });
  await seed(page);
  const openPresetSettings = async () => {
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await page.getByRole('button', { name: '文学预设', exact: true }).click();
  };
  await openPresetSettings();
  await chooseStoryPreset(page, 'creation-corridor-086');
  await Promise.all([page.waitForNavigation(), page.getByRole('button', { name: '保存预设并刷新' }).click()]);
  await openPresetSettings();
  await page.getByRole('button', { name: '创世回廊设置', exact: true }).click();
  const editor = page.getByRole('dialog', { name: '创世回廊设置', exact: true });
  await editor.getByRole('button', { name: '⚙ 创世回廊', exact: true }).click();
  await editor.getByRole('checkbox', { name: '工具调用反截断' }).check();
  await expect(editor.getByRole('combobox', { name: '工具调用方式' })).toHaveAccessibleDescription(/Anthropic 渠道始终由模型决定/u);
  await editor.getByRole('checkbox', { name: '启用头部文本插入' }).check();
  await editor.getByRole('combobox', { name: '头部文本槽位' }).selectOption('1');
  await editor.getByRole('textbox', { name: '头部文本槽内容' }).fill('合成头部槽');
  await editor.getByRole('combobox', { name: '用户输入文本槽位' }).selectOption('1');
  await editor.getByRole('textbox', { name: '用户输入文本槽内容' }).fill('合成用户槽');
  await editor.getByRole('button', { name: '保存调整' }).click();
  await expect(editor.getByRole('status')).toContainText('已保存');
  await page.goto('/#game/peinture-smoke');
  await page.reload();
  await openGameTools(page);
  await closeWorkflowSheet(page);
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
  const reading = page.locator('.story-entry.latest .story-reading');
  await expect(reading).toContainText('船靠岸了');
  await expect(reading).not.toContainText(/预设时间条|预设选项/);
  expect(requests).toEqual([{ header: true, action: true, tool: true, instruction: true }]);
});
