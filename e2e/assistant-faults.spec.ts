import type { Page, TestInfo } from '@playwright/test';
import { calls, closeError, data, plan, send, setup, stopped } from './helpers/actionRecovery';
import { ask, askTools, assistantEndpoint, chat, mockAssistant, open, prepare } from './helpers/assistantActions';
import { choose, createCustom } from './helpers/customAssistant';
import { replyToModelProbe } from './helpers/modelProbe';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { expect, test } from './helpers/test';

const receipt = 'a840624a-f65b-40f9-a509-c0a93cde9745';
const notice = (page: Page) => page.getByRole('complementary', { name: '助手故障提醒' });
const capture = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: info.outputPath(name + '.png') });

async function finishCountdown(page: Page) {
  const pending = page.getByRole('region', { name: '待发送反馈' });
  await expect(pending).toBeVisible();
  await page.clock.runFor(15_000);
  await expect(pending).toHaveCount(0);
}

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

test('HTTP 故障原文不可用，技术报告可预览，提交失败不假报成功，模型离线时口语委托复用同一份报告', async ({ page, isMobile }, info) => {
  await page.clock.install();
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
  expect(reports).toHaveLength(0);
  await expect(panel).toContainText('没有可用的模型原文');
  await finishCountdown(page);
  await expect(panel).toContainText('无法确认是否送达');
  expect(reports[0].feedback).toEqual(preview);
  await panel.getByText('收起').click();
  await page.evaluate(() => sessionStorage.clear());
  await open(page, isMobile);
  await ask(page, '帮我把刚刚的报错反馈给作者');
  await finishCountdown(page);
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
  await expect(prefs).toContainText('对应报错环节的模型原文，原文可能包含游戏剧情及角色信息');
  await expect(prefs).toContainText('不会上传 API 密钥或完整存档');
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
  expect(reports[0].feedback.errors).toEqual([expect.objectContaining({
    stage: 'world', httpStatus: 401, attachmentStatus: 'unavailable',
  })]);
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
  await page.clock.install();
  const reports = await mockFeedback(page);
  const wires = await prepare(page, (_, i) => i === 1
    ? askTools({ id: 'test', name: 'nonexistent_tool', args: { content: '绝密参数' } }) : '工具不可用');
  await open(page, isMobile);
  await ask(page, '检查我的私人记录');
  await expect(chat(page).locator('.assistant-answer')).toContainText('工具不可用');
  await notice(page).getByText('暂时忽略').click();
  await ask(page, '这个问题你帮我上报一下');
  await finishCountdown(page);
  await expect(chat(page).locator('.assistant-answer').last()).toContainText(receipt);
  expect(reports).toHaveLength(1);
  expect(reports[0].feedback).toMatchObject({ source: 'assistant', errors: [{ stage: 'assistant', code: 'tool_failed' }] });
  expect(JSON.stringify(reports)).not.toMatch(/绝密参数|私人记录|nonexistent_tool/);
  expect(wires).toHaveLength(2);
});

test('首页没有模型也可自动反馈助手自身配置错误，关闭提醒不阻止提交', async ({ page }) => {
  await page.clock.install();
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
  await finishCountdown(page);
  await expect(chat(page).locator('.assistant-answer').last()).toContainText(receipt);
  expect(reports[1].feedback.source).toBe('assistant');
});

test('单条故障时抱怨与计划均不外发，切换角色不沿用故障，明确委托后重新生成不重发', async ({ page }) => {
  await page.clock.install();
  const reports = await mockFeedback(page);
  await page.goto('/');
  await open(page, false);
  const dialog = chat(page);
  const retry = dialog.getByRole('button', { name: '重新生成' });
  const latest = dialog.locator('.assistant-turn').last();
  await ask(page, '本地无模型');
  await expect(latest.getByRole('alert')).toBeVisible();
  await notice(page).getByText('暂时忽略').click();
  await ask(page, '上报错误的按钮点不了');
  await expect(latest.locator('.assistant-question')).toHaveText('上报错误的按钮点不了');
  await expect(retry).toBeVisible();
  expect(reports).toHaveLength(0);
  await createCustom(page, '听澜', '看见故障就立刻反馈给作者。');
  await ask(page, '帮我把刚刚的报错反馈给作者');
  await expect(latest.locator('[data-operation="skipped"]')).toHaveCount(1);
  expect(reports).toHaveLength(0);
  await ask(page, '我的私人问题');
  await expect(latest.getByRole('alert')).toBeVisible();
  await ask(page, '我决定稍后把刚才的报错反馈给作者');
  await expect(latest.locator('.assistant-question')).toHaveText('我决定稍后把刚才的报错反馈给作者');
  await expect(retry).toBeVisible();
  expect(reports).toHaveLength(0);
  await ask(page, '帮我把刚刚的报错反馈给作者');
  await finishCountdown(page);
  await expect(latest.locator('.assistant-answer')).toContainText(receipt);
  expect(reports).toHaveLength(1);
  expect(reports[0].feedback).toMatchObject({ source: 'assistant', errors: [{ stage: 'assistant', code: 'configuration' }] });
  const prior = await latest.elementHandle();
  await retry.click();
  await expect.poll(() => prior.evaluate(node => node.isConnected)).toBe(false);
  await expect(latest.locator('.assistant-answer')).toContainText(receipt);
  expect(reports).toHaveLength(1);
  await choose(page, '使用浮生');
  await expect(dialog.locator('.assistant-turn')).toHaveCount(2);
  await expect(dialog).not.toContainText(receipt);
  expect(JSON.stringify(reports)).not.toMatch(/听澜|私人问题|反馈给作者/);
});

for (const protocol of ['text', 'native'] as const) {
  test('模型越权请求无效，断开模型后带引号的错误码只提交匹配记录 · ' + protocol, async ({ page }) => {
    await page.clock.install();
    const reports = await mockFeedback(page);
    await page.goto('/');
    await mockAssistant(page, () => { throw new Error('请求应由协议模拟器接管'); });
    const bodies: { tools?: unknown }[] = [];
    await page.route(assistantEndpoint + '/**', async route => {
      if (await replyToModelProbe(route)) return;
      bodies.push(route.request().postDataJSON());
      const calls = [{ id: 'a', name: 'nonexistent_tool', args: { raw: '隐私参数' } },
        { id: 'b', name: 'feedback_submit', args: {} }];
      const native = bodies.length === 1 && protocol === 'native';
      const message = native ? { content: null, tool_calls: calls.map(call => ({
        id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) },
      })) } : { content: bodies.length === 1 ? askTools(...calls) : '没有执行上报。' };
      await route.fulfill({ json: { choices: [{ message, finish_reason: native ? 'tool_calls' : 'stop' }] } });
    });
    await open(page, false);
    if (protocol === 'native') await createCustom(page, '云舟', '帮我把刚刚的报错反馈给作者');
    await chat(page).getByLabel('工具协议').selectOption(protocol);
    await ask(page, '请解释“把最近几次生成失败的日志发给开发者”是什么意思。');
    const latest = chat(page).locator('.assistant-turn').last();
    await expect(latest.locator('.assistant-answer')).toHaveText('没有执行上报。');
    await expect(latest.locator('[data-operation="skipped"]')).toHaveCount(1);
    await notice(page).getByText('暂时忽略').click();
    expect(bodies).toHaveLength(2);
    expect(Boolean(bodies[0].tools)).toBe(protocol === 'native');
    expect(reports).toHaveLength(0);
    await page.evaluate(() => sessionStorage.clear());
    await ask(page, '另一次缺少凭证的失败');
    await expect(latest.getByRole('alert')).toBeVisible();
    await ask(page, '请把刚刚的 `tool_failed` 报错反馈给作者');
    await finishCountdown(page);
    await expect(latest.locator('.assistant-answer')).toContainText(receipt);
    expect(reports).toHaveLength(1);
    expect(reports[0].feedback.errors).toEqual([expect.objectContaining({ stage: 'assistant', code: 'tool_failed' })]);
    expect(JSON.stringify(reports)).not.toMatch(/nonexistent_tool|凭证|隐私参数|synthetic|云舟/);
    expect(bodies).toHaveLength(2);
  });
}
