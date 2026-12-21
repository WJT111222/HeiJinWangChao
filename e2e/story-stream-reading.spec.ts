import { createServer } from 'node:http';
import type { Server, ServerResponse } from 'node:http';
import { test, expect } from './helpers/test';
import type { Page, TestInfo } from '@playwright/test';
import { expectStoryRaw } from './helpers/storyRaw';
import { closeWorkflowSheet, openGameTools, openStageRaw, openWorkflowStage, workflowTrigger, openTurnTools, openStoryJump } from './helpers/gameLayout';

let server: Server, response: ServerResponse | undefined, baseUrl: string, calls: number;
let requestBody: string, expectedCalls: number;
type ReadingPreset = 'peinture-1118' | 'peinture-1124' | 'meowssiah' | 'creation-corridor-086';
const key = 'fictional-stream-browser-key';
const native = '公开思考标记：先核对已经收到的场景。';
const planning = '项目规划标记：保持人物和场景连续。';
const tail = '<短期记忆>内部摘要标记</短期记忆><变量规划>[]</变量规划>';
const frame = (delta: Record<string, string>) => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n';
function send(text: string, thought = false) {
  if (!response) throw new Error('missing mock stream');
  // Byte writes include Chinese UTF-8 boundaries; tags are independently split by each test.
  const bytes = Buffer.from(frame({ [thought ? 'reasoning_content' : 'content']: text }));
  for (let i = 0; i < bytes.length; i += 3) response.write(bytes.subarray(i, i + 3));
}
function finish(reason = 'stop') {
  response!.end('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: reason }] }) + '\n\ndata: [DONE]\n\n');
}
test.beforeEach(async ({ page }) => {
  calls = 0; expectedCalls = 1; response = undefined; requestBody = '';
  await page.route('https://**', route => route.abort());
  server = createServer(async (request, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', request.headers['access-control-request-headers'] ?? 'content-type,authorization');
    if (request.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    requestBody = Buffer.concat(chunks).toString('utf8');
    calls++; response = res;
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.flushHeaders();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('missing port');
  baseUrl = `http://127.0.0.1:${address.port}/v1`;
});
test.afterEach(async () => {
  server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  expect(calls).toBe(expectedCalls);
});
async function seed(page: Page, timeout = 120, preset?: ReadingPreset, storyOnly = false) {
  await page.goto('/');
  await page.evaluate(async ({ baseUrl, key, timeout, preset, storyOnly }) => {
    const p = ['/src/services/storage/saveRepository.ts','/src/tests/fixtures/game.ts','/src/domain/drafts.ts','/src/ui/settings/model.ts','/src/services/ai/configuration.ts','/src/services/ai/credentials.ts'];
    const [{ SaveRepository }, { game }, { createTurnDraft }, { defaultSettings, settingsKey }, { defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }] = await Promise.all(p.map(path => import(path)));
    const repo = await SaveRepository.open();
    if (preset) {
      const { talentPromptInput } = await import('/src/tests/fixtures/talentPrompt.ts' as string);
      const { savePresetSettings } = await import('/src/presets/settings.ts' as string);
      const state = talentPromptInput('story', 'regular').state;
      const draft = createTurnDraft(state.saveId, state.revision, 'stream-read', 'regular', '走到渡口看看。');
      const backup = { state, draft };
      await repo.importBackup(backup, (await repo.compareBackup(backup)).confirmation);
      savePresetSettings({ enabled: true, selected: preset, packages: {} });
    } else {
      await repo.create(game());
      await repo.saveDraft(createTurnDraft('save-a', 0, 'stream-read', 'opening', ''), null);
    }
    repo.close();
    const settings = defaultSettings(); settings.prompts.minNarrativeChars = 1; settings.prompts.actionOptions = false; settings.runtime.timeoutSeconds = timeout;
    if (preset) settings.runtime.streamStory = true;
    if (storyOnly) Object.assign(settings.runtime, { useEntityStage: false, useVariableStage: false, useWorldStage: false });
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const channel = newChannel('deepseek'), config = defaultAiConfig(); channel.baseUrl = baseUrl; channel.defaultModel = 'mock-stream';
    config.channels = [channel]; config.routes.story = { channelId: channel.id, modelId: '' };
    saveAiConfig(localStorage, config); new CredentialVault(sessionStorage, localStorage).set(channel.id, key);
  }, { baseUrl, key, timeout, preset, storyOnly });
  await page.goto('/#game/save-a'); await page.reload(); await openGameTools(page);
  return stored(page);
}
async function stored(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try { return await repo.loadGame('save-a'); } finally { repo.close(); }
  });
}
async function start(page: Page, label = '生成开局正文') {
  await openWorkflowStage(page, 'story');
  if ((page.viewportSize()?.width ?? 0) <= 900) {
    await closeWorkflowSheet(page);
    await openTurnTools(page);
  }
  await page.getByRole('button', { name: label, exact: true }).click();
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

test('创世回廊流式读取原版 draft，保存后草稿和正文分别可见', { tag: '@core' }, async ({ page }) => {
  await seed(page, 120, 'creation-corridor-086');
  await start(page, '生成本回合正文');
  const reader = page.getByTestId('story-reader');
  const draft = '合成草稿：渡口场景。';
  const narrative = '船靠岸了，林舟沿着石阶往上走。';
  send('<dra');
  send('ft>' + draft);
  await expect(reader.getByRole('region', { name: '生成中的公开思考', exact: true })).toContainText(draft);
  send('</dra');
  send('ft><scene_time>预设时间</scene_time><now_');
  send('plot>' + narrative);
  const preview = reader.getByTestId('stream-narrative');
  await expect(preview).toHaveText(narrative);
  expect((await stored(page)).draft?.story).toBeUndefined();
  send('</now_plot><summary>林舟登岸。</summary><变量规划>[]</变量规划>');
  finish();
  await expect.poll(async () => (await stored(page)).draft?.story?.narrative).toBe(narrative);
  await reader.getByText('展开本次思考', { exact: true }).click();
  await expect(reader.getByText(draft, { exact: true })).toBeVisible();
});

async function scrollUpToStart(page: Page, isMobile: boolean) {
  const reader = page.getByTestId('story-reader');
  const distance = await reader.evaluate(el => el.scrollHeight);
  if (!isMobile) {
    await reader.hover();
    await page.mouse.wheel(0, -distance);
  } else {
    // Move a finger down through the reader, away from the navigation rail.
    const cdp = await page.context().newCDPSession(page);
    try {
      const box = (await reader.boundingBox())!;
      const x = box.x + box.width / 2, y = box.y + box.height / 4, travel = box.height / 2;
      for (let moved = 0; moved < distance && await reader.evaluate(el => el.scrollTop > 0); moved += travel) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        for (let step = 1; step <= 6; step++)
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + travel * step / 6 }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      }
    } finally { await cdp.detach(); }
  }
  await expect.poll(() => reader.evaluate(el => el.scrollTop)).toBe(0);
}

for (const mode of ['project', 'native', 'both', 'none'] as const) {
  test(`流式阅读 ${mode}：实时思考→清空→仅正文，原文统一且严格验收`, async ({ page, isMobile }, info) => {
    const before = await seed(page); await start(page);
    const reader = page.getByTestId('story-reader'), thoughts = reader.getByRole('region', { name: '生成中的公开思考', exact: true });
    let rawText = '';
    const text = (value: string) => { rawText += value; send(value); };
    if (mode === 'native' || mode === 'both') {
      send(native, true); await expect(reader).toContainText(native);
    }
    if (mode === 'project' || mode === 'both') {
      text('<thi'); text('nking>' + planning);
      await expect(reader).toContainText(planning);
      if (mode === 'both') await shot(page, info, 'thinking-sources');
      text('\n' + '按实际收到的内容继续阅读。\n'.repeat(45));
      await expect.poll(() => reader.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
      if (mode === 'both') await shot(page, info, 'thinking');
      text('</thinking>');
    } else if (mode === 'none') {
      await expect(reader).not.toContainText(native); await expect(reader).not.toContainText(planning);
    }
    text('<正');
    if (mode !== 'none') await expect(thoughts).toBeVisible();
    text('文>');
    await expect(thoughts).toHaveCount(0);
    const novel = reader.getByTestId('stream-narrative'); await expect(novel).toHaveText('');
    if (mode === 'both') await shot(page, info, 'body-boundary');
    text('小说开场标记。'); await expect(novel).toContainText('小说开场标记。');
    if (mode === 'both') {
      text('\n' + '小说阅读段落，雨水沿着站台缓缓落下。\n'.repeat(60));
      await expect.poll(() => reader.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
      const atBottom = () => expect.poll(() => reader.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(2);
      await atBottom();
      if (isMobile) await scrollUpToStart(page, true);
      else {
        await reader.press('Home');
        await expect.poll(() => reader.evaluate(el => el.scrollTop)).toBe(0);
      }
      await openStoryJump(page);
      const resume = page.getByRole('navigation', { name: '正文快捷导航', exact: true })
        .getByRole('button', { name: '回到底部', exact: true });
      await expect(resume).toBeInViewport({ ratio: 1 });
      await expect(resume).toBeEnabled();
      text('小说末尾标记。'); await expect(novel).toContainText('小说末尾标记。');
      expect(await reader.evaluate(el => el.scrollTop)).toBe(0);
      if (isMobile) await resume.tap();
      else await resume.click();
      await atBottom();
      const oldBottom = await reader.evaluate(el => el.scrollTop);
      expect(oldBottom).toBeGreaterThan(0);
      text('\n' + '新来的列车停靠站台。\n'.repeat(10) + '车门缓缓打开。');
      await expect(novel).toContainText('车门缓缓打开。');
      await atBottom();
      expect(await reader.evaluate(el => el.scrollTop)).toBeGreaterThan(oldBottom);
      await shot(page, info, 'body-reading');
    }
    text('</正文>' + tail); finish();
    await expect(page.getByRole('article', { name: '流式正文预览', exact: true })).toHaveCount(0);
    const saved = await stored(page); expect(saved.state).toEqual(before.state);
    expect(saved.draft?.story?.narrative).toContain('小说开场标记。');
    expect(JSON.stringify(saved.draft?.story)).not.toContain(planning);
    expect(JSON.stringify(saved.draft?.story)).not.toContain(native);
    await expect(reader).not.toContainText(planning); await expect(reader).not.toContainText(native);
    await closeDiagnostics(page);
    const raw = await openStageRaw(page, 'story');
    await expect(page.locator('.wf-stage').getByRole('tab')).toHaveText(['概览', '模型原文']);
    await expect(page.getByRole('tab', { name: '叙事规划', exact: true })).toHaveCount(0);
    const rawBox = await expectStoryRaw(raw, (mode === 'native' || mode === 'both' ? native : '') + rawText);
    await expect(raw.getByLabel('供应商公开原生思考全文', { exact: true })).toHaveCount(0);
    if (mode === 'both') {
      await shot(page, info, 'unified-raw');
      await rawBox.evaluate(el => { el.scrollTop = el.scrollHeight; });
      await shot(page, info, 'unified-raw-end');
    }
    expect(await stored(page)).toEqual(saved);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.reload(); await openGameTools(page);
    const cleared = await openStageRaw(page, 'story'); await expect(cleared).toContainText('没有可恢复的模型原文');
    await expect(cleared).not.toContainText(native); expect(await stored(page)).toEqual(saved);
  });
}
for (const mode of ['cancel', 'network', 'timeout'] as const) {
  test(`流式${mode}：公开思考可读但不保存，错误原文可查看且脱敏`, async ({ page }, info) => {
    const before = await seed(page, mode === 'timeout' ? 3 : 120); await start(page);
    send(native + ' ' + key.slice(0, 12), true);
    const preview = page.getByRole('article', { name: '流式正文预览', exact: true });
    await expect(preview).toContainText(native); await expect(preview).not.toContainText(key.slice(0, 12));
    send(key.slice(12) + '，公开片段终点', true); send('<thinking>尚未完成的项目规划');
    await expect(preview).toContainText('尚未完成的项目规划'); await expect(preview).not.toContainText(key);
    if (mode === 'cancel') {
      if ((page.viewportSize()?.width ?? 0) <= 900) await openTurnTools(page);
      await page.getByRole('button', { name: '取消生成', exact: true }).click();
    }
    if (mode === 'network') response!.destroy();
    await expect(preview).toHaveCount(0);
    const saved = await stored(page);
    if (mode === 'cancel') expect(saved).toEqual(before);
    else {
      expect(saved).toEqual({ ...before, draft: {
        ...before.draft, draftRevision: before.draft.draftRevision + 1,
        stageStatus: { ...before.draft.stageStatus, story: 'failed' },
        failures: [{ stage: 'story', attempt: 1, storyRevision: 0, errorCode: mode === 'timeout' ? 'timeout' : 'stream_interrupted', retryable: false }],
        storyPartial: { text: '<thinking>尚未完成的项目规划', storyRevision: 0, continuations: 0, writing: expect.objectContaining({ source: 'native' }) },
      } });
      await expect(page.getByRole('article', { name: '未完成的正文' })).not.toContainText('尚未完成的项目规划');
      expect(JSON.stringify(saved)).not.toContain(native);
    }
    await closeDiagnostics(page);
    const raw = await openStageRaw(page, 'story');
    await expect(raw).toContainText('尚未完成的项目规划'); await expect(raw).toContainText('公开片段终点');
    await expect(raw).not.toContainText(key);
    if (mode === 'network') await shot(page, info, 'interrupted-raw');
    expect(await stored(page)).toEqual(saved);
  });
}

for (const mode of ['all', 'only', 'mirror'] as const) {
  test(`兼容公开思考 ${mode}：真实分块来源、原生优先去重和正文清空`, async ({ page }, info) => {
    const before = await seed(page); await start(page);
    const reader = page.getByTestId('story-reader'), compatibility = '兼容公开文本标记：核对已经收到的站台场景。';
    const nativeText = mode === 'mirror' ? compatibility : native;
    const compatibleRegion = reader.getByRole('region', { name: '兼容文本思考', exact: true });
    let rawText = '';
    const text = (value: string) => { rawText += value; send(value); };
    if (mode !== 'only') send(nativeText, true);
    text('<th'); text('ink>' + compatibility.slice(0, 10));
    if (mode === 'mirror') {
      await expect(reader.getByRole('region', { name: '供应商公开思考', exact: true })).toContainText(nativeText);
      await expect(compatibleRegion).toHaveCount(0);
    } else await expect(compatibleRegion).toContainText(compatibility.slice(0, 10));
    text(compatibility.slice(10));
    if (mode === 'mirror') await expect(compatibleRegion).toHaveCount(0);
    else {
      await expect(compatibleRegion).toContainText(compatibility);
      await expect(compatibleRegion).toContainText('响应文本开头的 <think>');
      await expect(reader).not.toContainText('正在等待模型内容');
    }
    await shot(page, info, `compat-${mode}-sources`);
    if (mode === 'all') {
      text('\n' + '兼容思考按实际片段增长。\n'.repeat(50));
      await expect.poll(() => reader.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    }
    text('</th'); text('ink>');
    if (mode !== 'only') {
      text('<thi'); text('nking>' + planning); await expect(reader).toContainText(planning); text('</thinking>');
    }
    text('<正');
    await expect(reader.getByRole('region', { name: '生成中的公开思考', exact: true })).toBeVisible();
    text('文>');
    await expect(reader.getByRole('region', { name: '生成中的公开思考', exact: true })).toHaveCount(0);
    await expect(reader.getByTestId('stream-narrative')).toHaveText('');
    await shot(page, info, `compat-${mode}-body-boundary`);
    text('兼容切换后的小说正文。'); await expect(reader.getByTestId('stream-narrative')).toHaveText('兼容切换后的小说正文。');
    await expect(reader).not.toContainText(compatibility); await expect(reader).not.toContainText(planning); await expect(reader).not.toContainText(native);
    text('</正文>' + tail); finish();
    await expect(page.getByRole('article', { name: '流式正文预览', exact: true })).toHaveCount(0);
    const saved = await stored(page); expect(saved.state).toEqual(before.state);
    expect(saved.draft?.story?.narrative).toBe('兼容切换后的小说正文。');
    expect(JSON.stringify(saved.draft?.story)).not.toContain(compatibility);
    expect(JSON.stringify(saved.draft?.story)).not.toContain(nativeText);
    expect(JSON.stringify(saved.draft?.story)).not.toContain(planning);
    await closeDiagnostics(page);
    const raw = await openStageRaw(page, 'story');
    await expectStoryRaw(raw, (mode === 'only' ? '' : nativeText) + rawText);
    await expect(raw.getByRole('region', { name: '兼容文本思考', exact: true })).toHaveCount(0);
    await expect(raw).not.toContainText(key);
    await shot(page, info, `compat-${mode}-raw`);
    expect(await stored(page)).toEqual(saved);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.reload(); await openGameTools(page);
    await expect(await openStageRaw(page, 'story')).toContainText('没有可恢复的模型原文');
    expect(await stored(page)).toEqual(saved);
  });
}

for (const preset of ['peinture-1118', 'peinture-1124', 'meowssiah'] as const) {
  for (const mode of ['plain', 'tool', 'mixed'] as const) {
    test(`文学预设实时预览 ${preset} ${mode}：在两段正文送达后才发送结束帧`, async ({ page }) => {
      const before = await seed(page, 120, preset);
      await start(page, '生成本回合正文');
      const tool = preset === 'meowssiah' ? 'soliumbra_reply' : 'actual_content';
      const field = preset === 'meowssiah' ? 'game_content' : 'content';
      const sent = JSON.parse(requestBody);
      expect(sent.stream).toBe(true);
      expect(sent.tools).toEqual(expect.arrayContaining([
        expect.objectContaining({ function: expect.objectContaining({ name: tool }) }),
      ]));
      const novel = page.getByTestId('stream-narrative');
      const opening = '江边灯火初亮。', ending = '渡船靠向石阶。';
      const competing = '这段普通文字随后会被替换。';
      const envelope = '<正文>' + opening + ending + '</正文>' + tail;
      if (mode === 'mixed') {
        send('<正文>' + competing + '</正文>' + tail);
        await expect(novel).toHaveText(competing);
      }
      if (mode === 'plain') {
        send('<正文>' + opening);
      } else {
        const emit = (args: string, first = false) => response!.write('data: ' + JSON.stringify({ choices: [{
          delta: { tool_calls: [{ index: 0, ...(first && { id: 'fixture-tool', type: 'function' }),
            function: { ...(first && { name: tool }), arguments: args } }] },
        }] }) + '\n\n');
        const args = JSON.stringify({ [field]: envelope });
        const firstEnd = args.indexOf(ending);
        emit(args.slice(0, firstEnd), true);
        await expect(novel).toHaveText(opening, { timeout: 5000 });
        emit(args.slice(firstEnd));
      }
      if (mode === 'plain') {
        await expect(novel).toHaveText(opening, { timeout: 5000 });
        send(ending + '</正文>' + tail);
      }
      await expect(novel).toHaveText(opening + ending, { timeout: 5000 });
      const during = await stored(page);
      expect(during.state).toEqual(before.state);
      expect(during.draft?.story).toBeUndefined();
      finish(mode === 'plain' ? 'stop' : 'tool_calls');
      await expect.poll(async () => (await stored(page)).draft?.story?.narrative).toBe(opening + ending);
      await expect(page.getByRole('article', { name: '流式正文预览', exact: true })).toHaveCount(0);
      await expect(page.getByTestId('story-reader')).not.toContainText(competing);
      expect((await stored(page)).state).toEqual(before.state);
    });
  }
}

for (const preset of ['peinture-1118', 'peinture-1124'] as const) {
  const opening = '渡口只剩几盏灯，最后一盏还亮着。';
  const ending = '一条小船靠上石阶。';
  const partial = '<正文>' + opening;
  const toolText = '工具里有另一段仍未确认的正文。';
  for (const mode of ['network', 'length', 'complete-length', 'incomplete-tool', 'mixed-interruption', 'timeout'] as const) {
    test(`浪潮截断恢复 ${preset} ${mode}`, {
      tag: mode === 'network' ? '@core' : undefined,
    }, async ({ page }) => {
      const before = await seed(page, mode === 'timeout' ? 8 : 120, preset, mode !== 'complete-length');
      await start(page, '生成本回合正文');
      expect(JSON.parse(requestBody).tools).toEqual(expect.arrayContaining([
        expect.objectContaining({ function: expect.objectContaining({ name: 'actual_content' }) }),
      ]));
      const novel = page.getByTestId('stream-narrative');
      const onlyTool = mode === 'incomplete-tool';
      if (mode === 'network') send(native, true);
      if (!onlyTool) {
        send(partial);
        await expect(novel).toHaveText(opening);
      }
      if (onlyTool || mode === 'mixed-interruption') {
        response!.write('data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [{
          index: 0, id: 'unverified-tool', type: 'function',
          function: { name: 'actual_content', arguments: '{"content":"<正文>' + toolText },
        }] } }] }) + '\n\n');
        await expect(novel).toHaveText(toolText);
      }
      if (mode === 'complete-length') {
        send(ending + '</正文>' + tail);
        await expect(novel).toHaveText(opening + ending);
        finish('length');
        await expect.poll(async () => (await stored(page)).draft?.story?.narrative).toBe(opening + ending);
        const after = await stored(page);
        expect(after.draft?.storyPartial).toBeUndefined();
        expect(after.state).toEqual(before.state);
        const finishReason = await page.evaluate(async () => {
          const path = '/src/services/ai/stageResponses.ts', { stageResponses } = await import(path);
          return stageResponses.getSnapshot()[0]?.diagnostics?.tavern?.upstreamFinish;
        });
        expect(finishReason).toBe('length');
        return;
      }
      if (mode === 'length') finish('length');
      else if (mode !== 'timeout') response!.destroy();
      await expect.poll(async () => (await stored(page)).draft?.stageStatus.story, { timeout: 12_000 }).toBe('failed');
      const failed = await stored(page);
      expect(calls).toBe(1);
      expect(failed.state).toEqual(before.state);
      expect(failed.draft?.story).toBeUndefined();
      expect(failed.draft?.failures.at(-1)?.errorCode).toBe(mode === 'length' ? 'output_limit' : mode === 'timeout' ? 'timeout' : 'stream_interrupted');
      if (onlyTool) {
        expect(failed.draft?.storyPartial).toBeUndefined();
        await expect(page.getByRole('button', { name: '继续写这段', exact: true })).toHaveCount(0);
        return;
      }
      expect(failed.draft?.storyPartial).toMatchObject({
        text: partial, continuations: 0, writing: { source: 'preset', id: preset },
      });
      if (mode === 'timeout' || mode === 'mixed-interruption') return;

      await page.reload();
      await closeDiagnostics(page);
      const resume = page.getByRole('button', { name: '继续写这段', exact: true });
      await expect(resume).toBeEnabled();
      expect(calls).toBe(1);
      expectedCalls = 2;
      await resume.click();
      await expect.poll(() => calls).toBe(2);
      expect(requestBody).toContain('【续写】');
      expect(requestBody).toContain(partial);
      // Deliberately repeat the previous suffix. The existing continuation merger must trim it.
      send('最后一盏还亮着。' + ending + '</正文>' + tail);
      finish();
      await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(before.state.turnNumber + 1);
      const resumed = await stored(page);
      expect(resumed.state.journal.at(-1)?.story.narrative).toBe(opening + ending);
      expect(resumed.state.revision).toBe(before.state.revision + 1);
      expect(resumed.draft?.storyPartial).toBeUndefined();
    });
  }
}
