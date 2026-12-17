import { expect, test } from './helpers/test';
import type { Page } from '@playwright/test';
import { openStageRaw, openWorkflowDiagnostics } from './helpers/gameLayout';
import { replyToModelProbe } from './helpers/modelProbe';

test.describe.configure({ timeout: 60_000 });
const leak = 'sk-live-SECRET-KEY https://evil.example/raw 供应商长错误说明';

async function seed(page: Page, literary = false) {
  await page.goto('/');
  await page.evaluate(async literary => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts', '/src/tests/fixtures/turn.ts', '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts', '/src/ui/settings/model.ts'];
    const [{ SaveRepository }, { worldState }, { completeDraft }, { defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }, { defaultSettings, settingsKey }] = await Promise.all(paths.map((p) => import(p)));
    const settings = defaultSettings();
    settings.prompts.minNarrativeChars = 5;
    settings.prompts.actionOptions = false;
    settings.runtime.failureAutoRetry = false;
    for (const summary of Object.values(settings.memory.summaries) as { automatic: boolean }[]) summary.automatic = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const channel = newChannel();
    const config = defaultAiConfig();
    channel.baseUrl = 'https://diag-ui.mock.invalid/v1';
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'story-model' };
    for (const stage of ['variables', 'world'] as const) config.routes[stage] = { mode: 'independent', channelId: channel.id, modelId: stage };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, 'synthetic-not-a-real-key');
    const repo = await SaveRepository.open();
    try {
      const state = worldState();
      state.protagonist.name = '诊断验收';
      await repo.create(state);
      await repo.commitTurn({ draft: await completeDraft(repo), nextAction: '', useVariableStage: true, useWorldStage: true });
    } finally { repo.close(); }
    if (literary) localStorage.setItem('heijin.story-presets.v1', JSON.stringify({
      enabled: true, selected: 'peinture-1118', packages: {},
    }));
  }, literary);
  await page.goto('/#game/save-a');
  await page.reload();
  await expect(page.getByTestId('story-reader')).toBeVisible();
}

for (const kind of ['上游响应协议', '正文输出结构'] as const) {
  test(`酒馆流式交付：运行日志与复制诊断区分${kind}异常`, async ({ page, context, isMobile }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await seed(page, true);
    const protocol = kind === '上游响应协议';
    const frame = (delta: object, finish_reason: string | null = null) =>
      'data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + '\n\n';
    const content = '<scratch>内部草稿</scratch><正文>站台迎来第一班电车。</正文><短期记忆>等车。</短期记忆><变量规划>[]</变量规划>';
    const call = { type: 'function', index: 0, id: 'private-call-id', function: {
      name: 'actual_content', arguments: JSON.stringify({ content }),
    } };
    let posts = 0;
    await page.route('https://diag-ui.mock.invalid/**', async route => {
      if (await replyToModelProbe(route)) return;
      posts++;
      expect(route.request().postDataJSON()).toMatchObject({ stream: true, tools: expect.arrayContaining([
        expect.objectContaining({ function: expect.objectContaining({ name: 'actual_content' }) }),
      ]) });
      await route.fulfill({ contentType: 'text/event-stream', body:
        frame({ role: 'assistant', reasoning_content: '前一帧推理' }) +
        frame({ ...(protocol ? { role: null, content: leak } : {}), tool_calls: [call] }) +
        frame({}, 'tool_calls') + 'data: [DONE]\n\n' });
    });
    await page.locator('#player-input').fill('查看站台时刻表');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    if (!isMobile) await openWorkflowDiagnostics(page);
    const scope = isMobile ? page.locator('dialog.mobile-diagnostics-sheet[open]') : page.locator('.workflow-diagnostics:not([hidden])');
    const log = scope.getByTestId('runtime-log');
    await expect(log).toContainText(protocol ? '上游响应协议异常' : '正文输出结构无法识别');
    await expect(log).not.toContainText(protocol ? 'structure_unrecognized' : 'wrapper_shape');
    await log.getByRole('button', { name: '复制此条', exact: true }).click();
    await expect(log).toContainText('已复制此条错误日志');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    const diagnostic = { phase: 'tool_parse', toolParse: {
      reason: 'wrapper_shape', issue: 'role', frame: { eventNumber: 2, choices: 1, role: 'null' },
    } };
    const expected = protocol ? { fieldPath: 'tavern.upstream.tool', diagnostic } : { storyRule: 'structure_unrecognized' };
    expect(JSON.parse(copied)).toMatchObject({ stage: 'story', code: 'invalid_output', ...expected });
    await log.getByRole('button', { name: '上报错误', exact: true }).click();
    const report = page.getByRole('dialog', { name: '上报错误', exact: true });
    await report.getByRole('checkbox', { name: '附带最近保留的报错环节模型原文' }).uncheck();
    await report.getByText('预览上传内容', { exact: true }).click();
    const preview = await report.getByRole('textbox', { name: '上传内容预览' }).inputValue();
    expect(JSON.parse(preview).errors).toMatchObject([{ stage: 'story', code: 'invalid_output', ...expected }]);
    if (protocol) {
      await report.getByRole('button', { name: '关闭错误上报' }).click();
      if (isMobile) {
        await scope.getByRole('tab', { name: '模型原文' }).click();
        await scope.getByText('查看四阶段模型完整原文', { exact: true }).click();
        await scope.locator('summary').filter({ hasText: /^正文模型原文/ }).click();
      } else await openStageRaw(page, 'story');
      await page.getByRole('button', { name: '复制本次诊断' }).click();
      await expect(page.getByText('已复制本次诊断', { exact: true })).toBeVisible();
      const stage = await page.evaluate(() => navigator.clipboard.readText());
      expect(JSON.parse(stage)).toMatchObject({ code: 'invalid_output', failureLayer: 'upstream',
        fieldPath: 'tavern.upstream.tool', candidateSaved: false, ...diagnostic });
      for (const marker of ['前一帧推理', '内部草稿', 'private-call-id', 'sk-live-SECRET-KEY', 'evil.example', '供应商长错误说明', 'synthetic-not-a-real-key']) {
        expect(copied).not.toContain(marker);
        expect(preview).not.toContain(marker);
        expect(stage).not.toContain(marker);
      }
    }
    expect(posts).toBe(1);
  });
}

test('桌面和手机：HTTP 200 的上游错误对象显示脱敏短信息和请求大小 @core', async ({ page }, info) => {
  const mobile = info.project.name === 'mobile';
  const providerFields = { signature: 'synthetic-diagnostic-signature',
    redacted_thinking: 'synthetic-diagnostic-thinking', encrypted_content: 'synthetic-diagnostic-encrypted' };
  await seed(page);
  await page.route('https://diag-ui.mock.invalid/**', async (route) => {
    if (await replyToModelProbe(route)) return;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...providerFields, error: { ...providerFields, code: 'rate_limit_exceeded', message: leak } }),
    });
  });
  await page.locator('#player-input').fill('到街边观察');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  const log = mobile ? page.locator('dialog.mobile-diagnostics-sheet[open]') : page.locator('.workflow-diagnostics');
  if (!mobile) await openWorkflowDiagnostics(page);
  else await expect(page.locator('dialog.mobile-diagnostics-sheet[open]')).toBeVisible();
  await expect(log.getByTestId('runtime-log')).toContainText('rejected');
  await expect(log).toContainText('服务拒绝了请求');
  await expect(log).toContainText('临时限流');
  await expect(log).toContainText('HTTP 200');
  await expect(log).toContainText('HTTP 成功响应里带有错误对象');
  await expect(log).toContainText('上游说明');
  await expect(log).toContainText('供应商长错误说明');
  await expect(log).not.toContainText('sk-live-SECRET-KEY');
  await expect(log).not.toContainText('evil.example');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { (window as typeof window & { diagnosticCopy?: string }).diagnosticCopy = text; } } }));
  await log.getByRole('button', { name: '复制此条', exact: true }).click();
  const copied = await page.evaluate(() => (window as typeof window & { diagnosticCopy?: string }).diagnosticCopy ?? '');
  expect(copied).toContain('rate_limit');
  expect(copied).toContain('upstreamError');
  expect(copied).toContain('requestChars');
  expect(copied).toContain('"code": "rejected"');
  expect(copied).not.toContain('sk-live-SECRET-KEY');
  expect(copied).not.toContain('evil.example');
  await page.screenshot({ path: `test-results/error-diagnostics-${info.project.name}.png`, fullPage: true });
  await log.getByRole('button', { name: '上报错误', exact: true }).click();
  const report = page.getByRole('dialog', { name: '上报错误', exact: true });
  await report.getByRole('checkbox', { name: '附带最近保留的报错环节模型原文' }).uncheck();
  await report.getByText('预览上传内容', { exact: true }).click();
  const preview = async () => JSON.parse(await report.getByRole('textbox', { name: '上传内容预览' }).inputValue());
  const withoutSamples = await preview();
  expect(withoutSamples.errors[0].diagnostic.upstreamError).toMatchObject({ code: 'rate_limit_exceeded' });
  expect(JSON.stringify(withoutSamples)).not.toContain('供应商长错误说明');
  await report.getByRole('checkbox', { name: '附带错误片段', exact: true }).check();
  const withSamples = await preview();
  expect(withSamples.errors[0].diagnostic.upstreamError.message).toContain('供应商长错误说明');
  expect(JSON.stringify(withSamples)).not.toContain('sk-live-SECRET-KEY');
  expect(JSON.stringify(withSamples)).not.toContain('evil.example');
  for (const marker of Object.entries(providerFields).flat()) {
    await expect(log).not.toContainText(marker);
    expect(copied).not.toContain(marker);
    expect(JSON.stringify(withSamples)).not.toContain(marker);
  }
});

test('请求期间更换或删除凭据时，错误片段与实际反馈遮蔽跨界前缀', async ({ page, isMobile }) => {
  const oldKey = 'synthetic-not-a-real-key';
  const prefix = 'synthetic-not';
  const submissions: unknown[] = [];
  const receipt = '91fa45a1-2f76-4e31-9af7-b353519154aa';
  let posts = 0;
  let release!: () => void;
  const rotate = new Promise<void>(resolve => { release = resolve; });
  await seed(page);
  await page.route('https://diag-ui.mock.invalid/**', async route => {
    if (await replyToModelProbe(route)) return;
    const request = route.request();
    expect(request.method()).toBe('POST');
    expect(request.headers().authorization).toBe('Bearer ' + oldKey);
    posts++;
    await rotate;
    await route.fulfill({ json: { error: { code: 'rate_limit_exceeded',
      message: '临时限流 ' + '界'.repeat(300 - '临时限流 '.length - prefix.length) + oldKey },
    } });
  });
  await page.route('**/api/feedback', route => {
    expect(route.request().headers().authorization).toBeUndefined();
    submissions.push(route.request().postDataJSON().feedback);
    return route.fulfill({ status: 201, json: { id: receipt } });
  });
  await page.locator('#player-input').fill('在街边观察');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect.poll(() => posts).toBe(1);
  try {
    const current = await page.evaluate(async ({ remove }) => {
      const paths = ['/src/services/ai/credentials.ts', '/src/services/ai/configuration.ts'];
      const [{ CredentialVault, browserCredentials }, { readAiConfig }] = await Promise.all(paths.map(path => import(path)));
      const channel = readAiConfig(localStorage).channels[0];
      const vault = new CredentialVault(sessionStorage, localStorage);
      if (remove) vault.delete(channel.id); else vault.set(channel.id, 'replacement-synthetic-browser-key');
      return browserCredentials();
    }, { remove: isMobile });
    expect(current).not.toContain(oldKey);
  } finally { release(); }

  if (!isMobile) await openWorkflowDiagnostics(page);
  const scope = isMobile ? page.locator('dialog.mobile-diagnostics-sheet[open]') : page.locator('.workflow-diagnostics:not([hidden])');
  const log = scope.getByTestId('runtime-log');
  await expect(log).toContainText('HTTP 200');
  await expect(log).toContainText('上游说明：临时限流');
  await expect.soft(log).not.toContainText(prefix);
  await log.getByRole('button', { name: '上报错误', exact: true }).click();
  const report = page.getByRole('dialog', { name: '上报错误', exact: true });
  await report.getByRole('checkbox', { name: '附带最近保留的报错环节公开思考' }).check();
  await report.getByRole('checkbox', { name: '附带错误片段', exact: true }).check();
  await report.getByText('预览上传内容', { exact: true }).click();
  const preview = await report.getByRole('textbox', { name: '上传内容预览' }).inputValue();
  const payload = JSON.parse(preview);
  expect(payload.errors[0]).toMatchObject({ code: 'rejected', diagnostic: {
    httpStatus: 200, upstreamClass: 'rate_limit', upstreamError: { code: 'rate_limit_exceeded',
      message: expect.stringContaining('临时限流') },
  } });
  expect.soft(preview).not.toContain(prefix);
  await report.getByRole('button', { name: '提交错误报告', exact: true }).click();
  await expect(report.getByRole('status')).toContainText(receipt);
  expect(submissions).toEqual([payload]);
  expect.soft(JSON.stringify(submissions)).not.toContain(prefix);
  expect(posts).toBe(1);
});
