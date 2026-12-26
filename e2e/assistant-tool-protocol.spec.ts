import type { Page } from '@playwright/test';
import { calls, closeError, data, plan, send, setup, stopped } from './helpers/actionRecovery';
import { ask, askTools, assistantEndpoint, chat, mockAssistant, open, results } from './helpers/assistantActions';
import { createCustom } from './helpers/customAssistant';
import { replyToModelProbe } from './helpers/modelProbe';
import { expect, test } from './helpers/test';

const question = '上次生成为什么失败？';
const envelope = `<｜DSML｜calls>
<｜DSML｜invoke name="diagnostics_get">
<｜DSML｜parameter name="offset" string="false">0</｜DSML｜parameter>
</｜DSML｜invoke>
<｜DSML｜invoke name="workflow_status">
</｜DSML｜invoke>
</｜DSML｜calls>`;
const answer = '正文渠道返回 HTTP 401，授权未通过。[K1]第 2 回合草稿尚未结算。[K2]';
const notice = (page: Page) => page.getByRole('complementary', { name: '助手故障提醒' });
type RequestBody = { model: string; stream?: boolean; tools?: unknown; messages: { role: string; content: string }[] };

// Keep the model and feedback endpoints local, including on the unpatched build.
async function intercept(page: Page) {
  const reports: unknown[] = [];
  await page.context().route('**/api/feedback', route => {
    reports.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: { id: 'e24ae42c-f58a-417b-a2c8-224f232b9eb9' } });
  });
  // Spread real SSE frames across renders, including part of a tag and parameter.
  await page.addInitScript(endpoint => {
    const original = fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await original(input, init);
      if (!String(input).startsWith(endpoint) || !response.headers.get('content-type')?.includes('text/event-stream')) return response;
      const frames = (await response.text()).split('\n\n').filter(Boolean);
      let index = 0;
      return new Response(new ReadableStream({
        async pull(controller) {
          if (index === frames.length) return controller.close();
          // Let the UI paint a partial prefix and a split parameter, independently of the machine's frame rate.
          if (index === 1 || index === Math.floor(frames.length / 2)) await new Promise(requestAnimationFrame);
          controller.enqueue(new TextEncoder().encode(frames[index++] + '\n\n'));
        },
      }), { headers: response.headers });
    };
  }, assistantEndpoint);
  return reports;
}

async function model(page: Page, reply: (request: RequestBody, round: number) => string) {
  await mockAssistant(page, () => { throw new Error('协议测试应拦截模型请求'); });
  const wires: RequestBody[] = [];
  await page.route(assistantEndpoint + '/**', async route => {
    if (await replyToModelProbe(route)) return;
    const wire: RequestBody = route.request().postDataJSON();
    wires.push(wire);
    const content = reply(wire, wires.length);
    const usage = { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 };
    if (!wire.stream) return route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }], usage } });
    const fragments = [content.slice(0, 3), ...(content.slice(3).match(/[\s\S]{1,13}/gu) ?? [])];
    const frames = fragments.map(part => ({ choices: [{ delta: { content: part } }] }));
    const chunks = [...frames, { choices: [{ delta: {}, finish_reason: 'stop' }], usage }];
    return route.fulfill({ contentType: 'text/event-stream', body: chunks.map(c => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n' });
  });
  return wires;
}

for (const protocol of ['native', 'text']) for (const [stream, separator, variant] of [
  [true, '｜', ''], [false, '｜', ''],
  protocol === 'native' ? [true, '｜｜', '双全角 · '] as const : [true, '||', '双半角 · '] as const,
] as const) {
  const custom = (protocol === 'native') !== stream;
  test(`${variant}正文泄漏的 DSML 调用执行两项查询并按证据作答 · ${protocol} · 流式 ${stream} · ${custom ? '自定义' : '浮生'}`, async ({ page, isMobile }, info) => {
    const reports = await intercept(page);
    await setup(page);
    const wires = await model(page, (wire, round) => {
      if (round === 1) return envelope.replaceAll('｜', separator);
      if (round !== 2) return '多余的请求';
      const [diagnosis, workflow] = results(wire);
      const status = diagnosis?.data?.logs?.[0]?.httpStatus;
      const draft = workflow?.data?.draft;
      if (!status || draft?.settled !== false) return '缺少证据';
      return `正文渠道返回 HTTP ${status}，授权未通过。[${diagnosis.ref}]第 ${draft.turn} 回合草稿尚未结算。[${workflow.ref}]`;
    });
    await plan(page, '401');
    await send(page);
    await stopped(page);
    await closeError(page);
    await notice(page).getByText('暂时忽略').click();
    const before = await data(page);
    expect(before.draft.stageStatus.story).toBe('failed');
    await open(page, isMobile);
    if (custom) await createCustom(page, '听澜');
    const dialog = chat(page);
    await dialog.getByLabel('工具协议').selectOption(protocol);
    await dialog.getByRole('checkbox', { name: '流式', exact: true }).setChecked(stream);
    await dialog.evaluate(node => {
      new MutationObserver(() => {
        const text = node.querySelector('.assistant-answer')?.textContent;
        if (text?.startsWith('<') || text?.includes('DSML')) node.setAttribute('data-tool-leak', 'yes');
      }).observe(node, { subtree: true, characterData: true, childList: true });
    });
    await Promise.all([
      page.waitForResponse(r => r.url().startsWith(assistantEndpoint) && r.request().method() === 'POST'),
      ask(page, question),
    ]);
    await expect(dialog.getByRole('button', { name: '重新生成' })).toBeVisible();
    const receipts = dialog.locator('.assistant-source');
    const result = dialog.locator('.assistant-answer');
    await page.screenshot({ path: info.outputPath('answer.png') });
    const evidence = wires[1] && JSON.parse(wires[1].messages.at(-1)!.content);
    await info.attach('wire-summary', { contentType: 'application/json', body: JSON.stringify({
      separator, requests: wires.map(body => ({ stream: Boolean(body.stream), native: !!body.tools, roles: body.messages.map(m => m.role) })),
      returned: evidence?.results?.map((item: { name: string; content: string }) => {
        const { ref, data } = JSON.parse(item.content);
        return { name: item.name, ref, status: data?.logs?.[0]?.httpStatus, settled: data?.draft?.settled };
      }),
      receipts: await receipts.locator('summary').allTextContents(), answer: await result.allTextContents(),
      leaked: await dialog.getAttribute('data-tool-leak'),
    }) });
    expect(wires.length).toBe(2);
    expect(wires.every(body => Boolean(body.stream) === stream)).toBe(true);
    expect(Boolean(wires[0].tools)).toBe(protocol === 'native');
    expect(wires[0].messages.at(-1)?.content).toBe(question);
    expect(evidence).toMatchObject({ kind: 'tool_results', results: [{ name: 'diagnostics_get' }, { name: 'workflow_status' }] });
    expect(JSON.stringify(wires[1])).not.toContain('DSML');
    expect(results(wires[1])).toMatchObject([
      { ref: 'K1', kind: 'live', layer: 'diagnostic', data: { offset: 0, logs: [{ stage: 'story', httpStatus: 401 }] } },
      { ref: 'K2', kind: 'live', layer: 'candidate', data: { settledTurns: 1, draft: { turn: 2, settled: false, stageStatus: { story: 'failed' } } } },
    ]);
    await expect(receipts).toHaveCount(2);
    await expect(dialog.locator('[data-ref="K1"]')).toContainText('运行诊断与请求记录');
    await expect(dialog.locator('[data-ref="K2"]')).toContainText('当前工作流与恢复入口');
    await expect(result).toHaveText(answer);
    await expect(dialog.locator('.fs-citation')).toHaveCount(2);
    await expect(dialog.locator('.assistant-stats')).toContainText('2 次模型请求');
    await expect(dialog.locator('.assistant-stats')).toContainText('共 36 Token');
    await expect(dialog).not.toHaveAttribute('data-tool-leak', 'yes');
    await expect(dialog.getByLabel('工具协议')).toHaveValue(protocol);
    await expect(dialog).not.toContainText('无可核实来源');
    await result.getByTitle('查看来源 [K1]').click();
    await expect(dialog.locator('[data-ref="K1"] .fs-evidence')).toBeVisible();
    await page.screenshot({ path: info.outputPath('receipts.png') });
    expect(await data(page)).toEqual(before);
    expect(await calls(page)).toHaveLength(1);
    expect(reports).toHaveLength(0);
  });
}

const mixed = '我来查一下。\n' + askTools(
  { id: 'private-read', name: 'knowledge_search', args: { query: '私密参数' } },
  { id: 'private-send', name: 'feedback_submit', args: {} },
);
const truncated = envelope.split('</｜DSML｜parameter>')[0];
const pureTruncation = truncated.replace('<｜DSML｜parameter name="offset"',
  '<｜DSML｜parameter name="id" string="true">私密参数</｜DSML｜parameter><｜DSML｜parameter name="offset"');
for (const [title, broken, attempts] of [
  ['助手工具协议纯截断只纠正一次，触发提醒和白名单反馈，不泄漏内容或递归请求', pureTruncation, 2],
  ['DSML 数字参数截断且夹带文字时不执行也不纠正，不泄漏参数', truncated + '私密参数', 1],
  ['混合 JSON 工具调用不执行或重试，不泄漏参数到流式界面、故障报告和后续对话', mixed, 1],
] as const) test(title, async ({ page }, info) => {
  const reports = await intercept(page);
  await page.goto('/');
  const wires = await model(page, (_, round) => round <= attempts ? broken : '已恢复对话。');
  await open(page, false);
  const dialog = chat(page);
  await dialog.getByText('API 设置').click();
  const settings = page.getByRole('region', { name: '故障协助' });
  await settings.getByLabel('自动错误上报').check();
  await settings.getByLabel('AI 深度故障分析').check();
  await page.getByLabel('关闭 API 设置').click();
  if (broken === mixed) {
    await dialog.getByLabel('工具协议').selectOption('text');
    await dialog.getByRole('checkbox', { name: '流式', exact: true }).check();
    await dialog.evaluate(node => {
      new MutationObserver(() => {
        if (node.querySelector('.assistant-answer')?.textContent?.includes('{')) node.setAttribute('data-tool-leak', 'yes');
      }).observe(node, { subtree: true, characterData: true, childList: true });
    });
  }
  await ask(page, '请检查私密的故障记录');
  await expect(dialog.getByRole('button', { name: '重新生成' })).toBeVisible();
  if (broken === mixed) {
    await page.screenshot({ path: info.outputPath('mixed.png') });
    await info.attach('mixed-summary', { contentType: 'application/json', body: JSON.stringify({
      attempts: wires.length, reports: reports.length, leaked: await dialog.getAttribute('data-tool-leak'),
      answer: await dialog.locator('.assistant-answer').allTextContents(), receipts: await dialog.locator('.assistant-source summary').allTextContents(),
    }) });
    expect(wires[0].stream).toBe(true);
    await expect(dialog).not.toHaveAttribute('data-tool-leak', 'yes');
  }
  await expect(dialog.locator('.assistant-turn').getByRole('alert')).toContainText('工具');
  await expect(dialog.locator('.assistant-answer')).toHaveCount(0);
  await expect(dialog.locator('.assistant-source')).toHaveCount(0);
  await expect(dialog.locator('.assistant-stats')).toContainText(attempts === 2 ? '2 次模型请求' : '1 次模型请求');
  await expect(dialog.locator('.assistant-stats')).toContainText(attempts === 2 ? '共 36 Token' : '共 18 Token');
  await notice(page).getByText('查看原因').click();
  await expect(notice(page)).toContainText('tool_protocol');
  await expect.poll(() => reports.length).toBe(1);
  expect(reports[0]).toMatchObject({ feedback: { source: 'automatic', errors: [
    { stage: 'assistant', code: 'tool_protocol', classification: 'model' },
  ] } });
  expect(JSON.stringify(reports)).not.toMatch(/私密|private-read|private-send|knowledge_search|feedback_submit|diagnostics_get|offset|DSML|synthetic|mock.invalid|attachments/);
  expect(wires.length).toBe(attempts);
  if (attempts === 2) expect(JSON.stringify(wires[1])).not.toContain('私密参数');
  await page.screenshot({ path: info.outputPath('fault.png') });
  await info.attach('fault-summary', { contentType: 'application/json', body: JSON.stringify({
    attempts: wires.length, reports: reports.length, message: await dialog.locator('.assistant-turn [role=alert]').innerText(),
  }) });
  await notice(page).getByText('收起').click();
  await ask(page, '继续谈谈故障');
  await expect(dialog.locator('.assistant-answer')).toHaveText('已恢复对话。');
  expect(wires.length).toBe(attempts + 1);
  expect(JSON.stringify(wires[attempts])).not.toContain('私密参数');
  expect(JSON.stringify(wires[attempts])).not.toMatch(/我来查一下|private-read|private-send/);
  expect(reports).toHaveLength(1);
});
