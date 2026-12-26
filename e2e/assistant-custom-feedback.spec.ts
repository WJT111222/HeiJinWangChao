import { writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { calls, closeError, data, plan, send, stopped } from './helpers/actionRecovery';
import { ask, chat, open, prepare } from './helpers/assistantActions';
import { choose, createCustom } from './helpers/customAssistant';
import { localFeedback } from './helpers/feedbackServer';
import { expect, test } from './helpers/test';

const order = '帮我把刚才的报错反馈给作者。';
const content = '<正文>主角在街边观察，';
const pending = (page: Page) => chat(page).getByRole('region', { name: '待发送反馈' });
const answer = (page: Page) => chat(page).locator('.assistant-turn').last().locator('.assistant-answer');

async function storyFailure(page: Page, mobile: boolean) {
  await page.clock.install();
  const wires = await prepare(page, () => '不应发起助手请求');
  await plan(page, 'incomplete');
  await send(page);
  await stopped(page);
  await closeError(page);
  await page.getByRole('complementary', { name: '助手故障提醒' }).getByText('暂时忽略').click();
  await open(page, mobile);
  return wires;
}

async function finish(page: Page) {
  await expect(pending(page)).toBeVisible();
  await page.clock.runFor(15_000);
  await expect(pending(page)).toHaveCount(0);
}

test('浮生受托附带真实失败原文，核对入库与后台详情，送达后不可撤回', { tag: '@core' }, async ({ page, isMobile }, info) => {
  const server = await localFeedback(page);
  try {
    const wires = await storyFailure(page, isMobile);
    const before = await data(page);
    await ask(page, '浮生，' + order);
    await expect(pending(page)).toContainText('模型原文一起发给作者');
    await expect(pending(page)).toContainText('秒后发送');
    await expect(pending(page).getByRole('button', { name: '不附带原文' })).toBeInViewport();
    await expect(pending(page).getByRole('button', { name: '取消反馈' })).toBeInViewport();
    await page.screenshot({ path: info.outputPath('delegated-offer.png') });
    expect(server.uploads).toEqual([]);
    await finish(page);
    await expect.poll(() => server.rows().length).toBe(1);
    const [row] = server.rows();
    await expect(answer(page)).toContainText(row.id);
    expect(server.uploads).toHaveLength(1);
    const [submission] = server.uploads;
    expect(submission.feedback).toMatchObject({ source: 'assistant', kind: 'error',
      errors: [{ ref: 1, stage: 'story', code: 'invalid_output', attachmentStatus: 'attached' }],
      attachments: [{ errorRef: 1, content }] });
    expect(JSON.stringify(submission)).not.toMatch(/按本轮行动继续|thinking|沿江走一走|synthetic|save-a|GAME_CONTEXT|反馈给作者/);
    expect(row.payload).toEqual(submission.feedback);
    await writeFile(info.outputPath('delegated-upload.json'), JSON.stringify({ submission, row }, null, 2));
    await page.screenshot({ path: info.outputPath('delegated-receipt.png') });
    await ask(page, '取消反馈');
    await expect(answer(page)).toContainText('已经发出的反馈无法撤回');
    expect(server.uploads).toHaveLength(1);
    expect(await calls(page)).toHaveLength(1);
    expect(wires).toHaveLength(0);
    expect(await data(page)).toEqual(before);
    await page.goto('/admin/feedback/' + row.id);
    const item = page.locator('#attachment-1');
    await expect(item).toContainText('已附带原文');
    await item.locator('summary').click();
    await expect(item.locator('pre')).toHaveText(content);
    await item.evaluate(el => el.scrollIntoView({ block: 'center' }));
    await page.screenshot({ path: info.outputPath('delegated-admin.png') });
  } finally { server.close(); }
});

test('自定义助手在玩家输入时暂停，口头取消附件后仅提交诊断，下一次恢复默认', { tag: '@core' }, async ({ page, isMobile }, info) => {
  const server = await localFeedback(page);
  try {
    const wires = await storyFailure(page, isMobile);
    await createCustom(page, '听澜');
    await ask(page, '听澜，' + order);
    await expect(pending(page)).toContainText('模型原文一起发给作者');
    await page.clock.runFor(12_000);
    await chat(page).getByLabel('向助手提问').fill('原文就');
    await page.clock.runFor(16_000);
    await expect(pending(page)).toContainText('已暂停');
    expect(server.uploads).toEqual([]);
    await page.screenshot({ path: info.outputPath('custom-paused.png') });
    await ask(page, '原文就别发了');
    await expect(pending(page)).toContainText('只发错误诊断');
    await finish(page);
    await expect.poll(() => server.rows().length).toBe(1);
    await expect(answer(page)).toContainText(server.rows()[0].id);
    expect(server.rows()[0].payload).toEqual(server.uploads[0].feedback);
    expect(server.uploads[0].feedback).toMatchObject({ errors: [{ ref: 1, stage: 'story', attachmentStatus: 'omitted' }] });
    expect(JSON.stringify(server.uploads[0])).not.toMatch(/attachments|街边观察|按本轮行动继续|听澜/);
    await ask(page, order);
    await expect(pending(page)).toContainText('模型原文一起发给作者');
    await finish(page);
    await expect.poll(() => server.rows().length).toBe(2);
    await expect(answer(page)).toContainText(server.rows()[1].id);
    expect(server.rows()[1].payload).toEqual(server.uploads[1].feedback);
    expect(server.uploads[1].feedback).toMatchObject({ attachments: [{ errorRef: 1, content }] });
    expect(wires).toEqual([]);
  } finally { server.close(); }
});

test('首次排除与快捷取消只发诊断，口头取消和快捷取消整次反馈均不提交', async ({ page, isMobile }) => {
  const server = await localFeedback(page);
  try {
    const wires = await storyFailure(page, isMobile);
    await ask(page, order);
    await pending(page).getByRole('button', { name: '取消反馈' }).click();
    await expect(answer(page)).toContainText('已取消本次反馈');
    await ask(page, order);
    await expect(pending(page)).toBeVisible();
    await ask(page, '先别上报');
    await expect(answer(page)).toContainText('已取消本次反馈');
    await page.clock.runFor(16_000);
    expect(server.uploads).toEqual([]);
    await ask(page, order + '只发错误信息。');
    await expect(pending(page)).toContainText('只发错误诊断');
    await finish(page);
    await expect(answer(page)).toContainText('反馈编号');
    await ask(page, order);
    await pending(page).getByRole('button', { name: '不附带原文' }).click();
    await expect(pending(page)).toContainText('只发错误诊断');
    await finish(page);
    await expect(answer(page)).toContainText('反馈编号');
    expect(server.uploads).toHaveLength(2);
    expect(server.uploads[1]).toEqual(server.uploads[0]);
    expect(server.rows()).toHaveLength(1);
    expect(server.rows()[0].payload).toMatchObject({ errors: [{ stage: 'story', attachmentStatus: 'omitted' }] });
    expect(JSON.stringify(server.uploads)).not.toMatch(/attachments|街边观察|按本轮行动继续/);
    expect(wires).toEqual([]);
  } finally { server.close(); }
});

test('待发送时切换助手、关闭会话或刷新不会继续委托', async ({ page, isMobile }) => {
  const server = await localFeedback(page);
  try {
    const wires = await storyFailure(page, isMobile);
    await createCustom(page, '听澜');
    await ask(page, order);
    await expect(pending(page)).toBeVisible();
    await choose(page, '使用浮生');
    await ask(page, order);
    await expect(pending(page)).toBeVisible();
    await chat(page).getByLabel('关闭智能助手').click();
    await expect(chat(page)).toHaveCount(0);
    await page.clock.runFor(16_000);
    await open(page, isMobile);
    await ask(page, order);
    await expect(pending(page)).toBeVisible();
    await page.reload();
    await page.clock.runFor(16_000);
    expect(server.uploads).toEqual([]);
    expect(server.rows()).toEqual([]);
    expect(wires).toEqual([]);
  } finally { server.close(); }
});

test('会话内的故障提醒共用口头取消，提醒被设置遮挡时不能静默发送', async ({ page }) => {
  const server = await localFeedback(page);
  try {
    await page.clock.install();
    await page.goto('/');
    await open(page, false);
    await ask(page, '当前没有配置模型');
    const notice = page.getByRole('complementary', { name: '助手故障提醒' });
    await notice.getByText('提交反馈').click();
    await notice.getByText('委托助手提交').click();
    await expect(pending(page)).toContainText('没有可用的模型原文');
    await chat(page).getByRole('button', { name: 'API 设置', exact: true }).click();
    const close = page.getByLabel('关闭 API 设置');
    await expect(close).toBeVisible();
    await page.clock.runFor(16_000);
    await close.click();
    await expect(pending(page)).toBeVisible();
    await ask(page, '不用发了');
    await expect(notice).toContainText('已取消本次反馈');
    await page.clock.runFor(16_000);
    expect(server.uploads).toEqual([]);
    expect(server.rows()).toEqual([]);
  } finally { server.close(); }
});
