import type { Page, TestInfo } from '@playwright/test';
import { expect, test } from './helpers/test';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { clock, cmd, configure, createBoundGame, mockSystemModel, nextTurn, shot, stages, state } from './helpers/systemFlow';

type Template = 'faction' | 'checkin';
const names = { faction: '黑道养成系统', checkin: '打卡签到系统' } as const;
const stock = { id: 'notebook', name: '线装笔记本', description: '夹页留着一张街区便笺，用来记下沿途的消息。', price: 5,
  delivery: { kind: 'item', name: '线装笔记本', quantity: 1, category: 'tool' } };
const costlyStock = { ...stock, id: 'leather-bag', name: '皮革公文包', price: 60, description: '加固的内袋能放下整本账册。',
  delivery: { ...stock.delivery, name: '皮革公文包' } };
const freshStock = { ...stock, id: 'pen', name: '黄铜钢笔', description: '小巧的钢笔，笔帽有些斑驳。',
  delivery: { ...stock.delivery, name: '黄铜钢笔' } };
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

async function bind(page: Page, template: Template, info: TestInfo, evidence: boolean) {
  const theme = template === 'faction' ? 'night' : 'day';
  await configure(page, theme);
  const narratives = [
    '十一月八日上午九点，林舟穿过早市。只有她听见了那道声音，约定从此刻开始。',
    '林舟走进钟楼广场，和商户核对了街区的联络事项。钟面上的分针轻轻一动。',
    '路口又响起自行车的铃声。林舟停在钟楼下，把下一桩约定写在纸上。',
    '她留在广场等候迟到的商户，抬头时已经错过了花街的约定。',
  ];
  const model = await mockSystemModel(page, {
    narrative: turn => narratives[turn - 1], scene: turn => sceneCommands(template, turn),
    entities: turn => turn === 1 ? [cmd('locations[clock-plaza]', { name: '钟楼广场' }), cmd('locations[flower-gate]', { name: '花街门楼' })] : [],
    shop: '本次到货如下。\n```json\n' + JSON.stringify({ products: [freshStock] }) + '\n```\n已清点。',
  });
  await createBoundGame(page, names[template], async () => {
    await page.getByLabel('初始积分', { exact: true }).fill('30');
    await page.getByLabel('发任务间隔（游戏小时）', { exact: true }).fill('0');
  }, evidence ? () => shot(page, info, theme, 'creation') : undefined);
  expect(model.calls).toEqual(stages);
  return model;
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
  test(`${names[template]}四回合：任务完成、到期、兑换与手动进货`, { tag: '@ui-webkit' }, async ({ page, isMobile }, info) => {
    test.setTimeout(120_000);
    const theme = template === 'faction' ? 'night' : 'day';
    if (template === 'checkin') await page.emulateMedia({ reducedMotion: 'reduce' });
    const model = await bind(page, template, info, true);
    const entry = page.getByRole('button', { name: '打开系统面板' });
    await shot(page, info, theme, 'entry');
    const notice = page.getByRole('region', { name: '系统提示' });
    await expect(notice).toBeVisible();
    await expect(notice.getByRole('heading', { name: '叮——' })).toBeVisible();
    await notice.scrollIntoViewIfNeeded();
    await shot(page, info, theme, 'notice', notice);
    await entry.click();
    const panel = page.getByRole('dialog', { name: names[template] });
    await expect(panel.getByText('SYSTEM // 仅你可见')).toBeVisible();
    if (template === 'checkin') {
      await expect(notice).toHaveCSS('animation-name', 'none');
      await expect(panel).toHaveCSS('animation-name', 'none');
    }
    await expect.poll(() => panel.evaluate((node, bottomSheet) => {
      const box = node.getBoundingClientRect();
      return bottomSheet ? Math.abs(innerHeight - box.bottom) : Math.abs((box.top + box.bottom) / 2 - innerHeight / 2);
    }, isMobile)).toBeLessThan(2);
    await panel.getByRole('tab', { name: '任务', exact: true }).click();
    await expect(panel.getByText('倒计时', { exact: true })).toBeVisible();
    await expect(panel.getByText('失败惩罚', { exact: true })).toHaveCount(template === 'faction' ? 1 : 0);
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
    if (isMobile) await panel.getByRole('button', { name: '关闭系统面板' }).click();
    else await page.keyboard.press('Escape');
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
