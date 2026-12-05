import { createServer } from 'node:http';
import type { Server, ServerResponse } from 'node:http';
import { test, expect } from './helpers/test';
import type { Page, TestInfo } from '@playwright/test';
import { deepSeekUntagged, recoveryPlanning, recoveryTransition, recoveryNarrative, recoverySummary, recoveryGuide, recoveryActions, recoveryTail, inlineRecoveryOutput, inlineRecoveryNarrative, inlineRecoveryTransition, missingNarrativeCloseOutput } from '../src/tests/fixtures/storyRecovery';
import { playerActions, playerNarrative, playerPreface, playerSummary, playerUnclosedReply } from '../src/tests/fixtures/storyUnclosedPlayerReply';
import { closeWorkflowSheet, openGameTools, openStageRaw, openWorkflowStage, workflowTrigger, openTurnTools } from './helpers/gameLayout';

let server: Server, response: ServerResponse | undefined, baseUrl: string, calls: number;
const key = 'fictional-stream-browser-key';
const native = '供应商实际公开思考：核对既有场景。';
const frame = (delta: Record<string, string>) => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n';
function send(text: string, thought = false) {
  if (!response) throw new Error('missing mock stream');
  // Byte writes include Chinese UTF-8 boundaries; tags are independently split by each test.
  const bytes = Buffer.from(frame({ [thought ? 'reasoning_content' : 'content']: text }));
  for (let i = 0; i < bytes.length; i += 3) response.write(bytes.subarray(i, i + 3));
}
function finish(endMarker = 'data: [DONE]\n\n') {
  response!.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n' + endMarker);
}
test.beforeEach(async ({ page }) => {
  calls = 0; response = undefined;
  await page.route('https://**', route => route.abort());
  server = createServer(async (request, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'content-type,authorization');
    if (request.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    for await (const chunk of request) { void chunk; /* Never log credentials or prompt contents. */ }
    calls++; response = res;
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.flushHeaders();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('missing port');
  baseUrl = `http://127.0.0.1:${address.port}/v1`;
});
test.afterEach(async () => {
  server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  expect(calls).toBe(1);
});
async function seed(page: Page, timeout = 120, minimum = 1) {
  await page.goto('/');
  await page.evaluate(async ({ baseUrl, key, timeout, minimum }) => {
    const p = ['/src/services/storage/saveRepository.ts','/src/tests/fixtures/game.ts','/src/domain/drafts.ts','/src/ui/settings/model.ts','/src/services/ai/configuration.ts','/src/services/ai/credentials.ts'];
    const [{ SaveRepository }, { game }, { createTurnDraft }, { defaultSettings, settingsKey }, { defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }] = await Promise.all(p.map(path => import(path)));
    const repo = await SaveRepository.open();
    await repo.create(game()); await repo.saveDraft(createTurnDraft('save-a', 0, 'tag-recovery', 'regular', '核对眼前的笔记', false, false), null); repo.close();
    const settings = defaultSettings(); settings.prompts.minNarrativeChars = minimum; settings.prompts.actionOptions = true; settings.runtime.timeoutSeconds = timeout;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const channel = newChannel('deepseek'), config = defaultAiConfig(); channel.baseUrl = baseUrl; channel.defaultModel = 'mock-stream';
    config.channels = [channel]; config.routes.story = { channelId: channel.id, modelId: '' };
    saveAiConfig(localStorage, config); new CredentialVault(sessionStorage, localStorage).set(channel.id, key);
  }, { baseUrl, key, timeout, minimum });
  await page.goto('/#game/save-a'); await page.reload(); await openGameTools(page);
  return stored(page);
}
async function stored(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try { return await repo.loadGame('save-a'); } finally { repo.close(); }
  });
}
async function expectRejectedWithoutCandidate(page: Page, before: Awaited<ReturnType<typeof stored>>, partial?: string) {
  await expect.poll(async () => (await stored(page)).draft?.stageStatus.story).toBe('failed');
  const failed = await stored(page);
  expect(failed).toEqual({ ...before, draft: {
    ...before.draft, draftRevision: before.draft.draftRevision + 1,
    stageStatus: { ...before.draft.stageStatus, story: 'failed' },
    storyPartial: partial === undefined ? undefined : { text: partial, storyRevision: before.draft.storyRevision, continuations: 0, writing: expect.objectContaining({ source: 'native' }) },
    failures: [{ stage: 'story', attempt: 1, storyRevision: before.draft.storyRevision,
      errorCode: 'invalid_output', retryable: false }],
  } });
  return failed;
}
async function start(page: Page) {
  await openWorkflowStage(page, 'story');
  if ((page.viewportSize()?.width ?? 0) <= 900) {
    await closeWorkflowSheet(page);
    await openTurnTools(page);
  }
  await page.getByRole('button', { name: '生成本回合正文', exact: true }).click();
  await expect.poll(() => Boolean(response)).toBe(true);
  await closeTools(page);
  if ((page.viewportSize()?.width ?? 0) > 900) await workflowTrigger(page).click();
}
async function closeTools(page: Page) {
  const tools = page.getByRole('button', { name: '回合操作', exact: true });
  if (await tools.isVisible() && await tools.getAttribute('aria-expanded') === 'true') await tools.click();
}
async function closeDiagnostics(page: Page) {
  await closeTools(page);
  const dialog = page.getByRole('dialog', { name: '重试与变更详情', exact: true });
  if (await dialog.isVisible()) await page.keyboard.press('Escape');
}
async function shot(page: Page, info: TestInfo, name: string) {
  await info.attach(`${info.project.name}-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
}

async function raw(page: Page, expected: string, info: TestInfo, name: string) {
  await closeDiagnostics(page); const panel = await openStageRaw(page, 'story');
  const box = panel.getByRole('textbox', { name: '正文模型完整原文', exact: true });
  await expect(panel.locator('textarea')).toHaveCount(1);
  // 安全诊断有自己的 pre；模型原文只在可选择、可复制的文本框中完整呈现。
  expect(await panel.locator('pre').allTextContents()).not.toContain(expected);
  await expect(box).toHaveAttribute('readonly', ''); await expect(box).toHaveValue(expected);
  await expect(panel.getByLabel('供应商公开原生思考全文')).toHaveCount(0);
  await box.focus(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('ControlOrMeta+C');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
  await box.evaluate(el => { const input = el as HTMLTextAreaElement; input.setSelectionRange(0, 0); input.scrollTop = 0; input.blur(); });
  await shot(page, info, name);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  return { box, panel };
}
async function expectFailedInspection(panel: ReturnType<Page['locator']>, storyRule?: string) {
  const diagnostic = panel.getByText('本次正文响应诊断', { exact: true }).locator('..').locator('pre');
  await expect(diagnostic).toBeAttached();
  expect(JSON.parse((await diagnostic.textContent())!)).toMatchObject({ code: 'invalid_output', status: 'failed',
    storyValidated: false, candidateSaved: false, ...(storyRule ? { storyRule } : {}) });
}
test.beforeEach(async ({ context }) => { await context.grantPermissions(['clipboard-read', 'clipboard-write']); });

test('DeepSeek真实掉标签结构：Step0–15+明确转入句+旁白+全部尾块，一次请求安全恢复', async ({ page }, info) => {
  const before = await seed(page); await start(page); const reader = page.getByTestId('story-reader');
  send(native, true); await expect(reader).toContainText(native);
  const prefix = recoveryPlanning + '\n\n' + recoveryTransition + '\n\n';
  send(prefix); await expect(reader).not.toContainText('规划独有标记');
  send(recoveryNarrative.slice(0, 30)); await expect(reader.getByTestId('stream-narrative')).toHaveCount(0);
  await expect(reader).not.toContainText('站台边的雨声'); // No boundary guessing during streaming.
  send(deepSeekUntagged.slice(prefix.length + 30)); finish();
  await expect(page.getByRole('article', { name: '流式正文预览', exact: true })).toHaveCount(0);
  const saved = await stored(page); expect(saved.state).toEqual(before.state);
  expect(saved.draft?.story).toEqual({ turnKind: 'regular', narrative: recoveryNarrative, summary: recoverySummary,
    variableGuide: recoveryGuide, variableGuideRaw: JSON.stringify(recoveryGuide), actionOptions: recoveryActions });
  expect(saved.draft?.storyRevision).toBe(1); expect(saved.draft?.draftRevision).toBe(1);
  await expect(reader).toContainText('站台边的雨声'); await expect(reader).not.toContainText('规划独有标记');
  await expect(reader).not.toContainText(recoveryTransition); await expect(reader).not.toContainText(native);
  await shot(page, info, 'recovered-novel');
  await raw(page, native + deepSeekUntagged, info, 'untouched-recovery-raw');
  expect(await stored(page)).toEqual(saved);
  await page.reload(); await openGameTools(page); const cleared = await openStageRaw(page, 'story');
  await expect(cleared).toContainText('没有可恢复的模型原文'); expect(await stored(page)).toEqual(saved);
});

test('可选thinking：无项目规划时标签正文仍实时显示，空白边界和完整原文不变', async ({ page }, info) => {
  const before = await seed(page); await start(page); const reader = page.getByTestId('story-reader');
  send('<正'); await expect(reader.getByRole('region', { name: '项目 thinking 内容', exact: true })).toHaveCount(0);
  send('文>'); await expect(reader.getByTestId('stream-narrative')).toHaveText('');
  send(recoveryNarrative.slice(0, 35)); await expect(reader.getByTestId('stream-narrative')).toHaveText(recoveryNarrative.slice(0, 35));
  await shot(page, info, 'optional-thinking-stream');
  send(recoveryNarrative.slice(35) + '</正文>' + recoveryTail); finish();
  await expect(page.getByRole('article', { name: '流式正文预览', exact: true })).toHaveCount(0);
  const saved = await stored(page); expect(saved.state).toEqual(before.state);
  expect(saved.draft?.story).toEqual({ turnKind: 'regular', narrative: recoveryNarrative, summary: recoverySummary,
    variableGuide: recoveryGuide, variableGuideRaw: JSON.stringify(recoveryGuide), actionOptions: recoveryActions });
  await raw(page, '<正文>' + recoveryNarrative + '</正文>' + recoveryTail, info, 'optional-thinking-raw');
  expect(await stored(page)).toEqual(saved);
});

test('同行双旁白：元指令引用标签后同句号起小说，1500字严格通过且原文不变', async ({ page }, info) => {
  const before = await seed(page, 120, 1500); await start(page);
  const reader = page.getByTestId('story-reader'), responseText = inlineRecoveryOutput();
  send(native, true); send(recoveryPlanning + '\n\n' + inlineRecoveryTransition);
  await expect(reader).not.toContainText('规划独有标记'); await expect(reader).not.toContainText('段落以');
  send('【旁'); send('白】' + inlineRecoveryNarrative.slice('【旁白】'.length));
  await expect(reader.getByTestId('stream-narrative')).toHaveCount(0);
  send('\n' + recoveryTail); finish();
  await expect(page.getByRole('article', { name: '流式正文预览', exact: true })).toHaveCount(0);
  const saved = await stored(page); expect(saved.state).toEqual(before.state);
  expect(saved.draft?.story).toEqual({ turnKind: 'regular', narrative: inlineRecoveryNarrative, summary: recoverySummary,
    variableGuide: recoveryGuide, variableGuideRaw: JSON.stringify(recoveryGuide), actionOptions: recoveryActions });
  expect(Array.from(saved.draft!.story!.narrative.replace(/\s/gu, '')).length).toBeGreaterThanOrEqual(1500);
  await expect(reader).not.toContainText('段落以'); await expect(reader).not.toContainText('规划独有标记');
  await reader.evaluate(el => { el.scrollTop = 0; }); await shot(page, info, 'inline-recovered-novel');
  const { box } = await raw(page, native + responseText, info, 'inline-complete-raw');
  // Locate the known fixture substring for the screenshot, never for recovery.
  await box.evaluate((el, needle) => {
    const area = el as HTMLTextAreaElement, position = area.value.indexOf(needle);
    if (position < 0) throw new Error('missing inline fixture boundary');
    const mirror = document.createElement('div'), style = getComputedStyle(area);
    for (const property of ['font', 'line-height', 'letter-spacing', 'padding', 'white-space', 'word-break', 'overflow-wrap', 'tab-size'])
      mirror.style.setProperty(property, style.getPropertyValue(property));
    Object.assign(mirror.style, { position: 'fixed', visibility: 'hidden', boxSizing: 'border-box', width: `${area.clientWidth}px` });
    mirror.append(document.createTextNode(area.value.slice(0, position)));
    const marker = document.createElement('span'); marker.textContent = needle; mirror.append(marker);
    document.body.append(mirror);
    area.scrollTop = marker.getBoundingClientRect().top - mirror.getBoundingClientRect().top - area.clientHeight / 3;
    mirror.remove();
  }, '1500。【旁白】');
  await expect.poll(() => box.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await shot(page, info, 'inline-actual-boundary');
  expect(await stored(page)).toEqual(saved);
});

test('同行短正文：准确显示低于1500的实际小说字数，不猜缺标签、不补字、不保存', async ({ page }, info) => {
  const before = await seed(page, 120, 1500); await start(page);
  const output = inlineRecoveryOutput(recoveryNarrative); send(output); finish();
  await expect(page.getByRole('article', { name: '流式正文预览', exact: true })).toHaveCount(0);
  const failed = await expectRejectedWithoutCandidate(page, before);
  const { panel } = await raw(page, output, info, 'inline-short-rejected-raw');
  await expectFailedInspection(panel, 'narrative_short');
  await expect(panel).toContainText(`实际：${Array.from(recoveryNarrative.replace(/\s/gu, '')).length} 字符`);
  await expect(panel).toContainText('最低要求：1500 字符');
  expect(await stored(page)).toEqual(failed);
});

test('PR150 DeepSeek 中转 stop 后 EOF：原生思考分离、无项目thinking且缺正文闭合，一次请求保存且阅读只含小说', async ({ page }, info) => {
  const before = await seed(page, 120, 1500); await start(page); const reader = page.getByTestId('story-reader');
  send(native, true); await expect(reader).toContainText(native);
  send('<正'); send('文>' + inlineRecoveryNarrative.slice(0, 35));
  await expect(reader.getByTestId('stream-narrative')).toContainText('站台边的雨声');
  await expect(reader).not.toContainText(native);
  send(inlineRecoveryNarrative.slice(35) + '\n<短期');
  send(recoveryTail.slice('<短期'.length)); finish('');
  await expect(page.getByRole('article', { name: '流式正文预览', exact: true })).toHaveCount(0);
  const saved = await stored(page); expect(saved.state).toEqual(before.state);
  expect(saved.draft?.story).toEqual({ turnKind: 'regular', narrative: inlineRecoveryNarrative, summary: recoverySummary,
    variableGuide: recoveryGuide, variableGuideRaw: JSON.stringify(recoveryGuide), actionOptions: recoveryActions });
  expect(saved.draft?.draftRevision).toBe(before.draft!.draftRevision + 1);
  await expect(reader).not.toContainText(native); await expect(reader).not.toContainText(recoverySummary);
  await reader.evaluate(el => { el.scrollTop = 0; }); await shot(page, info, 'pr150-sse-repaired-novel');
  await raw(page, native + missingNarrativeCloseOutput, info, 'pr150-sse-untouched-raw');
  expect(await stored(page)).toEqual(saved);
});

for (const [name, brokenTag] of [['slashes', '<//正文>'], ['backslash', '<\\正文>'], ['prefix-colon', '<:正文>']] as const) {
  test(`PR150 DeepSeek SSE损坏闭合 ${name}：拒绝补全，保留失败原文及未完成正文`, async ({ page }, info) => {
    const before = await seed(page, 120, 1500); await start(page);
    const output = missingNarrativeCloseOutput.replace('<短期记忆>', `${brokenTag}<短期记忆>`);
    send(native, true); send(output); finish();
    await expect(page.getByRole('article', { name: '流式正文预览', exact: true })).toHaveCount(0);
    const saved = await expectRejectedWithoutCandidate(page, before, output);
    const partial = page.getByRole('article', { name: '未完成的正文' });
    await expect(partial).toContainText('未完成');
    await expect(partial.getByRole('button', { name: '复制已写内容' })).toBeVisible();
    const { panel } = await raw(page, native + output, info, `pr150-rejected-${name}-raw`);
    await expectFailedInspection(panel, 'tag_unclosed');
    await expect(panel).toContainText('标签：<正文>');
    expect(await stored(page)).toEqual(saved);
  });
}

for (const [name, brokenTag] of [['question', '<正文?bad>'], ['colon', '<正文：>'], ['closing', '</正文?broken>']] as const) {
  test(`损坏保留标签 ${name}：拒绝恢复、不写草稿，统一原文完整可复制`, async ({ page }, info) => {
    const before = await seed(page, 120, 1500); await start(page);
    const output = inlineRecoveryOutput().replace('Step 7｜', brokenTag + '\nStep 7｜');
    send(output); finish();
    await expect(page.getByRole('article', { name: '流式正文预览', exact: true })).toHaveCount(0);
    const failed = await expectRejectedWithoutCandidate(page, before);
    const { panel } = await raw(page, output, info, `malformed-${name}-raw`);
    await expectFailedInspection(panel);
    expect(await stored(page)).toEqual(failed);
  });
}

for (const mode of ['ambiguous', 'time', 'event'] as const) {
  test(`恢复验证 ${mode}：核对正文边界与变量参考`, async ({ page }, info) => {
    const before = await seed(page); await start(page);
    let output = deepSeekUntagged;
    if (mode === 'ambiguous') output = output.replace('### Step 12｜', '### Step 13｜');
    else {
      const guide = mode === 'time' ? [{ group: 'time', subjectHint: 'time:end', observedFact: '2026-10-18T07:00:00+08:00' }]
        : [{ group: 'event', observedFact: '不存在的事件', eventNarration: { eventId: 'absent-event', mode: 'enter', at: '2026-10-18T08:00:00+08:00' } }];
      output = output.replace(/<变量规划>[\s\S]*?<\/变量规划>/, '<变量规划>' + JSON.stringify(guide) + '</变量规划>');
    }
    send(output); finish(); await expect(page.getByRole('article', { name: '流式正文预览', exact: true })).toHaveCount(0);
    if (mode !== 'ambiguous') {
      await expect.poll(async () => (await stored(page)).draft.stageStatus.story).toBe('ready');
      const saved = await stored(page);
      expect(saved.state).toEqual(before.state);
      expect(saved.draft.story.narrative).toBe(recoveryNarrative);
      if (mode === 'event') expect(saved.draft.story.variableGuide).toEqual([]);
      expect(saved.draft.story.variableGuideRaw).toBe(output.match(/<变量规划>(.*?)<\/变量规划>/s)![1]);
      return;
    }
    await expect.poll(async () => (await stored(page)).draft.failures.length).toBeGreaterThan(0);
    const failed = await stored(page);
    expect(failed.state).toEqual(before.state);
    expect(failed.draft.story).toEqual(before.draft.story);
    expect(failed.draft.stageStatus.story).not.toBe('ready');
    const { panel } = await raw(page, output, info, `rejected-${mode}-raw`);
    await expectFailedInspection(panel);
    expect(await stored(page)).toEqual(failed);
  });
}

test('DeepSeek 正常结束的正文尾标签补全，行动选项去掉占位行且原文保真', { tag: '@core' }, async ({ page }, info) => {
  const before = await seed(page, 120, 1000);
  await start(page);
  const options = ['询问值班员', '查看告示', '在原地等等', '走到门边', '打开手机'];
  const responseText = `<thinking></thinking><正文>${inlineRecoveryNarrative}</正文><短期记忆>${recoverySummary}</短期记忆><行动选项>每行一条短行动：\n${options.join('\n')}\n第六条实际行动\n</行动选`;
  send(responseText);
  finish();
  await expect.poll(async () => (await stored(page)).draft?.story?.actionOptions).toEqual(options);
  const saved = await stored(page);
  expect(saved.state).toEqual(before.state);
  expect(saved.draft?.story?.narrative).toBe(inlineRecoveryNarrative);
  const { panel } = await raw(page, responseText, info, 'tail-recovery-raw');
  await panel.getByText('本次正文响应诊断', { exact: true }).click();
  const report = await panel.locator('pre').textContent();
  expect(JSON.parse(report!)).toMatchObject({
    storyFormatting: { removedActionLines: 1, recovery: { rule: 'unclosed_tags', succeeded: true } },
  });
  expect(await stored(page)).toEqual(saved);
});

test('玩家回包缺失四处闭合标签，原文保留且未标记规划不进入阅读区', { tag: '@core' }, async ({ page }, info) => {
  const before = await seed(page, 120, 1200);
  await start(page);
  const reader = page.getByTestId('story-reader');
  send(playerPreface);
  await expect(reader).not.toContainText('一 承接与现场');
  send(playerUnclosedReply.slice(playerPreface.length));
  finish('');

  await expect.poll(async () => (await stored(page)).draft?.story?.actionOptions).toEqual(playerActions);
  const saved = await stored(page);
  expect(saved.state).toEqual(before.state);
  expect(saved.draft?.story).toMatchObject({ narrative: playerNarrative, summary: playerSummary });
  await expect(reader).toContainText('雨丝被风卷着飘进来几滴');
  await expect(reader).not.toContainText('一 承接与现场');
  await expect(reader).not.toContainText(playerSummary);
  const { panel } = await raw(page, playerUnclosedReply, info, 'unclosed-player-reply-raw');
  await panel.getByText('本次正文响应诊断', { exact: true }).click();
  expect(JSON.parse((await panel.locator('pre').textContent())!)).toMatchObject({
    storyValidated: true, candidateSaved: true,
    storyFormatting: { storyEnvelope: ['untagged_preface', 'unclosed_blocks'],
      recovery: { rule: 'unclosed_blocks', succeeded: true } },
  });
  await page.reload();
  expect(await stored(page)).toEqual(saved);
});
