import { createServer } from 'node:http';
import type { Server, ServerResponse } from 'node:http';
import type { Page } from '@playwright/test';
import { test, expect } from './helpers/test';
import { openSettings, openWorkflowDiagnostics } from './helpers/gameLayout';
import { variableTextEnvelope } from '../src/tests/fixtures/variableReply';
import { missingNarrativeOpenOutput, recoveryNarrative } from '../src/tests/fixtures/storyRecovery';
import { worldUnclosedPlayerReply } from '../src/tests/fixtures/worldUnclosedPlayerReply';

const narrative = '主角沿江观察来往车辆，经过一分钟后留在路边等候。';
const prefix = '<thinking>保持现场与人物连续。</thinking><正文>主角沿江观察来往车辆，';
const output = `<thinking>保持现场与人物连续。</thinking><正文>${narrative}</正文><短期记忆>沿江观察一分钟。</短期记忆><变量规划>[]</变量规划>`;
const frame = (text: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;
const json = (content: string) => JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] });
let server: Server, baseUrl: string, active: ServerResponse | undefined;
let calls: { model: string; stream: boolean }[];
let recoverCandidateTags: boolean;

test.beforeEach(async ({ page }) => {
  calls = []; active = undefined; recoverCandidateTags = false;
  await page.route('https://**/*', route => route.abort());
  server = createServer(async (req, res) => {
    res.on('error', () => undefined);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'content-type,authorization');
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    let data = ''; for await (const chunk of req) data += String(chunk);
    const body = JSON.parse(data); calls.push({ model: body.model, stream: body.stream });
    res.writeHead(200, { 'content-type': body.stream ? 'text/event-stream' : 'application/json' });
    if (body.model === 'story') { active = res; res.flushHeaders(); return; }
    const content = body.model === 'entities' ? '<接触者>[]</接触者>' + variableTextEnvelope('<命令></命令>') : body.model === 'world' ? JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] })
      : variableTextEnvelope(`<命令>\nset worldClock = "${new Date(Date.parse(JSON.parse(body.messages.map((m: { content: string }) => m.content).join('\n').match(/<GAME_CONTEXT>\n([\s\S]*?)\n<\/GAME_CONTEXT>/)![1]).SAVE_STATE.worldClock) + 60000).toISOString()}"\n</命令>`);
    const delivered = !recoverCandidateTags ? content : body.model === 'world' ? worldUnclosedPlayerReply
      : body.model === 'entities' ? '未包裹的规划\n<接触者>[]</接触者><说明>没有新人物<命令>'
      : content.replace('<命令>', '');
    const finish = recoverCandidateTags ? 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n' : '';
    res.end(body.stream ? frame(delivered) + finish + 'data: [DONE]\n\n' : json(delivered));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw Error('mock server unavailable');
  baseUrl = `http://127.0.0.1:${address.port}/v1`;
});
test.afterEach(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });

async function seed(page: Page, stream: boolean, bound = false, legacy = false, timeout = 30, endpoint = baseUrl, throughRelay = false) {
  await page.goto('/');
  await page.evaluate(async ({ baseUrl, stream, bound, legacy, timeout, throughRelay }) => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts', '/src/tests/fixtures/turn.ts', '/src/ui/settings/model.ts', '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts'];
    const [{ SaveRepository }, { worldState }, { completeDraft }, { defaultSettings, settingsKey }, { newChannel, defaultAiConfig, saveAiConfig }, { CredentialVault }] = await Promise.all(paths.map(p => import(p)));
    const settings = defaultSettings(); settings.prompts.minNarrativeChars = 5; settings.prompts.actionOptions = false;
    settings.runtime.streamStory = stream; settings.runtime.streamVariables = !stream; settings.runtime.streamWorld = stream; settings.runtime.timeoutSeconds = timeout;
    if (legacy) delete settings.runtime.streamStory;
    for (const summary of Object.values(settings.memory.summaries) as { automatic: boolean }[]) summary.automatic = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const config = defaultAiConfig(), channel = newChannel(); channel.baseUrl = baseUrl; config.channels = [channel];
    if (throughRelay) channel.generationRoute = 'relay';
    config.routes.story = { channelId: channel.id, modelId: 'story' };
    for (const stage of ['entities', 'variables', 'world']) config.routes[stage] = { mode: 'independent', channelId: channel.id, modelId: stage };
    saveAiConfig(localStorage, config); new CredentialVault(sessionStorage, localStorage).set(channel.id, 'synthetic-story-toggle-key');
    const repo = await SaveRepository.open();
    try {
      await repo.create(worldState());
      const done = await repo.commitTurn({ draft: await completeDraft(repo), nextAction: '', useVariableStage: true, useWorldStage: true });
      if (bound) await repo.bindTurnAction(done.draft, '沿江观察', true, true);
    } finally { repo.close(); }
  }, { baseUrl: endpoint, stream, bound, legacy, timeout, throughRelay });
  await page.goto('/#game/save-a'); await page.reload(); await expect(page.getByTestId('story-reader')).toBeVisible();
  return stored(page);
}
async function stored(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try { return await repo.loadGame('save-a'); } finally { repo.close(); }
  });
}
const action = (page: Page) => page.locator('.composer-workflow-action');
async function begin(page: Page, stream: boolean, manual = false) {
  if (manual) await action(page).click();
  else { await page.locator('#player-input').fill('沿江观察'); await page.getByRole('button', { name: '发送', exact: true }).click(); }
  await expect.poll(() => Boolean(active)).toBe(true);
  expect(calls).toEqual([{ model: 'story', stream }]); await expect(action(page)).toHaveAttribute('data-kind', 'cancel');
}
async function closeError(page: Page) { if (await page.locator('dialog.mobile-diagnostics-sheet[open]').isVisible()) await page.keyboard.press('Escape'); }

for (const stream of [true, false]) {
  test(`${stream ? '流式' : '非流式'}成功：独立传输、真实分片、校验保存及单次三阶段结算`, async ({ page }, info) => {
    const before = await seed(page, stream); await begin(page, stream);
    const payload = json(output), cut = payload.indexOf('观察') + 2;
    active!.write(stream ? frame(prefix) : payload.slice(0, cut));
    if (stream) await expect(page.getByTestId('stream-narrative')).toContainText('主角沿江观察来往车辆，');
    else { await expect(page.getByText('正在等待完整正文', { exact: true })).toBeVisible(); await expect(page.getByTestId('stream-narrative')).toHaveCount(0); }
    const pending = await stored(page); expect(pending.state).toEqual(before.state); expect(pending.draft?.story).toBeUndefined(); expect(calls).toHaveLength(1);
    await page.screenshot({ path: info.outputPath(stream ? 'streaming.png' : 'waiting-full-story.png') });
    active!.end(stream ? frame(output.slice(prefix.length)) + 'data: [DONE]\n\n' : payload.slice(cut));
    await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(2);
    await expect(action(page)).toHaveAttribute('data-kind', 'idle');
    await expect(page.locator('.story-entry').last()).toContainText(narrative);
    const committed = await stored(page); expect(committed.state.journal).toHaveLength(2);
    expect(calls).toEqual([{ model: 'story', stream }, { model: 'entities', stream:false }, { model: 'variables', stream: !stream }, { model: 'world', stream }]);
    await page.reload(); await expect(page.getByTestId('story-reader')).toBeVisible(); expect(await stored(page)).toEqual(committed); expect(calls).toHaveLength(4);
  });

  test(`${stream ? '流式' : '非流式'}失败：手动正文校验拒绝，安全摘要刷新保留且不自动重试`, async ({ page }) => {
    const before = await seed(page, stream, true); await begin(page, stream, true);
    const invalid = '<thinking>连续性计划</thinking><正文>短</正文><短期记忆>等候</短期记忆><变量规划>[]</变量规划>';
    active!.end(stream ? frame(invalid) + 'data: [DONE]\n\n' : json(invalid));
    await expect.poll(async () => (await stored(page)).draft?.stageStatus.story).toBe('failed'); await closeError(page);
    const failed = await stored(page); expect(failed.state).toEqual(before.state); expect(failed.draft?.story).toBeUndefined();
    expect(failed.draft?.failures).toHaveLength(1); expect(failed.draft?.failures[0].errorCode).toBe('invalid_output');
    await expect(action(page)).toHaveAttribute('data-kind', 'continue'); expect(calls).toHaveLength(1);
    await page.reload(); await expect(page.getByTestId('story-reader')).toBeVisible(); expect(await stored(page)).toEqual(failed);
    await openWorkflowDiagnostics(page); await expect(page.getByRole('region', { name: '持久失败摘要', exact: true })).toContainText('invalid_output'); expect(calls).toHaveLength(1);
  });

  test(`${stream ? '流式' : '非流式'}取消：常驻按钮可用，迟到完整响应不写库、不触发下游`, async ({ page }) => {
    const before = await seed(page, stream); await begin(page, stream);
    if (stream) active!.write(frame(prefix)); else await expect(page.getByText('正在等待完整正文', { exact: true })).toBeVisible();
    await action(page).click(); await expect(action(page)).toHaveAttribute('data-kind', 'continue');
    const cancelled = await stored(page); expect(cancelled.state).toEqual(before.state); expect(cancelled.draft?.story).toBeUndefined(); expect(cancelled.draft?.failures).toEqual([]);
    active!.end(stream ? frame(output.slice(prefix.length)) + 'data: [DONE]\n\n' : json(output));
    await page.reload(); await expect(page.getByTestId('story-reader')).toBeVisible(); expect(await stored(page)).toEqual(cancelled); expect(calls).toHaveLength(1);
    await expect(page.locator('#player-input')).toHaveValue('沿江观察');
  });
}

test('非流式回复只有正文结尾标签时可恢复、结算并重新读取', async ({ page }) => {
  await seed(page, false); await begin(page, false);
  // This seed disables action options. Keep the other blocks exactly as delivered.
  active!.end(json(missingNarrativeOpenOutput.split('<行动选项>')[0]));
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(2);
  await expect(page.locator('.story-entry').last()).toContainText('站台边的雨声渐渐小了');
  const committed = await stored(page);
  expect(committed.state.journal.at(-1)?.story.narrative).toBe(recoveryNarrative);
  expect(calls).toEqual([{ model: 'story', stream: false }, { model: 'entities', stream: false },
    { model: 'variables', stream: true }, { model: 'world', stream: false }]);
  await page.reload(); await expect(page.getByTestId('story-reader')).toBeVisible();
  expect(await stored(page)).toEqual(committed);
});

test('三个候选阶段漏写标签时仍按原有流程完成结算', async ({ page }) => {
  recoverCandidateTags = true;
  const before = await seed(page, false); await begin(page, false);
  active!.end(json(output));
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(2);
  const committed = await stored(page);
  expect(Date.parse(committed.state.worldClock)).toBe(Date.parse(before.state.worldClock) + 60000);
  expect(committed.state.journal.at(-1)?.story.narrative).toBe(narrative);
  expect(calls).toEqual([{ model: 'story', stream: false }, { model: 'entities', stream: false },
    { model: 'variables', stream: true }, { model: 'world', stream: false }]);
  await page.reload(); await expect(page.getByTestId('story-reader')).toBeVisible();
  expect(await stored(page)).toEqual(committed);
});

test('旧设置默认开启，三开关独立保存/放弃/刷新，零模型请求', async ({ page }, info) => {
  await seed(page, true, false, true); const raw = await page.evaluate(() => localStorage.getItem('heijin.settings.v1'));
  await openSettings(page); await page.getByRole('button', { name: '生成阶段', exact: true }).click();
  const story = page.getByRole('checkbox', { name: '正文生成 · 流式传输', exact: true });
  const variables = page.getByRole('checkbox', { name: '主角与现场 · 流式传输', exact: true });
  const world = page.getByRole('checkbox', { name: '场外与网络 · 流式传输', exact: true });
  await expect(story).toBeChecked(); await expect(variables).not.toBeChecked(); await expect(world).toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem('heijin.settings.v1'))).toBe(raw);
  await story.uncheck(); await expect(world).toBeChecked(); await expect(variables).not.toBeChecked();
  await page.getByRole('button', { name: '保存本地设置', exact: true }).click(); await page.reload();
  await openSettings(page); await page.getByRole('button', { name: '生成阶段', exact: true }).click(); await expect(story).not.toBeChecked(); await expect(world).toBeChecked(); await expect(variables).not.toBeChecked();
  await page.screenshot({ path: info.outputPath('runtime-settings.png') });
  await story.check(); await page.reload();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('heijin.settings.v1')!)); expect(saved.runtime).toMatchObject({ streamStory: false, streamVariables: false, streamWorld: true }); expect(calls).toHaveLength(0);
});

test('非流式等待超时，保留行动及安全诊断，不自动换模式或重发', async ({ page, isMobile }) => {
  const before = await seed(page, false, false, false, 5); await begin(page, false);
  await expect.poll(async () => (await stored(page)).draft?.stageStatus.story, { timeout: 10000 }).toBe('failed');
  if (!isMobile) await openWorkflowDiagnostics(page);
  const log = (isMobile ? page.getByRole('dialog', { name: '重试与变更详情', exact: true }) : page).getByTestId('runtime-log');
  await expect(log).toContainText('请求超时');
  await expect(log).toContainText('超时可能是模型生成时间过长所致。可尝试开启流式传输（如尚未开启）、调大超时设置或更换模型。');
  await closeError(page);
  const failed = await stored(page); expect(failed.state).toEqual(before.state); expect(failed.draft?.failures[0].errorCode).toBe('timeout');
  await expect(action(page)).toHaveAttribute('data-kind', 'continue'); await expect(page.locator('#player-input')).toHaveValue('沿江观察'); expect(calls).toEqual([{ model: 'story', stream: false }]);
});

test('GLM 中转 SSE 完成三阶段结算；下回合中转 500 保留正式状态', async ({ page }) => {
  const glm = 'https://open.bigmodel.cn/api/paas/v4';
  const routeCalls: string[] = [];
  let fail = false;
  await page.route(glm + '/**', (route) => {
    routeCalls.push('direct ' + route.request().postDataJSON().model);
    return route.abort('failed');
  });
  await page.route('**/api/ai-relay?*', async (route) => {
    const body = route.request().postDataJSON();
    routeCalls.push('relay ' + body.model);
    expect(new URL(route.request().url()).searchParams.get('target')).toBe(glm + '/chat/completions');
    const headers = { 'X-Heijin-Relay-Upstream': '1' };
    if (fail) return route.fulfill({ status: 500, headers, json: { error: 'mock' } });
    const ctx = body.messages.find((m: { content: string }) =>
      m.content.startsWith('<GAME_CONTEXT>'),
    ).content;
    const start = JSON.parse(ctx.slice('<GAME_CONTEXT>\n'.length, -'\n</GAME_CONTEXT>'.length))
      .SAVE_STATE.worldClock;
    const content =
      body.model === 'story'
        ? output
        : body.model === 'entities' ? '<接触者>[]</接触者>' + variableTextEnvelope('<命令></命令>')
        : body.model === 'variables'
          ? variableTextEnvelope(
              '<命令>\nset worldClock = "' +
                new Date(Date.parse(start) + 60000).toISOString() +
                '"\n</命令>',
            )
          : JSON.stringify({
              worldCommands: [],
              taskCommands: [],
              eventCommands: [],
              visibleHooks: [],
              unresolved: [],
            });
    return route.fulfill({
      headers,
      contentType: body.stream ? 'text/event-stream' : 'application/json',
      body: body.stream ? frame(content) + 'data: [DONE]\n\n' : json(content),
    });
  });
  const before = await seed(page, true, false, false, 30, glm, true);
  const send = async (input: string) => {
    await page.locator('#player-input').fill(input);
    await page.getByRole('button', { name: '发送', exact: true }).click();
  };
  await send('沿江观察');
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(before.state.turnNumber + 1);
  const committed = await stored(page);
  expect(committed.state.journal).toHaveLength(before.state.journal.length + 1);
  fail = true;
  await send('继续观察');
  await expect.poll(async () => (await stored(page)).draft?.stageStatus.story).toBe('failed');
  await expect(action(page)).toHaveAttribute('data-kind', 'continue');
  expect((await stored(page)).state).toEqual(committed.state);
  expect(routeCalls).toEqual([
    'relay story',
    'relay entities',
    'relay variables',
    'relay world',
    'relay story',
  ]);
});
