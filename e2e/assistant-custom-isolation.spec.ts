import { calls, data } from './helpers/actionRecovery';
import { ask, askTools, chat, open, prepare, read, results } from './helpers/assistantActions';
import { choose, createCustom } from './helpers/customAssistant';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { expect, test } from './helpers/test';

test('查账后切回浮生会停止自定义助手的待执行委托，迟到的写入和授权均不转交', async ({ page, isMobile }) => {
  const path = '/economy/balances/CNY/cash';
  const credit = askTools({ id: 'credit', name: 'variables_edit',
    args: { changes: [{ path, op: 'add', value: '500.25', unit: 'major' }] } });
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const wires = await prepare(page, async (_, round) => {
    if (round === 1) return askTools(read('private-balance', path));
    if (round === 2) await pending;
    // Both the delayed response and the fresh model propose the same edit.
    return round <= 3 ? credit : '仅讨论收入的用途。';
  });
  const before = await data(page);
  const dialog = chat(page);
  const title = dialog.getByRole('button', { name: '切换助手', exact: true });
  await open(page, isMobile);
  await createCustom(page, '鸣沙', '记住沙洲的那封信。');
  const delegated = '请先查一下人民币现金，再给我增加 500.25 元人民币现金。';
  await ask(page, delegated);
  await expect.poll(() => wires.length).toBe(2);
  expect(results(wires[1])[0].data).toMatchObject({ path, value: before.state.economy.balances.CNY.cash });
  await choose(page, '使用浮生');
  await expect(title).toContainText('浮生');
  await expect(dialog.getByLabel('向助手提问')).toBeEditable();
  await expect(dialog.locator('.assistant-turn')).toHaveCount(0);
  release();
  await dialog.getByRole('checkbox', { name: '流式' }).uncheck();
  expect(wires).toHaveLength(2);
  await ask(page, '假如我有一笔新的收入呢？只讨论，不要修改存档。');
  await expect(dialog.locator('.assistant-answer')).toHaveText('仅讨论收入的用途。');
  expect(wires).toHaveLength(4);
  for (const text of [delegated, '沙洲的那封信', 'private-balance'])
    expect(JSON.stringify(wires.slice(2))).not.toContain(text);
  expect(results(wires[3])[0].operation).toMatchObject({ status: 'skipped', changes: [] });
  await choose(page, '使用自定义助手');
  await expect(title).toContainText('鸣沙');
  await expect(dialog).toContainText('已停止');
  await expect(dialog.locator('.assistant-question')).toHaveText(delegated);
  await expect(dialog.locator('.assistant-source')).toHaveCount(1);
  await expect(dialog.locator('.assistant-answer')).toHaveCount(0);
  expect(wires).toHaveLength(4);
  expect(await data(page)).toEqual(before);
  expect(await calls(page)).toEqual([]);
});

test('自定义助手在两个存档间保留角色，分别召回会话，同 ID 覆盖导入后新实例不继承旧历史', async ({ page, isMobile }) => {
  const wires = await prepare(page, (_, round) => ['甲档的旧渡口', '乙档的旧茶楼', '新实例的田园'][round - 1]);
  const dialog = chat(page);
  const answers = dialog.locator('.assistant-answer');
  const original = await data(page);
  await open(page, isMobile);
  await createCustom(page, '溪亭', '按年代整理故事。');
  await ask(page, '甲档的远航计划');
  await expect(answers).toHaveText('甲档的旧渡口');

  async function enter(id: string) {
    await page.evaluate(id => { location.hash = '#game/' + id; }, id);
    await expect(dialog).toBeHidden();
    if (id === 'save-a') await waitForCommittedTurn(page, 1);
    else await expect(page.locator('.workflow-summary')).toContainText('草稿不可用');
    await open(page, isMobile);
    await expect(dialog.getByRole('button', { name: '切换助手', exact: true })).toContainText('溪亭');
  }
  await enter('save-b');
  await expect(answers).toHaveCount(0);
  await ask(page, '乙档的经商计划');
  await expect(answers).toHaveText('乙档的旧茶楼');
  expect(JSON.stringify(wires[1])).not.toMatch(/甲档|远航计划|旧渡口/);
  await enter('save-a');
  await expect(answers).toHaveText('甲档的旧渡口');
  await enter('save-b');
  await expect(answers).toHaveText('乙档的旧茶楼');

  await page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try {
      const { state, draft } = await repo.loadGame('save-a');
      const entry = { state, draft };
      await repo.importBackup(entry, (await repo.compareBackup(entry)).confirmation, { overwrite: true });
    } finally { repo.close(); }
  });
  const replaced = await data(page);
  expect(replaced.state.createdAt).toBe(original.state.createdAt);
  expect(replaced.instance).not.toBe(original.instance);
  await enter('save-a');
  await expect(dialog.locator('.assistant-turn')).toHaveCount(0);
  expect(wires).toHaveLength(2);
  await ask(page, '新生活从何开始？');
  await expect(answers).toHaveText('新实例的田园');
  expect(wires).toHaveLength(3);
  expect(JSON.stringify(wires[2])).not.toMatch(/甲档|乙档|旧茶楼|旧渡口/);
  for (const wire of wires) expect(wire.messages[0].content).toContain('按年代整理故事。');
  expect(await calls(page)).toEqual([]);
});

test('另一个标签页切换助手即使没有广播，旧任务也不能消费迟到的写入指令', async ({ page, isMobile }) => {
  const path = '/economy/balances/CNY/cash';
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const wires = await prepare(page, async (_, round) => {
    if (round === 1) return askTools(read('balance', path));
    await held;
    return round === 2 ? askTools({ id: 'credit', name: 'variables_edit',
      args: { changes: [{ path, op: 'add', value: '500', unit: 'major' }] } }) : '已结束';
  });
  const before = await data(page);
  await open(page, isMobile);
  await createCustom(page, '春分');
  await ask(page, '请给我增加人民币现金500元。');
  await expect.poll(() => wires.length).toBe(2);
  // Commit via the same storage interface, deliberately omitting the UI notification.
  await page.evaluate(async () => {
    const module = '/src/assistant/threads.ts';
    const { readAssistantProfile, writeAssistantProfile } = await import(module);
    const old = await readAssistantProfile();
    await writeAssistantProfile(old, { ...old, active: false });
  });
  release();
  await expect(chat(page).getByRole('button', { name: '切换助手', exact: true })).toContainText('浮生');
  await choose(page, '使用自定义助手');
  await expect(chat(page)).toContainText('已停止');
  expect(wires).toHaveLength(2);
  expect(await data(page)).toEqual(before);
});

test('加载工具时停止提问保留草稿，不产生空白会话或模型请求', async ({ page, isMobile }) => {
  const wires = await prepare(page, () => '只应有一次回复');
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const url = /\/src\/assistant\/session\.ts(?:\?|$)/;
  await page.route(url, async route => { await pending; await route.continue(); });
  await open(page, isMobile);
  await createCustom(page, '晚晴');
  const loading = page.waitForRequest(url);
  const question = '以后的局势会如何？';
  await ask(page, question);
  await loading;
  await chat(page).getByRole('button', { name: '停止生成' }).click();
  release();
  await expect(chat(page).getByLabel('向助手提问')).toHaveValue(question);
  await expect(chat(page).locator('.assistant-turn')).toHaveCount(0);
  await choose(page, '使用浮生');
  await choose(page, '使用自定义助手');
  await expect(chat(page).locator('.assistant-greeting')).toBeVisible();
  await expect(chat(page).getByLabel('向助手提问')).toHaveValue('');
  await chat(page).getByRole('checkbox', { name: '流式' }).uncheck();
  await ask(page, '重新讨论。');
  await expect(chat(page).locator('.assistant-answer')).toHaveText('只应有一次回复');
  expect(wires).toHaveLength(1);
  expect(JSON.stringify(wires)).not.toContain(question);
});
