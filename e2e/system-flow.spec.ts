import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { expect, test } from './helpers/test';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { GameStateSchema } from '../src/domain/state';
import { variableTextEnvelope } from '../src/tests/fixtures/variableReply';

type Template = 'faction' | 'checkin';
const names = { faction: '黑道养成系统', checkin: '打卡签到系统' } as const;
const stages = ['story', 'entities', 'variables', 'world'];
const stock = { id: 'notebook', name: '线装笔记本', description: '夹页留着一张街区便笺，用来记下沿途的消息。', price: 5,
  delivery: { kind: 'item', name: '线装笔记本', quantity: 1, category: 'tool' } };
const costlyStock = { ...stock, id: 'leather-bag', name: '皮革公文包', price: 60, description: '加固的内袋能放下整本账册。',
  delivery: { ...stock.delivery, name: '皮革公文包' } };
const freshStock = { ...stock, id: 'pen', name: '黄铜钢笔', description: '小巧的钢笔，笔帽有些斑驳。',
  delivery: { ...stock.delivery, name: '黄铜钢笔' } };
const clock = (minute: number) => `2026-11-08T09:${String(minute).padStart(2, '0')}:00+08:00`;
const cmd = (path: string, value: unknown) => `set ${path} = ${JSON.stringify(value)}`;
const commandBlock = (lines: string[]) => variableTextEnvelope('<命令>\n' + lines.join('\n') + '\n</命令>');

function sceneCommands(template: Template, turn: number) {
  const end = turn === 4 ? 5 : turn;
  const lines = [cmd('worldClock', clock(end))];
  if (turn === 1) lines.unshift(cmd('worldClock', clock(0)));
  if (turn === 1 || turn === 3) {
    const first = turn === 1;
    const goal = template === 'checkin' ? (first ? '前往钟楼广场签到' : '前往花街门楼签到')
      : (first ? '确认商户联络事项' : '安排街区交接');
    const task = { id: first ? 'first-task' : 'second-task', kind: template === 'checkin' ? 'checkin' : 'normal',
      goal, condition: template === 'checkin' ? '在指定时间段抵达约定地点' : '完成商户的交接约定',
      deadline: clock(first ? 9 : 4), reward: { points: 16, deliveries: [] },
      ...(template === 'checkin' ? { startsAt: clock(first ? 2 : 3), locationId: first ? 'clock-plaza' : 'flower-gate' } : {}) };
    lines.push(cmd('system.proposeTask', { task }));
  }
  if (turn === 1) lines.push(cmd('system.restockShop', { products: [stock, costlyStock] }));
  if (turn === 2) {
    lines.push(cmd('protagonist.locationId', 'clock-plaza'));
    if (template === 'faction') lines.push(cmd('system.resolveTask', { taskId: 'first-task', outcome: 'completed' }));
  }
  return lines;
}

async function mockModel(page: Page, template: Template) {
  const calls: string[] = [];
  const plan: { shopText?: string } = {};
  const storyMessages: string[] = [];
  const narratives = [
    '十一月八日上午九点，林舟穿过早市。只有她听见了那道声音，约定从此刻开始。',
    '林舟走进钟楼广场，和商户核对了街区的联络事项。钟面上的分针轻轻一动。',
    '路口又响起自行车的铃声。林舟停在钟楼下，把下一桩约定写在纸上。',
    '她留在广场等候迟到的商户，抬头时已经错过了花街的约定。',
  ];
  await page.context().route('https://system-flow.mock.invalid/**', async route => {
    const { messages, model } = route.request().postDataJSON() as { messages: { role: string; content: string }[]; model: string };
    const shop = messages.some(message => message.role === 'system' && message.content.includes('系统商城进货'));
    const stage = shop ? 'shop' : model;
    calls.push(stage);
    let text: string;
    if (shop) {
      expect(model).toBe('variables');
      text = plan.shopText ?? '本次到货如下。\n```json\n' + JSON.stringify({ products: [freshStock] }) + '\n```\n已清点。';
    } else if (stage === 'story') {
      storyMessages.push(messages.map(m => m.content).join('\n'));
      const n = storyMessages.length;
      const guide = n === 1 ? [{ group: 'time', subjectHint: 'time:opening',
        observedFact: { startAt: clock(0), endAt: clock(1) }, textEvidence: '上午九点' }] : [];
      text = `<正文>${narratives[n - 1]}</正文><短期记忆>${narratives[n - 1]}</短期记忆><变量规划>${JSON.stringify(guide)}</变量规划>`;
      await route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n' });
      return;
    } else if (stage === 'entities') {
      const locations = storyMessages.length === 1
        ? [cmd('locations[clock-plaza]', { name: '钟楼广场' }), cmd('locations[flower-gate]', { name: '花街门楼' })] : [];
      text = '<接触者>[]</接触者>' + commandBlock(locations);
    } else if (stage === 'variables') {
      text = commandBlock(sceneCommands(template, storyMessages.length));
    } else {
      expect(stage).toBe('world');
      text = JSON.stringify({ worldCommands: [], eventCommands: [], taskCommands: [], visibleHooks: [], unresolved: [] });
    }
    await route.fulfill({ json: { choices: [{ message: { content: text }, finish_reason: 'stop' }] } });
  });
  return { calls, storyMessages, plan };
}

async function configure(page: Page, theme: 'day' | 'night') {
  // Seed only the model and display settings on this origin before the first app boot.
  await page.goto('/prompts/manifest.json');
  await page.evaluate(async theme => {
    const ai = '/src/services/ai/configuration.ts', key = '/src/services/ai/credentials.ts', ui = '/src/ui/settings/model.ts';
    const [{ defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }, { defaultSettings, settingsKey }] =
      await Promise.all([import(ai), import(key), import(ui)]);
    const channel = newChannel('openai'), config = defaultAiConfig();
    channel.baseUrl = 'https://system-flow.mock.invalid/v1';
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'story' };
    for (const stage of ['entities', 'variables', 'world'])
      config.routes[stage] = { mode: 'independent', channelId: channel.id, modelId: stage };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, 'system-flow-mock');
    const settings = defaultSettings();
    settings.display.appearance = theme; settings.prompts.minNarrativeChars = 5; settings.prompts.actionOptions = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
  }, theme);
  await page.goto('/');
  await page.getByRole('button', { name: /开始新游戏/ }).waitFor();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', theme);
}

async function shot(page: Page, info: TestInfo, theme: string, view: string, focus?: Locator) {
  if (!process.env.SYSTEM_FLOW_SCREENSHOTS) return;
  const directory = resolve(process.env.SYSTEM_FLOW_SCREENSHOTS);
  await mkdir(directory, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  const path = resolve(directory, `${info.project.name}-${theme}-${view}.png`);
  await (focus ?? page).screenshot({ path, animations: 'disabled', scale: 'css' });
  await info.attach(view, { path, contentType: 'image/png' });
}

async function bind(page: Page, template: Template, info: TestInfo, evidence: boolean) {
  const theme = template === 'faction' ? 'night' : 'day';
  await configure(page, theme);
  const model = await mockModel(page, template);
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await page.getByLabel('姓名', { exact: true }).fill('林舟');
  await page.getByLabel('年龄', { exact: true }).fill('30');
  await page.getByRole('radio', { name: '女性', exact: true }).check();
  await page.getByRole('button', { name: /下一步/ }).click();
  await page.getByRole('button', { name: '专业与公共服务', exact: true }).click();
  await page.getByRole('radio', { name: /^教师/ }).check();
  await page.getByRole('button', { name: /下一步/ }).click();
  await page.getByRole('button', { name: '跳过背景，继续' }).click();
  await page.getByRole('button', { name: '跳过同伴，继续' }).click();
  await expect(page.getByRole('radio', { name: '不绑定系统', exact: true })).toBeChecked();
  const radio = page.getByRole('radio', { name: names[template], exact: true });
  await radio.check();
  const editor = page.getByText('编辑系统设定', { exact: true });
  await editor.click();
  await page.getByLabel('初始积分', { exact: true }).fill('30');
  await page.getByLabel('发任务间隔（游戏小时）', { exact: true }).fill('0');
  await editor.click();
  if (evidence && process.env.SYSTEM_FLOW_SCREENSHOTS) {
    await page.getByRole('group', { name: '系统（可选）', exact: true })
      .evaluate(element => element.scrollIntoView({ block: 'center' }));
    await shot(page, info, theme, 'creation');
  }
  await page.getByRole('button', { name: '确认并创建存档', exact: true }).click();
  await waitForCommittedTurn(page, 1);
  await expect(page.getByTestId('system-flow-entry')).toBeVisible();
  expect(model.calls).toEqual(stages);
  return model;
}

async function state(page: Page) {
  const saved = await page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try { return await repo.load(location.hash.slice('#game/'.length)); } finally { repo.close(); }
  });
  return GameStateSchema.parse(saved);
}

async function nextTurn(page: Page, number: number, action: string) {
  await page.getByLabel('你的行动', { exact: true }).fill(action);
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await waitForCommittedTurn(page, number);
}

test('绑定系统后从创角完成首回合，任务和商品同轮结算', { tag: '@core' }, async ({ page }, info) => {
  await bind(page, 'faction', info, false);
  const save = await state(page);
  expect(save.turnNumber).toBe(1);
  expect(save.system?.tasks).toContainEqual(expect.objectContaining({ id: 'first-task', status: 'active' }));
  expect(save.system?.shop.products).toContainEqual(expect.objectContaining({ id: stock.id, price: 5 }));
  await expect(page.getByRole('region', { name: '系统提示' })).toBeVisible();
});

for (const template of ['faction', 'checkin'] as const) {
  test(`${names[template]}四回合：任务完成、到期、兑换与手动进货`, async ({ page }, info) => {
    test.setTimeout(120_000);
    const theme = template === 'faction' ? 'night' : 'day';
    const model = await bind(page, template, info, true);
    const entry = page.getByRole('button', { name: '打开系统面板' });
    await shot(page, info, theme, 'entry');
    const notice = page.getByRole('region', { name: '系统提示' });
    await expect(notice).toBeVisible();
    await notice.scrollIntoViewIfNeeded();
    await shot(page, info, theme, 'notice', notice);
    await entry.click();
    const panel = page.getByRole('dialog', { name: names[template] });
    await panel.getByRole('tab', { name: '任务', exact: true }).click();
    await expect(panel).toContainText(template === 'faction' ? '确认商户联络事项' : '前往钟楼广场签到');
    await shot(page, info, theme, 'tasks');
    await panel.getByRole('tab', { name: '商城', exact: true }).click();
    await expect(panel).toContainText(stock.name);
    await shot(page, info, theme, 'shop');
    const unavailable = panel.getByRole('listitem').filter({ hasText: costlyStock.name });
    await expect(unavailable.getByRole('button', { name: '兑换', exact: true })).toBeDisabled();
    await expect(unavailable).toContainText('还差 30 积分');
    await panel.getByRole('listitem').filter({ hasText: stock.name }).getByRole('button', { name: '兑换', exact: true }).click();
    await expect.poll(async () => Object.values((await state(page)).items).filter(item => item.name === stock.name).length).toBe(1);
    expect((await state(page)).system!.stats.find(stat => stat.id === 'points')?.value).toBe(25);
    expect(model.calls).toEqual(stages);
    await panel.getByRole('button', { name: '刷新商品', exact: true }).click();
    await expect(panel).toContainText(freshStock.name);
    await panel.getByRole('tab', { name: '记录', exact: true }).click();
    await expect(panel).toContainText(stock.name);
    await shot(page, info, theme, 'records');
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await nextTurn(page, 2, '前往钟楼广场，与商户核对联络事项。');
    const completed = (await state(page)).system!;
    expect(completed.tasks).toContainEqual(expect.objectContaining({ id: 'first-task', status: 'completed' }));
    expect(completed.stats.find(stat => stat.id === 'points')?.value).toBe(41);
    expect(model.storyMessages[1]).toContain(names[template]);
    expect(model.storyMessages[1]).toContain(stock.name);
    await nextTurn(page, 3, '在广场等待下一桩约定。');
    expect((await state(page)).system?.tasks).toContainEqual(expect.objectContaining({ id: 'second-task', status: 'active' }));
    await nextTurn(page, 4, '留在广场，继续等候商户。');
    const final = await state(page);
    expect(final.system?.tasks).toContainEqual(expect.objectContaining({ id: 'second-task', status: 'failed' }));
    const { penaltyEnabled, penaltyPoints } = final.system!.taskRules;
    expect(final.system!.stats.find(stat => stat.id === 'points')?.value).toBe(41 - (penaltyEnabled ? penaltyPoints : 0));
    expect(final.system!.records.map(record => record.kind)).toEqual(expect.arrayContaining(['issued', 'completed', 'failed', 'redeemed', 'restocked']));
    expect(model.calls).toEqual([...stages, 'shop', ...stages, ...stages, ...stages]);
    await page.reload();
    await waitForCommittedTurn(page, 4);
    await expect(entry).toBeVisible();
    expect((await state(page)).system).toEqual(final.system);
    expect(model.calls).toHaveLength(17);
  });
}

test('手动刷新失败保留商品和原文，正常回合可继续', async ({ page, context }, info) => {
  const model = await bind(page, 'faction', info, false);
  const before = await state(page);
  const invalid = '本次进货未能整理成商品清单。';
  model.plan.shopText = invalid;
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: '打开系统面板' }).click();
  const panel = page.getByRole('dialog', { name: names.faction });
  await panel.getByRole('tab', { name: '商城', exact: true }).click();
  await panel.getByRole('button', { name: '刷新商品', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText('刷新失败');
  await panel.getByText('查看报错原文', { exact: true }).click();
  await expect(panel.getByLabel('模型输出原文')).toHaveText(invalid);
  await panel.getByRole('button', { name: '复制报错原文', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('已复制报错原文');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(invalid);
  expect(await state(page)).toEqual(before);
  expect(model.calls).toEqual([...stages, 'shop']);
  await page.keyboard.press('Escape');
  await nextTurn(page, 2, '前往钟楼广场，核对商户的联络事项。');
  expect((await state(page)).system?.tasks[0].status).toBe('completed');
  expect(model.calls).toEqual([...stages, 'shop', ...stages]);
});
