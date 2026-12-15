import type { Page, Request } from '@playwright/test';
import { expect, test } from './helpers/test';
import { addChannel, choosePreset, openAiSettings, openChannel, saveAi, settingsCategory, stageModel, testReply } from './helpers/aiSettings';
import { openWorkflowDiagnostics, workflowTrigger } from './helpers/gameLayout';
import { openStoredSave } from './helpers/home';
import { summaryPage, summaryState, summaryWire, writeSummaryFixture } from './helpers/memorySummary';
import { variableTextEnvelope } from '../src/tests/fixtures/variableReply';

test.use({ mockGenerationProbe: false });

const project = 'paper-city-123456';
const token = 'synthetic-vertex-access-token';
const expired = 'synthetic-vertex-expired';
const apiKey = 'synthetic-vertex-api-key';
const unauthorized = { status: 401, json: { error: { code: 401, status: 'UNAUTHENTICATED', message: 'private detail ' + expired } } };
const standard = `https://us-central1-aiplatform.googleapis.com/v1/projects/${project}/locations/us-central1/publishers/google/models/`;
const express = 'https://aiplatform.googleapis.com/v1/publishers/google/models/';
const aiRequest = /^(?:https:\/\/[^/]+\.googleapis\.com\/|https?:\/\/[^/]+\/api\/ai-relay\b)/;
const reply = (text: string, finishReason?: string) => ({
  candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason }],
});

test('Vertex AI 渠道测试回复、授权失败恢复、凭据隔离和独立模型持久化', async ({ page }, info) => {
  const calls: Request[] = [];
  await page.route(aiRequest, async route => {
    const request = route.request();
    calls.push(request);
    if (request.headers().authorization === `Bearer ${expired}`) {
      await route.fulfill(unauthorized);
    } else await route.fulfill({ json: reply('OK', 'STOP') });
  });
  await page.goto('/');
  const settings = await openAiSettings(page);
  const input = (label: string) => settings.getByLabel(label, { exact: true });
  const button = (name: string) => settings.getByRole('button', { name, exact: true });
  const status = settings.locator('.ai-connect');
  const remember = settings.getByRole('switch', { name: '记住密钥' });
  await addChannel(settings, { preset: 'Google Vertex AI', name: '叙事云' });
  await expect(input('区域')).toHaveValue('global');
  await expect(input('OAuth 访问令牌')).toHaveAttribute('type', 'password');
  await expect(remember).toHaveCount(0);
  await expect(button('获取模型')).toHaveCount(0);
  await input('项目 ID').fill(project);
  await input('区域').fill('us-central1');
  await input('默认模型 ID').fill('custom-model-001');
  await input('OAuth 访问令牌').fill(expired);
  await testReply(settings);
  await expect(status).toContainText('授权');
  await expect(settings).not.toContainText(/private detail|synthetic-vertex-/);
  await input('OAuth 访问令牌').fill(token);
  await testReply(settings);
  await expect(status).toContainText('测试回复成功');
  expect(await settings.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const focus = info.project.name === 'mobile'
    ? settings.locator('.ai-grid2').filter({ has: page.getByLabel('默认模型 ID', { exact: true }) })
    : input('区域');
  await focus.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const path = info.outputPath('vertex.png');
  await page.screenshot({ path, scale: 'css' });
  await info.attach('Google Vertex AI 渠道', { path, contentType: 'image/png' });

  await addChannel(settings, { preset: 'Google Vertex AI', name: '记忆云' });
  await button('Express（API 密钥）').click();
  await expect(input('项目 ID')).toHaveCount(0);
  await expect(input('区域')).toHaveCount(0);
  await expect(remember).toBeVisible();
  await expect(remember).not.toBeChecked();
  await input('API 密钥').fill(apiKey);
  await input('默认模型 ID').fill('express-model');
  await testReply(settings);
  await expect(status).toContainText('测试回复成功');
  await stageModel(settings, '记忆总结', '记忆云', 'memory-model');
  await expect(button('刷新记忆总结模型')).toHaveCount(0);
  expect(await input('记忆总结模型 ID').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await saveAi(settings);
  const storage = await page.evaluate(() => ({
    local: JSON.stringify(localStorage), session: Object.entries(sessionStorage),
    config: JSON.parse(localStorage.getItem('heijin.ai.v1')!),
  }));
  expect(storage.local).not.toMatch(/synthetic-vertex-/);
  const [story, memory] = storage.config.channels;
  expect(story).toMatchObject({ protocol: 'vertex', defaultModel: 'custom-model-001', vertex: { auth: 'oauth', projectId: project, location: 'us-central1' } });
  expect(memory).toMatchObject({ protocol: 'vertex', vertex: { auth: 'apiKey' } });
  expect(storage.config.routes.memory).toEqual({ mode: 'independent', channelId: memory.id, modelId: 'memory-model' });
  expect(storage.session).toContainEqual([`heijin.credential.v1:vertex/oauth/${story.id}`, token]);
  expect(storage.session).toContainEqual([`heijin.credential.v1:vertex/apiKey/${memory.id}`, apiKey]);

  await page.reload();
  await openAiSettings(page);
  await settingsCategory(page, '模型分配');
  await expect(input('记忆总结模型 ID')).toHaveValue('memory-model');
  await openChannel(settings, '记忆云');
  await expect(input('API 密钥')).toHaveValue(apiKey);
  await remember.click();
  await saveAi(settings);
  const keySlot = `heijin.credential.v1:vertex/apiKey/${memory.id}`;
  expect(await page.evaluate(slot => [localStorage.getItem(slot), sessionStorage.getItem(slot)], keySlot)).toEqual([apiKey, null]);
  await button('标准（OAuth）').click();
  await expect(input('OAuth 访问令牌')).toHaveValue('');
  await input('项目 ID').fill(project);
  await input('OAuth 访问令牌').fill('new-synthetic-vertex-token');
  await saveAi(settings);
  expect(await page.evaluate(slot => [localStorage.getItem(slot), sessionStorage.getItem(slot)], keySlot)).toEqual([null, null]);
  await openChannel(settings, '叙事云');
  await expect(input('项目 ID')).toHaveValue(project);
  await expect(input('区域')).toHaveValue('us-central1');
  await expect(input('OAuth 访问令牌')).toHaveValue(token);
  await choosePreset(settings, 'Gemini');
  await expect(input('API 密钥')).toHaveValue('');
  expect(calls.map(request => request.url())).toEqual([
    standard + 'custom-model-001:generateContent', standard + 'custom-model-001:generateContent',
    express + 'express-model:generateContent',
  ]);
  const auth = [`Bearer ${expired}`, `Bearer ${token}`, undefined];
  for (const [index, request] of calls.entries()) {
    const headers = request.headers();
    expect(request.method()).toBe('POST');
    expect(headers.authorization).toBe(auth[index]);
    expect(headers['x-goog-api-key']).toBe(index === 2 ? apiKey : undefined);
    expect(request.postData()).not.toMatch(/synthetic-vertex-/);
    expect(request.postDataJSON()).toMatchObject({
      contents: [{ role: 'user', parts: [{ text: '请仅回复 OK。' }] }],
      generationConfig: { maxOutputTokens: 512 },
    });
  }
});

async function exportedSave(page: Page) {
  const result = await page.evaluate(async () => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/services/storage/backup.ts', '/src/services/ai/inspection.ts'];
    const [{ SaveRepository }, { serializeBackup }, { requestInspections }] = await Promise.all(paths.map(path => import(path)));
    const repo = await SaveRepository.open();
    try {
      const backup = await serializeBackup(await repo.exportBackup(['save-a']), 'test');
      const { state, draft } = JSON.parse(backup).saves[0];
      const inspections = requestInspections.getSnapshot();
      const sensitive = /synthetic-vertex-|private detail/;
      return {
        turnNumber: state.turnNumber, failures: draft?.failures,
        backupLeak: sensitive.test(backup), inspectionLeak: sensitive.test(JSON.stringify(inspections)),
        protocol: inspections[0]?.route.protocol,
      };
    } finally { repo.close(); }
  });
  expect(result).toMatchObject({ backupLeak: false, inspectionLeak: false, protocol: 'vertex' });
  return result;
}

test('已有存档更换过期的 Vertex OAuth 令牌后手动重试流式叙事，独立渠道完成实体、变量、场外与记忆总结', async ({ page, isMobile }) => {
  await page.goto('/');
  await writeSummaryFixture(page, { count: 31, automatic: false, entities: true });
  await page.evaluate(async ({ project, expired, apiKey }) => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/domain/drafts.ts',
      '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts'];
    const [{ SaveRepository }, { createTurnDraft }, { readAiConfig, saveAiConfig, newChannel },
      { CredentialVault, credentialId }] = await Promise.all(paths.map(path => import(path)));
    const repo = await SaveRepository.open();
    try {
      const state = await repo.load('save-a');
      await repo.saveDraft(createTurnDraft(state.saveId, state.revision, 'vertex-turn', 'regular', ''), null);
    } finally { repo.close(); }
    const config = readAiConfig(localStorage);
    const story = newChannel('vertex'), other = newChannel('vertex');
    story.name = '叙事云';
    story.vertex = { auth: 'oauth', projectId: project, location: 'us-central1' };
    other.vertex.auth = 'apiKey';
    other.compatibility.jsonMode = true;
    config.channels = [story, other];
    config.routes.story.channelId = story.id;
    for (const stage of ['entities', 'variables', 'world', 'memory']) config.routes[stage].channelId = other.id;
    saveAiConfig(localStorage, config);
    const vault = new CredentialVault(sessionStorage, localStorage);
    vault.set(credentialId(story), expired);
    vault.set(credentialId(other), apiKey);
  }, { project, expired, apiKey });

  const calls: Request[] = [];
  const responses: Record<string, string> = {
    entities: '<接触者>[]</接触者>' + variableTextEnvelope('<命令></命令>'),
    variables: variableTextEnvelope('<命令>\nset worldClock = "2026-10-18T08:01:00+08:00"\n</命令>'),
    world: JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] }),
    memory: summaryWire({}).choices[0].message.content,
  };
  await page.route(aiRequest, async route => {
    const request = route.request();
    calls.push(request);
    const model = new URL(request.url()).pathname.split('/').at(-1)!.split(':')[0];
    if (request.headers().authorization === `Bearer ${expired}`) {
      await route.fulfill(unauthorized);
    } else if (model === 'story') {
      const frames = [reply('<thinking>沿江观察。</thinking><正文>林舟在桥下停步，'),
        reply('等了一分钟。</正文><短期记忆>桥下等候。</短期记忆><变量规划>[]</变量规划>', 'STOP')];
      await route.fulfill({ contentType: 'text/event-stream', body: frames.map(frame => `data: ${JSON.stringify(frame)}\n\n`).join('') });
    } else await route.fulfill({ json: reply(responses[model], 'STOP') });
  });
  await page.reload();
  await openStoredSave(page);
  const send = page.getByRole('button', { name: '发送', exact: true });
  const storyURL = standard + 'story:streamGenerateContent?alt=sse';
  await page.locator('#player-input').fill('在桥下稍等');
  const denied = page.waitForResponse(storyURL);
  await send.click();
  expect((await denied).status()).toBe(401);
  await expect(page.getByText('正文生成失败').first()).toBeVisible();
  if (!isMobile) await openWorkflowDiagnostics(page);
  const log = page.getByTestId('runtime-log');
  await expect(log).toContainText('HTTP 状态：401');
  await expect(log).toContainText('OAuth 访问令牌');
  await expect(log).toContainText('渠道与密钥');
  await expect(log).toContainText('保存 AI 配置');
  await expect(log).not.toContainText(/private detail|synthetic-vertex-/);
  const failed = await exportedSave(page);
  expect(failed.turnNumber).toBe(31);
  expect(failed.failures).toMatchObject([{ stage: 'story', errorCode: 'authorization' }]);
  if (isMobile) await page.keyboard.press('Escape');
  else await workflowTrigger(page).click();

  const channels = await openAiSettings(page);
  await openChannel(channels, '叙事云');
  const credential = channels.getByLabel('OAuth 访问令牌', { exact: true });
  await expect(credential).toHaveValue(expired);
  await credential.fill(token);
  await saveAi(channels);
  await channels.getByRole('button', { name: '关闭资料界面', exact: true }).click();
  await expect(page.locator('#player-input')).toHaveValue('在桥下稍等');
  expect(calls).toHaveLength(1);
  const worldResponse = page.waitForResponse(express + 'world:generateContent');
  await send.click();
  await worldResponse;
  await expect(page.getByRole('region', { name: '四阶段工作流' }).getByRole('status')).toContainText('本回合已结算');
  const committed = await summaryState(page);
  expect(committed.turnNumber).toBe(32);
  expect(committed.journal.at(-1).story.narrative).toContain('林舟在桥下停步，等了一分钟。');
  expect(Date.parse(committed.worldClock)).toBe(Date.parse('2026-10-18T08:01:00+08:00'));
  const settings = await summaryPage(page);
  await settings.getByRole('button', { name: '立即总结 · 短期 → 中期', exact: true }).click();
  await expect.poll(async () => (await summaryState(page)).memories.medium.length).toBe(1);
  expect(calls.map(request => request.url())).toEqual([
    storyURL, storyURL,
    ...['entities', 'variables', 'world', 'memory'].map(stage => express + stage + ':generateContent'),
  ]);
  expect(calls.slice(0, 2).map(request => request.headers().authorization)).toEqual([`Bearer ${expired}`, `Bearer ${token}`]);
  for (const request of calls) expect(request.postData()).not.toContain('synthetic-vertex-');
  for (const request of calls.slice(2)) {
    expect(request.headers()['x-goog-api-key']).toBe(apiKey);
    expect(request.headers().authorization).toBeUndefined();
  }
  expect(calls[5].postDataJSON().generationConfig.responseMimeType).toBe('application/json');
  expect(calls[3].postDataJSON().generationConfig.responseMimeType).toBeUndefined();
  expect(JSON.stringify(await summaryState(page))).not.toContain('synthetic-vertex-');
  expect((await exportedSave(page)).turnNumber).toBe(32);
});
