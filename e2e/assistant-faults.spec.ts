import type { Page, TestInfo } from '@playwright/test';
import { calls, closeError, data, plan, send, setup, stopped } from './helpers/actionRecovery';
import { ask, askTools, chat, open, prepare } from './helpers/assistantActions';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { expect, test } from './helpers/test';

const receipt = 'a840624a-f65b-40f9-a509-c0a93cde9745';
const notice = (page: Page) => page.getByRole('complementary', { name: '助手故障提醒' });
const capture = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: info.outputPath(name + '.png') });

async function mockFeedback(page: Page, failFirst = false) {
  const requests: { submissionId: string; feedback: { source: string; errors: unknown[] } }[] = [];
  await page.context().route('**/api/feedback', route => {
    requests.push(route.request().postDataJSON());
    if (failFirst && requests.length === 1) return route.fulfill({ status: 503, body: 'mock only' });
    return route.fulfill({ status: 201, json: { id: receipt } });
  });
  return requests;
}

async function fault(page: Page) {
  await plan(page, '401', 'world');
  await send(page);
  // The first three stages have independent writes. Only poll the final candidate after its mock request starts.
  await page.waitForFunction(() => Reflect.get(window, 'actionMock').calls.some((call: { stage: string }) => call.stage === 'world'));
  await expect.poll(async () => (await data(page)).draft.stageStatus.world).toBe('failed');
  await stopped(page);
  await closeError(page);
  await expect(notice(page)).toBeVisible();
}

test('轻提示只读检查，明确授权后只补算失败的场外阶段并核对正式回执', async ({ page }, info) => {
  const reports = await mockFeedback(page);
  const models = await prepare(page, () => '不应调用');
  await fault(page);
  const panel = notice(page);
  const before = await data(page);
  await capture(page, info, 'notice');
  await panel.getByText('查看原因').click();
  await expect(panel).toContainText('HTTP 401');
  await panel.getByText('尝试修复').click();
  const resume = panel.getByRole('button', { name: /继续未完成阶段并结算/ });
  await expect(resume).toBeEnabled();
  await expect(panel).toContainText('场外与网络');
  await capture(page, info, 'inspection');
  expect((await calls(page)).map(row => row.stage)).toEqual(['story', 'entities', 'variables', 'world']);
  expect(await data(page)).toEqual(before);
  await plan(page, 'ok');
  await resume.click();
  await expect(panel).toContainText('已完成本回合正式结算');
  const saved = await data(page);
  expect(saved.state.journal).toHaveLength(2);
  expect(saved.state.journal[1].story.narrative).toBe(before.draft.story.narrative);
  expect(saved.state.journal[1].turnId).toBe(before.draft.turnId);
  expect((await calls(page)).map(row => row.stage)).toEqual(['story', 'entities', 'variables', 'world', 'world']);
  expect(models).toHaveLength(0);
  expect(reports).toHaveLength(0);
  await capture(page, info, 'recovered');
});

test('技术报告可预览，附件需另选，提交失败不假报成功，模型离线时口语委托复用同一份报告', async ({ page, isMobile }, info) => {
  const reports = await mockFeedback(page, true);
  await setup(page);
  await fault(page);
  const panel = notice(page);
  await panel.getByText('提交反馈').click();
  await panel.getByText('预览发送内容').click();
  const preview = JSON.parse(await panel.locator('pre').innerText());
  expect(preview).toMatchObject({ source: 'assistant', errors: [{ httpStatus: 401, stage: 'world' }] });
  expect(JSON.stringify(preview)).not.toMatch(/沿江走一走|synthetic|attachments|save-a|channelId|message|主角在街边/);
  await capture(page, info, 'preview');
  await panel.getByText('手动选择附件').click();
  const form = page.getByRole('dialog', { name: '上报错误' });
  await expect(form.getByRole('checkbox')).toHaveCount(3);
  await expect(form.locator(':checked')).toHaveCount(0);
  await form.getByRole('button', { name: '关闭错误上报' }).click();
  expect(reports).toHaveLength(0);
  await panel.getByText('委托助手提交').click();
  await expect(panel).toContainText('无法确认是否送达');
  expect(reports[0].feedback).toEqual(preview);
  await panel.getByText('收起').click();
  await page.evaluate(() => sessionStorage.clear());
  await open(page, isMobile);
  await ask(page, '帮我把刚刚的报错反馈给作者');
  await expect(chat(page).locator('.assistant-answer')).toContainText(receipt);
  expect(reports).toHaveLength(2);
  expect(reports[1]).toEqual(reports[0]);
  expect(await calls(page)).toHaveLength(4);
  await capture(page, info, 'delegated');
});

test('三个本机开关独立生效，深度分析只发技术摘要，自动上报不依赖助手模型', async ({ page, isMobile }, info) => {
  const reports = await mockFeedback(page);
  const wires = await prepare(page, () => '请核对渠道授权状态。');
  await open(page, isMobile);
  await chat(page).getByText('API 设置').click();
  const prefs = page.getByRole('region', { name: '故障协助' });
  const reminders = prefs.getByLabel('主动故障提醒');
  const auto = prefs.getByLabel('自动错误上报');
  const deep = prefs.getByLabel('AI 深度故障分析');
  await expect(reminders).toBeChecked();
  await expect(auto).not.toBeChecked();
  await expect(deep).not.toBeChecked();
  await auto.check();
  await deep.check();
  await prefs.scrollIntoViewIfNeeded();
  await capture(page, info, 'options');
  await page.getByLabel('关闭 API 设置').click();
  await page.getByLabel('关闭智能助手').click();
  await fault(page);
  await notice(page).getByText('查看原因').click();
  await expect(notice(page)).toContainText('请核对渠道授权状态');
  await expect.poll(() => reports.length).toBe(1);
  expect(reports[0].feedback.source).toBe('automatic');
  expect(wires).toHaveLength(1);
  expect(wires[0].messages).toHaveLength(2);
  expect(wires[0].messages[1].content).toContain('HTTP 401');
  expect(JSON.stringify([reports, wires])).not.toMatch(/沿江走一走|synthetic|attachments|save-a|GAME_CONTEXT|主角在街边/);
  await capture(page, info, 'analysis');
  await notice(page).getByText('收起').click();
  await open(page, isMobile);
  await chat(page).getByText('API 设置').click();
  await reminders.uncheck();
  await auto.uncheck();
  await deep.uncheck();
  await page.reload();
  await waitForCommittedTurn(page, 1);
  await expect(page.getByTestId('story-reader')).toBeVisible();
  await open(page, isMobile);
  await chat(page).getByText('API 设置').click();
  for (const option of [reminders, auto, deep]) await expect(option).not.toBeChecked();
});

test('助手工具自身失败可委托上报，不外发聊天与工具参数', async ({ page, isMobile }) => {
  const reports = await mockFeedback(page);
  const wires = await prepare(page, (_, i) => i === 1
    ? askTools({ id: 'test', name: 'nonexistent_tool', args: { content: '绝密参数' } }) : '工具不可用');
  await open(page, isMobile);
  await ask(page, '检查我的私人记录');
  await expect(chat(page).locator('.assistant-answer')).toContainText('工具不可用');
  await notice(page).getByText('暂时忽略').click();
  await ask(page, '这个问题你帮我上报一下');
  await expect(chat(page).locator('.assistant-answer').last()).toContainText(receipt);
  expect(reports).toHaveLength(1);
  expect(reports[0].feedback).toMatchObject({ source: 'assistant', errors: [{ stage: 'assistant', code: 'tool_failed' }] });
  expect(JSON.stringify(reports)).not.toMatch(/绝密参数|私人记录|nonexistent_tool/);
  expect(wires).toHaveLength(2);
});

test('首页没有模型也可自动反馈助手自身配置错误，关闭提醒不阻止提交', async ({ page }) => {
  const reports = await mockFeedback(page);
  await page.goto('/');
  await open(page, false);
  await chat(page).getByText('API 设置').click();
  const prefs = page.getByRole('region', { name: '故障协助' });
  await prefs.getByLabel('主动故障提醒').uncheck();
  await prefs.getByLabel('自动错误上报').check();
  await page.getByLabel('关闭 API 设置').click();
  await ask(page, '只在我的会话里保留的私密内容');
  await expect.poll(() => reports.length).toBe(1);
  expect(reports[0].feedback).toMatchObject({ source: 'automatic', errors: [{ stage: 'assistant', classification: 'configuration' }] });
  expect(JSON.stringify(reports)).not.toContain('私密内容');
  await expect(notice(page)).toHaveCount(0);
  await ask(page, '帮我把刚刚的报错反馈给作者');
  await expect(chat(page).locator('.assistant-answer').last()).toContainText(receipt);
  expect(reports[1].feedback.source).toBe('assistant');
});
