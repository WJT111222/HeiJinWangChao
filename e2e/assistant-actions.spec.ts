import type { Page } from '@playwright/test';
import { calls, data } from './helpers/actionRecovery';
import { ask, askTools, channelId, chat, credential, open, prepare, read, results, type Call } from './helpers/assistantActions';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { expect, test } from './helpers/test';

const cash = '/economy/balances/CNY/cash';
const credit = { path: cash, op: 'add', value: '500.25', unit: 'major' };
const edit = (...changes: object[]): Call => ({ id: 'batch', name: 'variables_edit', args: { changes } });

async function seed(page: Page, mobile: boolean, reply: Parameters<typeof prepare>[1]) {
  const wires = await prepare(page, reply);
  await open(page, mobile);
  return wires;
}

async function preferences(page: Page) {
  return page.evaluate(async () => {
    const ai = '/src/services/ai/configuration.ts', settings = '/src/ui/settings/model.ts';
    const { readAiConfig } = await import(ai);
    const { settingsKey } = await import(settings);
    return { config: readAiConfig(localStorage), settings: JSON.parse(localStorage.getItem(settingsKey)!) };
  });
}

test('@core 助手按姓名定位人物，批量改名和增加人民币现金，重复调用只生效一次并读回', async ({ page, isMobile }) => {
  const answer = '已增加人民币现金 500.25 元并改名为江衡，已核对存档。';
  let batch: Call;
  const wires = await seed(page, isMobile, (body, round) => {
    if (round === 1) return askTools(read('before', cash),
      { id: 'locate', name: 'save_find', args: { query: '现场人物', domain: '/npc' } });
    if (round === 2) {
      const path = results(body)[1].data.rows[0].path;
      batch = edit(credit, { path, op: 'set', value: '江衡' });
      return askTools(batch);
    }
    if (round === 3) return askTools({ ...batch, id: 'new-id-same-edit' }, read('balance', cash), read('name', '/npc/scene/name'));
    return answer;
  });
  const before = await data(page);
  const balance = before.state.economy.balances.CNY.cash;
  await ask(page, '请直接修改当前存档，查找名叫现场人物的 NPC 并改名为江衡，同时给我的人民币现金增加 500.25 元。只执行一次，改完请读回核对。');
  await expect(chat(page).locator('.assistant-answer')).toHaveText(answer);
  expect(wires).toHaveLength(4);
  expect(results(wires[1])).toMatchObject([
    { data: { path: cash, value: balance } },
    { data: { rows: [{ path: '/npc/scene/name', value: '现场人物' }] } },
  ]);
  const changes = expect.arrayContaining([
    { path: cash, before: balance, after: balance + 50025 },
    { path: '/npc/scene/name', before: '现场人物', after: '江衡' },
  ]);
  expect(results(wires[2])[0]).toMatchObject({ layer: 'operation', operation: { status: 'applied', changes } });
  expect(results(wires[3])[0].operation).toMatchObject({ replayed: true, changes });
  const receipt = chat(page).locator('.assistant-source[data-operation="applied"]').first();
  await expect(receipt.locator('summary')).toContainText('已执行');
  if (!await receipt.evaluate(node => node.hasAttribute('open'))) await receipt.locator('summary').click();
  await expect(receipt).toContainText('现场人物');
  await expect(receipt).toContainText('江衡');
  expect(results(wires[3]).slice(1)).toMatchObject([
    { data: { path: cash, value: balance + 50025 } },
    { data: { path: '/npc/scene/name', value: '江衡' } },
  ]);
  const after = await data(page);
  expect(after.state.economy.balances.CNY).toEqual({ ...before.state.economy.balances.CNY, cash: balance + 50025 });
  expect(after.state.npc.scene.name).toBe('江衡');
  expect(after.state.npcManagementRevision).toBe((before.state.npcManagementRevision ?? 0) + 1);
  expect(after.state.journal).toEqual(before.state.journal);
  expect(after.state.turnNumber).toBe(before.state.turnNumber);
  expect(await calls(page)).toEqual([]);
  expect(JSON.stringify(wires)).not.toContain(credential);
});

test('假设性讨论中模型提出实际写入也不改变当前存档', async ({ page, isMobile }) => {
  const answer = '这里只推演假设。';
  const wires = await seed(page, isMobile, (_, round) => round === 1 ? askTools(edit(credit)) : answer);
  const before = await data(page);
  await ask(page, '假如我的人民币现金增加 500.25 元会怎样？只讨论，不要修改存档。');
  await expect(chat(page).locator('.assistant-answer')).toHaveText(answer);
  expect(wires).toHaveLength(2);
  expect(results(wires[1])[0]).toMatchObject({ kind: 'missing', excerpt: '此能力当前不可调用。' });
  await expect(chat(page).locator('.assistant-source[data-operation="applied"]')).toHaveCount(0);
  await expect(chat(page).locator('.assistant-source[data-operation="skipped"] summary')).toContainText('未执行');
  await expect(chat(page).locator('.assistant-outcome')).toContainText('0 / 1');
  expect(await data(page)).toEqual(before);
  expect(await calls(page)).toEqual([]);
});

test('同一委托更改写作人称和助手模型，读回即时生效，下次对话使用新路由', async ({ page, isMobile }) => {
  const done = '已调整写作人称和助手路由。';
  const next = '已切换到新助手模型。';
  const wires = await seed(page, isMobile, (_, round) => {
    if (round === 1) return askTools(
      { id: 'style', name: 'settings_update', args: { prompts: { perspective: 'first' } } },
      { id: 'model', name: 'model_route_set', args: { stage: 'assistant', channelId, modelId: 'next-assistant' } },
    );
    if (round === 2) return askTools(
      { id: 'current', name: 'settings_read', args: { section: 'prompts' } },
      { id: 'routes', name: 'model_routes', args: { stage: 'assistant' } },
    );
    return round === 3 ? done : next;
  });
  const before = await preferences(page);
  const game = await data(page);
  await ask(page, '请直接把写作设置改为第一人称，并把助手模型改为当前渠道的 next-assistant，改完读回核对。');
  await expect(chat(page).locator('.assistant-answer')).toHaveText(done);
  expect(results(wires[1]).map((row: { operation: { status: string } }) => row.operation.status)).toEqual(['applied', 'applied']);
  expect(results(wires[2])).toMatchObject([
    { data: { current: { perspective: 'first' } } },
    { data: { routes: [{ stage: 'assistant', model: 'next-assistant' }] } },
  ]);
  before.settings.prompts.perspective = 'first';
  before.config.routes.assistant.modelId = 'next-assistant';
  expect(await preferences(page)).toEqual(before);
  await page.reload();
  await waitForCommittedTurn(page, 1);
  await open(page, isMobile);
  await ask(page, '现在使用哪个模型？');
  await expect(chat(page).locator('.assistant-answer').last()).toHaveText(next);
  expect(wires.map(wire => wire.model)).toEqual(['action-assistant', 'action-assistant', 'action-assistant', 'next-assistant']);
  expect(await preferences(page)).toEqual(before);
  expect(await data(page)).toEqual(game);
  expect(await calls(page)).toEqual([]);
});

const deposit = '请先查一下人民币现金，再给我增加 500.25 元人民币现金。';

// Stop the model between two assistant turns, while it has a real receipt and
// the next action has not arrived. The application owns cancellation and persistence.
async function delayedAction(page: Page, mobile: boolean, first: Call, second: Call, question: string) {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const wires = await seed(page, mobile, async (_, round) => {
    if (round === 1) return askTools(first);
    if (round === 2) {
      await gate;
      return askTools(second);
    }
    return '已检查执行结果。';
  });
  await ask(page, question);
  await expect.poll(() => wires.length).toBe(2);
  return { wires, release };
}

test('跨标签修改已查过的余额后，助手不会基于旧快照继续写入', async ({ page, context, isMobile }) => {
  const { wires, release } = await delayedAction(page, isMobile, read('before', cash), edit(credit), deposit);
  const initial = await data(page);
  expect(results(wires[1])[0].data.value).toBe(initial.state.economy.balances.CNY.cash);
  const other = await context.newPage();
  await other.goto('/');
  await other.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try {
      const snapshot = await repo.loadVariableSnapshot('save-a');
      const edited = structuredClone(snapshot.state);
      edited.economy.balances.CNY.cash += 777;
      await repo.savePlayerVariables(snapshot, edited);
    } finally { repo.close(); }
  });
  const newer = await data(other);
  expect(newer.state.economy.balances.CNY.cash).toBe(initial.state.economy.balances.CNY.cash + 777);
  expect(newer.state.revision).toBe(initial.state.revision);
  await page.bringToFront();
  release();
  await expect(chat(page).getByRole('button', { name: '停止生成', exact: true })).toHaveCount(0);
  expect(wires).toHaveLength(3);
  expect(results(wires[2])[0].operation).toMatchObject({ status: 'failed', changes: [], detail: expect.stringContaining('已变化') });
  await expect(chat(page).locator('.assistant-source[data-operation="failed"]')).toHaveCount(1);
  await expect(chat(page).locator('.assistant-source[data-operation="applied"]')).toHaveCount(0);
  expect(await data(page)).toEqual(newer);
  expect(await calls(page)).toEqual([]);
});

test('中途停止保留已完成的现金修改与回执，后续改名不会执行', async ({ page, isMobile }) => {
  const first = edit(credit);
  const second = { ...edit({ path: '/npc/scene/name', op: 'set', value: '江衡' }), id: 'rename' };
  const { wires, release } = await delayedAction(page, isMobile, first, second,
    '请给我的人民币现金增加 500.25 元，然后把现场人物改名为江衡。');
  const after = await data(page);
  const balance = after.state.economy.balances.CNY.cash;
  expect(results(wires[1])[0].operation).toMatchObject({
    status: 'applied', changes: expect.arrayContaining([{ path: cash, before: balance - 50025, after: balance }]),
  });
  await chat(page).getByRole('button', { name: '停止生成', exact: true }).click();
  release();
  await expect(chat(page)).toContainText('已停止');
  await expect(chat(page).locator('.assistant-source[data-operation="applied"]')).toHaveCount(1);
  expect(after.state.npc.scene.name).toBe('现场人物');
  await page.reload();
  await waitForCommittedTurn(page, 1);
  await open(page, isMobile);
  await expect(chat(page)).toContainText('已停止');
  await expect(chat(page).locator('.assistant-source[data-operation="applied"]')).toHaveCount(1);
  expect(wires).toHaveLength(2);
  expect(await data(page)).toEqual(after);
});

async function secondSave(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try { return await repo.loadGame('save-b'); }
    finally { repo.close(); }
  });
}

test('读档后切档，迟到的写入调用不能改动任一存档', async ({ page, isMobile }) => {
  const { wires, release } = await delayedAction(page, isMobile, read('before', cash), edit(credit), deposit);
  const a = await data(page), b = await secondSave(page);
  expect(results(wires[1])[0].owner.saveId).toBe('save-a');
  await page.evaluate(() => { location.hash = '#game/save-b'; });
  await expect(chat(page)).toBeHidden();
  await expect(page.locator('.workflow-summary')).toContainText('草稿不可用');
  release();
  await open(page, isMobile);
  await expect(chat(page).locator('.assistant-turn')).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#game/save-a'; });
  await expect(chat(page)).toBeHidden();
  await waitForCommittedTurn(page, 1);
  await open(page, isMobile);
  await expect(chat(page)).toContainText('已停止');
  await expect(chat(page).locator('.assistant-source[data-operation="applied"]')).toHaveCount(0);
  expect(await data(page)).toEqual(a);
  expect(await secondSave(page)).toEqual(b);
  expect(wires).toHaveLength(2);
});

test('浮生按明确委托添加联系人并更新状态，保留其他人物字段的授权边界', async ({ page, isMobile }) => {
  const path = '/npc/scene/phoneContact';
  const registered = '现场人物已添加为联系人。';
  const invalid = '现场人物的联系方式已设为失效。';
  const wires = await seed(page, isMobile, (_, round) => {
    if (round === 1) return askTools(
      { ...edit({ path: '/npc/scene/healthText', op: 'set', value: '无关修改' }), id: 'outside-delegation' },
      edit({ path, op: 'set', value: { status: 'known' } }),
    );
    if (round === 3) return askTools({ ...edit({ path: path + '/status', op: 'set', value: 'invalid' }), id: 'invalidate-contact' });
    return round === 2 ? registered : invalid;
  });
  const original = await data(page);

  await ask(page, '请把现场人物添加到手机通讯录。');
  await expect(chat(page).locator('.assistant-answer').last()).toHaveText(registered);
  expect(results(wires[1])).toMatchObject([
    { operation: { status: 'failed', detail: expect.stringContaining('/npc/scene/healthText。该人物、条目或字段未出现在玩家本次委托范围内。') } },
    { operation: { status: 'applied' } },
  ]);
  const added = await data(page);
  expect(added.state.npc.scene).toEqual({ ...original.state.npc.scene, phoneContact: { status: 'known' } });
  expect(added.state.contactNpcIds).toEqual([...original.state.contactNpcIds, 'scene']);

  await ask(page, '请把现场人物的联系方式改为失效。');
  await expect(chat(page).locator('.assistant-answer').last()).toHaveText(invalid);
  expect(results(wires[3])[0].operation.status).toBe('applied');
  const updated = await data(page);
  expect(updated.state.npc.scene).toEqual({ ...original.state.npc.scene, phoneContact: { status: 'invalid' } });
  expect(updated.state.contactNpcIds).toEqual(added.state.contactNpcIds);
  expect(updated.state.journal).toEqual(original.state.journal);
  expect(updated.state.phone).toEqual(original.state.phone);
  expect(await calls(page)).toEqual([]);
});
