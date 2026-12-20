import { ask, askTools, chat, open, prepare, results } from './helpers/assistantActions';
import { choose, createCustom, editor, saveCharacter } from './helpers/customAssistant';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { expect, test } from './helpers/test';

test('自定义助手使用自己的姓名、头像与三层设定，能检索官方资料，刷新和编辑保留历史', async ({ page, isMobile }) => {
  const id = 'feature:customAssistant';
  const replies = [
    '浮生的独立答复',
    askTools({ id: 'search', name: 'knowledge_search', args: { query: '切换助手' } }),
    askTools({ id: 'read', name: 'knowledge_read', args: { id } }),
    '在窗口顶部点助手名。[K2]',
    '改名后继续聊天。',
  ];
  const wires = await prepare(page, (_, i) => replies[i - 1]);
  await open(page, isMobile);
  const dialog = chat(page);
  const answers = dialog.locator('.assistant-answer');
  await ask(page, '浮生，聊聊海港的往事？');
  await expect(answers).toHaveText(replies[0]);
  await choose(page, '创建自定义助手');
  const fields = { 助手名称: '听澜', 身份认知: '在城外守望。', 人格设定: '幽默而细致。', 语言习惯: '称我为船长。' };
  const greeting = '灯塔亮了。';
  for (const [label, value] of Object.entries({ ...fields, 初始问候语: greeting }))
    await editor(page).getByLabel(label, { exact: true }).fill(value);
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'), editor(page).getByText('上传头像', { exact: true }).click(),
  ]);
  await chooser.setFiles({ name: 'local.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(editor(page).locator('.fs-custom-avatar img')).toHaveJSProperty('naturalWidth', 300);
  await saveCharacter(page, '听澜');
  await expect(dialog.locator('.assistant-portrait')).toHaveCount(0);
  await expect(dialog.locator('.assistant-greeting')).toContainText(greeting);
  await expect(answers).toHaveCount(0);
  await ask(page, '如何切换助手？');
  await expect(answers).toContainText('在窗口顶部点助手名');
  expect(wires).toHaveLength(4);
  for (const value of Object.values(fields)) expect(wires[1].messages[0].content).toContain(value);
  for (const text of [greeting, '海港的往事', replies[0], 'blob:', 'data:image', '浮生'])
    expect(JSON.stringify(wires[1])).not.toContain(text);
  expect(results(wires[2])[0].references).toContain(id);
  expect(results(wires[3])[0].data.id).toBe(id);
  await expect(dialog.locator('.assistant-source')).toHaveCount(2);

  await page.reload();
  await waitForCommittedTurn(page, 1);
  await open(page, isMobile);
  await expect(answers).toContainText('在窗口顶部点助手名');
  await expect(dialog.locator('.assistant-avatar img').first()).toHaveJSProperty('naturalWidth', 300);
  await choose(page, '编辑自定义助手');
  await editor(page).getByLabel('助手名称').fill('潮声');
  await editor(page).getByLabel('语言习惯').fill('称我为领航员。');
  await editor(page).getByRole('button', { name: '移除头像' }).click();
  await saveCharacter(page, '潮声');
  await expect(answers).toHaveCount(1);
  await expect(dialog.locator('.assistant-avatar .fs-custom-avatar').first()).toHaveText('潮');
  await ask(page, '接着说。');
  await expect(answers.last()).toHaveText(replies[4]);
  expect(wires[4].messages[0].content).toContain('称我为领航员。');
  expect(wires[4].messages[0].content).not.toContain(fields.语言习惯);
  expect(JSON.stringify(wires[4])).toContain('如何切换助手？');
  await choose(page, '使用浮生');
  await expect(dialog.getByRole('button', { name: '切换助手', exact: true })).toContainText('浮生');
  await expect(answers).toHaveText(replies[0]);
  expect(wires).toHaveLength(5);
});

test('恢复默认保留会话，删除需要确认，仅清理自定义助手，重建同名助手不复用历史', async ({ page, isMobile }) => {
  const wires = await prepare(page, (_, i) => i === 1 ? '浮生的会话' : '独立的会话');
  const answers = chat(page).locator('.assistant-answer');
  await open(page, isMobile);
  await ask(page, '你好，浮生。');
  await expect(answers).toHaveText('浮生的会话');
  await createCustom(page, '云间', '爱读旧信');
  await ask(page, '你好，云间。');
  await expect(answers).toHaveText('独立的会话');
  await choose(page, '编辑自定义助手');
  const edit = editor(page);
  await edit.getByRole('button', { name: '恢复默认配置' }).click();
  await saveCharacter(page, '');
  await expect(answers).toHaveText('独立的会话');
  await choose(page, '编辑自定义助手');
  await expect(edit.getByLabel('助手名称')).toHaveValue('');
  await expect(edit.getByLabel('人格设定')).toHaveValue('');
  await edit.getByRole('button', { name: '删除自定义助手' }).click();
  await expect(edit.getByRole('alert')).toContainText('首页和所有存档中的会话');
  await edit.getByRole('button', { name: '取消删除' }).click();
  await edit.getByRole('button', { name: '关闭助手编辑' }).click();
  await expect(answers).toHaveText('独立的会话');
  await choose(page, '编辑自定义助手');
  await edit.getByRole('button', { name: '删除自定义助手' }).click();
  await edit.getByRole('button', { name: '确认删除' }).click();
  await expect(answers).toHaveText('浮生的会话');
  await createCustom(page, '云间');
  await expect(chat(page).locator('.assistant-greeting')).toContainText('你好，今天想聊些什么？');
  await expect(answers).toHaveCount(0);
  expect(wires).toHaveLength(2);
});
