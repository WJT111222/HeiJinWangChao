import { expect, test } from './helpers/test';
import { seedLiteraryGame } from './helpers/literaryGame';
import { openGameTools, closeWorkflowSheet } from './helpers/gameLayout';
import { replyToModelProbe } from './helpers/modelProbe';

const presets = {
  'peinture-1118': '王朝预设设置', 'peinture-1124': '王朝预设设置', 'peinture-1203': '王朝预设设置',
  meowssiah: '神域控制台', 'meowssiah-219': '神域控制台',
  'huluhulu-120': '呼噜呼噜设置', 'creation-corridor-086': '创世回廊设置',
};
for (const [id, editor] of Object.entries(presets)) {
  test(id + ' 编辑、插入、排序、删除、跨刷新请求与恢复', async ({ page }, info) => {
    // Two full editor sessions plus a real opening draft on a separate page load.
    test.slow();
    await page.addInitScript(selected => {
      const key = 'heijin.story-presets.v1';
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ selected, enabled: true, packages: {} }));
    }, id);
    await seedLiteraryGame(page);
    const panel = page.locator('.literary-entries');
    const rows = panel.locator('.literary-row');
    const open = async () => {
      await page.getByRole('button', { name: '设置', exact: true }).click();
      await page.getByRole('button', { name: '文学预设', exact: true }).click();
      await page.getByRole('button', { name: editor, exact: true }).click();
      await page.getByRole('button', { name: '词条与排序', exact: true }).click();
      await expect(rows.first()).toBeVisible();
    };
    const save = async () => {
      await page.getByRole('button', { name: /^(保存调整|保存文学配置)$/ }).click();
      await expect(page.getByRole('status').filter({ hasText: '已保存' })).toBeVisible();
    };
    const snapshot = () => rows.evaluateAll(items => items.map(item => ({
      id: item.getAttribute('data-entry'), name: item.querySelector('.literary-name')?.textContent,
      enabled: item.querySelector('input')?.checked,
    })));
    await open();
    const before = await snapshot();
    const first = rows.first();
    const original = first.locator('.literary-name');
    await original.click();
    const text = panel.getByLabel('词条内容');
    const shipped = await text.inputValue();
    await panel.getByLabel('词条名称').fill('叙述视角');
    await text.fill('镜头落在街角。');
    await first.getByRole('checkbox').uncheck();
    await first.getByRole('checkbox').check();
    await first.getByLabel('在下方插入').click();
    await panel.getByLabel('词条名称').fill('雨夜氛围');
    await text.fill('雨声跟着{{user}}走进小巷。');
    await panel.getByLabel('消息角色').selectOption('user');
    await panel.getByLabel('移动至').selectOption('0');
    await first.getByLabel('下移').click();
    await rows.nth(1).getByLabel('上移').click();
    await expect(original).toContainText('雨夜氛围');
    await first.getByLabel('在下方插入').click();
    await text.fill('临时词条不应发送');
    await panel.getByText('删除词条').click();
    const deleted = before.findIndex((row, i) => i > 0 && !row.enabled);
    await rows.nth(deleted + 1).locator('.literary-name').click();
    await panel.getByText('删除词条').click();
    if (id.startsWith('peinture-') || id.startsWith('meowssiah')) {
      const wave = id.startsWith('peinture-');
      const editor = page.locator(wave ? '.peinture-panel' : '.oracle-console');
      const section = (name: string) => editor.getByRole('button', { name, exact: true });
      const saved = await snapshot();
      await section('我的方案').click();
      await editor.getByLabel('方案名称').fill('雨夜校样');
      await section(wave ? '保存当前方案' : '另存方案').click();
      await expect(editor.getByRole('status').filter({ hasText: /已保存方案|方案已保存/ })).toBeVisible();
      await section('词条与排序').click();
      await panel.getByText('恢复默认词条').click();
      expect(await snapshot()).toEqual(before);
      await section('我的方案').click();
      if (wave) {
        await section('调用').click();
        await section('载入编辑区').click();
      } else await section('雨夜校样').click();
      await section('词条与排序').click();
      expect(await snapshot()).toEqual(saved);
    }
    if (id === 'huluhulu-120') {
      const guard = panel.locator('[data-entry="slot-guard"]');
      await expect(guard).toContainText('历史深度 2');
      await guard.getByLabel('上移').click();
      await expect(guard).not.toContainText('历史深度');
      await expect(panel.locator('[data-entry="closing-lock"]')).toContainText('历史深度 1');
    }
    await save();
    const sent: string[] = [];
    await page.route('https://peinture.mock.invalid/**', async route => {
      if (await replyToModelProbe(route)) return;
      sent.push(route.request().postData() ?? '');
      const content = '<正文>林舟走进小巷。</正文><短期记忆>林舟到达</短期记忆><变量规划>[]</变量规划>';
      await route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
    });
    await page.goto('/?saved#game/peinture-smoke');
    await openGameTools(page);
    await closeWorkflowSheet(page);
    await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
    await expect.poll(() => sent.length).toBeGreaterThan(0);
    expect(sent[0]).toMatch(/雨声跟着林舟走进小巷。.*镜头落在街角。/u);
    expect(sent[0]).not.toContain('临时词条不应发送');
    await page.goto('/');
    await open();
    if (id === 'huluhulu-120') {
      await expect(panel.locator('[data-entry="closing-lock"]')).toContainText('历史深度 1');
      await expect(panel.locator('[data-entry="slot-guard"]')).not.toContainText('历史深度');
    }
    const after = await snapshot();
    const expected = before.filter((_, i) => i !== deleted).map(row => row.id);
    if (id === 'huluhulu-120') {
      const guard = expected.indexOf('slot-guard');
      expected.splice(guard - 1, 0, ...expected.splice(guard, 1));
    }
    expect(after.map(row => row.id).slice(1)).toEqual(expected);
    await expect(original).toContainText('雨夜氛围');
    await expect(rows.nth(1).locator('.literary-name')).toContainText('叙述视角');
    await original.click();
    await expect(text).toHaveValue('雨声跟着{{user}}走进小巷。');
    await expect(panel.getByLabel('消息角色')).toHaveValue('user');
    expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    if (process.env.ENTRY_SCREENSHOTS)
      await page.screenshot({ scale: 'css', path: process.env.ENTRY_SCREENSHOTS + '/' + id + '-' + info.project.name + '.png' });

    await panel.getByText('恢复默认词条').click();
    await save();
    const restored = await page.evaluate(id => JSON.parse(localStorage.getItem('heijin.story-presets.v1')!).packages[id], id);
    expect(restored.entries).toEqual({});
    expect(restored.entryOrder).toBeUndefined();
    expect(await snapshot()).toEqual(before);
    await original.click();
    await expect(text).toHaveValue(shipped);
  });
}
