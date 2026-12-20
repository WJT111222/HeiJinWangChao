import { openStoredSave } from './helpers/home';
import { workflowTrigger, openStoryInspection, openStageRaw } from './helpers/gameLayout';
import { openWorldArchive, openSettings, goHome } from './helpers/gameLayout';
import { openGameTools, openWorkflowDiagnostics } from './helpers/gameLayout';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { expect, test } from './helpers/test';
import type { Page } from '@playwright/test';
// 电脑端流程测试：只在 desktop 项目运行。三阶段、存档、校验等逻辑两端共用，手机界面由 mobile-* 专项覆盖。
test.skip(({ isMobile }) => isMobile, '电脑端流程测试，手机界面由 mobile-* 专项覆盖');

type Plan = { chunks?: string[]; onNextChunk?: (send: () => void) => void; status?: number; gap?: number; delay?: number; reasoning?: string; finishReason?: string };
const story = '【旁白】公交车在街边缓缓停下。\n\n行人沿着站台散开，你仍站在原地。';
const displayedStory = '公交车在街边缓缓停下。\n\n行人沿着站台散开，你仍站在原地。';
const result = (narrative = story) =>
  `<thinking>本轮创作提纲：保持人物与场景连续，按行动呈现事实。</thinking><正文>${narrative}</正文><短期记忆>等车</短期记忆><变量规划>[{"group":"time","observedFact":"内部指导绝不进入阅读区"}]</变量规划><行动选项>看看站台\n留在原地\n询问路线</行动选项>`;
let server: Server;
let baseUrl: string;
let plans: Plan[];
let requests: Record<string, unknown>[];
const timers = new Set<ReturnType<typeof setTimeout>>();
function later(work: () => void, ms: number) {
  const timer = setTimeout(() => {
    timers.delete(timer);
    work();
  }, ms);
  timers.add(timer);
}
test.beforeEach(async () => {
  plans = [];
  requests = [];
  server = createServer(async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', 'content-type,authorization');
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
      return;
    }
    let body = '';
    for await (const chunk of request) body += String(chunk);
    requests.push(JSON.parse(body));
    const plan = plans.shift() ?? {};
    later(() => {
      if (response.destroyed) return;
      if (plan.status) {
        response.writeHead(plan.status).end('mock-browser-key 供应商私有错误');
        return;
      }
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.flushHeaders();
      const chunks = plan.chunks ?? [result()];
      if (plan.reasoning) response.write('data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: plan.reasoning } }] }) + '\n\n');
      let index = 0;
      function send() {
        if (response.destroyed) return;
        if (index === chunks.length) {
          response.end(
            'data: ' +
              JSON.stringify({
                choices: plan.finishReason ? [{ delta: {}, finish_reason: plan.finishReason }] : [],
                usage: { prompt_tokens: 42, completion_tokens: 7, total_tokens: 49 },
              }) +
              '\n\ndata: [DONE]\n\n',
          );
          return;
        }
        response.write(
          'data: ' +
            JSON.stringify({ choices: [{ delta: { content: chunks[index++] } }] }) +
            '\n\n',
        );
        if (plan.onNextChunk && index < chunks.length) plan.onNextChunk(send);
        else later(send, plan.gap ?? 15);
      }
      send();
    }, plan.delay ?? 0);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('缺少测试端口');
  baseUrl = `http://127.0.0.1:${address.port}/v1`;
});
test.afterEach(async () => {
  if (!server) return; // 被跳过的用例没有启动模拟服务器
  timers.forEach(clearTimeout);
  timers.clear();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
async function seed(page: Page, mode: 'opening' | 'regular' | 'none' = 'opening') {
  await page.goto('/');
  const before = await page.evaluate(
    async ({ baseUrl, mode }) => {
      const creationPath = '/src/ui/creation/model.ts';
      const repositoryPath = '/src/services/storage/saveRepository.ts';
      const settingsPath = '/src/ui/settings/model.ts';
      const configPath = '/src/services/ai/configuration.ts';
      const vaultPath = '/src/services/ai/credentials.ts';
      const draftsPath = '/src/domain/drafts.ts';
      const orderPath = '/src/prompts/order.ts';
      const { createProfileSave, newCreation } = await import(creationPath);
      const { SaveRepository } = await import(repositoryPath);
      const { defaultSettings, settingsKey } = await import(settingsPath);
      const { defaultAiConfig, newChannel, saveAiConfig } = await import(configPath);
      const { CredentialVault } = await import(vaultPath);
      const { createTurnDraft } = await import(draftsPath);
      const { savePromptOrder } = await import(orderPath);
      const settings = defaultSettings();
      settings.prompts.minNarrativeChars = 10;
      localStorage.setItem(settingsKey, JSON.stringify(settings));
      const config = defaultAiConfig(),
        channel = newChannel();
      channel.baseUrl = baseUrl;
      channel.defaultModel = 'browser-story-mock';
      config.channels = [channel];
      config.routes.story = { channelId: channel.id, modelId: '' };
      saveAiConfig(localStorage, config);
      new CredentialVault(sessionStorage, localStorage).set(channel.id, 'mock-browser-key');
      savePromptOrder(localStorage, { 'writing.conflict_pacing': 81, 'writing.emotion_guard': 80 });
      const form = newCreation();
      // 此套专门验证既有固定时钟草稿的流式/恢复；新待定开局另有真实创角回归。
      delete form.openingTimePending;
      form.worldClock = '2026-10-18T08:00:00+08:00';
      form.saveId = 'story-e2e-a';
      form.person = {
        name: '正文测试角色',
        age: '30',
        gender: '女性',
        appearance: '短发',
        personality: '冷静',
      };
      form.profession = '教师';
      const repo = await SaveRepository.open();
      const state = await createProfileSave(repo, form, settings, localStorage);
      if (mode !== 'opening') {
        await repo.deleteDraft(state.saveId, 0);
        if (mode === 'regular')
          await repo.saveDraft(
            createTurnDraft(state.saveId, 0, 'existing-regular', 'regular', '绑定的本回合行动'),
            null,
          );
      }
      form.saveId = 'story-e2e-b';
      form.person.name = '另一个存档角色';
      await createProfileSave(repo, form, settings, localStorage);
      repo.close();
      return JSON.stringify(state);
    },
    { baseUrl, mode },
  );
  await page.goto('/#game/story-e2e-a'); await openGameTools(page);
  await page.reload(); await openGameTools(page);
  await expect(page.getByRole('heading', { name: '正文测试角色' })).toBeVisible();
  return before;
}
async function stored(page: Page, id = 'story-e2e-a') {
  return page.evaluate(async (id) => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try {
      return { state: JSON.stringify(await repo.load(id)), draft: await repo.loadDraft(id) };
    } finally {
      repo.close();
    }
  }, id);
}
// 每次失败只允许写入本次失败摘要、草稿修订和可续写的原文。
async function expectFailedStory(page: Page, before: Awaited<ReturnType<typeof stored>>, errorCode: string, partial?: string) {
  const draft = before.draft;
  const failed = await stored(page);
  expect(failed).toEqual({
    state: before.state,
    draft: {
      ...draft, draftRevision: draft.draftRevision + 1,
      stageStatus: { ...draft.stageStatus, story: 'failed' },
      failures: [...draft.failures, { stage: 'story', attempt: draft.failures.length + 1,
        storyRevision: draft.storyRevision, errorCode, retryable: false }],
      storyPartial: partial === undefined ? undefined : { text: partial, continuations: 0, storyRevision: draft.storyRevision, writing: expect.objectContaining({ source: 'native' }) },
    },
  });
  return failed;
}
async function discardForRetry(page: Page, failed: Awaited<ReturnType<typeof stored>>) {
  const sent = requests.length;
  if (await page.locator('.workflow-disclosure[open]').count()) await workflowTrigger(page).click();
  await page.getByTestId('story-reader').getByRole('button', { name: '放弃这段' }).click();
  const expected = { state: failed.state, draft: { ...failed.draft,
    draftRevision: failed.draft.draftRevision + 1, storyPartial: undefined } };
  await expect.poll(() => stored(page)).toEqual(expected);
  expect(requests).toHaveLength(sent);
  await openGameTools(page);
  return expected;
}
async function generated(page: Page) {
  await expect(page.getByRole('region', { name: '四阶段工作流' }).locator('.workflow-stages > li').nth(0)).toContainText('已完成');
}
test('真实开局流式分片、资料面板不打断、只展示正文，草稿刷新与行动复制、快照统计', async ({
  page,
}, info) => {
  const before = await seed(page);
  plans.push({
    chunks: [
      '<thinking>按真实场景续写，不代替玩家决定。',
      '</thinking>',
      '<正',
      '文>【旁白】公交车',
      '在街边缓缓停下。\n\n',
      '行人沿着站台散开，你仍站在原地。<',
      '/正文><短期记忆>等车</短期记忆><变量',
      '规划>[{"group":"time","observedFact":"内部指导绝不进入阅读区"}]</变量规划><行动选项>看看站台\n留在原地\n询问路线</行动选项>',
    ],
    gap: 200,
  });
  await page.getByLabel('你的行动').fill('仅编辑输入，不能覆盖空开局偏好');
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
  await expect(page.getByRole('article', { name: '流式正文预览' })).toContainText('公交车');
  expect((await stored(page)).draft.story).toBeUndefined();
  await openGameTools(page);
  await openWorldArchive(page); await page
    .getByRole('complementary', { name: '世界资料' })
    .getByRole('button', { name: /NPC/ })
    .click();
  await expect(page.getByRole('dialog', { name: 'NPC', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await openGameTools(page);
  await generated(page);
  const reader = page.getByTestId('story-reader');
  await expect(reader).toContainText(displayedStory);
  await expect(reader).not.toContainText('【旁白】');
  await expect(reader).not.toContainText('内部指导');
  await expect(reader).not.toContainText('<正文>');
  expect(requests).toHaveLength(1);
  const body = JSON.stringify(requests[0]);
  expect(body).toContain('PLAYER_ACTION');
  expect(body).not.toContain('仅编辑输入');
  expect(body).toContain('开局');
  const saved = await stored(page);
  expect(saved.state).toBe(before);
  expect(saved.draft.userInput).toBe('');
  expect(saved.draft.story.summary).toBe('等车');
  expect(saved.draft.story.narrative).toBe(story);
  expect(saved.draft.storyRevision).toBe(1);
  if (await page.locator('.workflow-summary').isVisible()) await workflowTrigger(page).click();
  await page.getByRole('button', { name: '看看站台', exact: true }).click();
  await expect(page.getByLabel('你的行动')).toHaveValue('仅编辑输入，不能覆盖空开局偏好，看看站台');
  expect(requests).toHaveLength(1);
  await expect(page.getByRole('button', { name: '发送', exact: true })).toBeDisabled();
  await openSettings(page);
  await page.getByRole('button', { name: '提示词管理', exact: true }).click();
  await page.getByRole('button', { name: '高级', exact: true }).click();
  await page.getByRole('combobox', { name: '数据来源', exact: true }).selectOption('actual');
  const internal = page.getByRole('region', { name: '上下文与统计' });
  await expect(internal).toContainText('browser-story-mock');
  await expect(internal).toContainText('stages.opening.story');
  await expect(internal).toContainText('42');
  await expect(internal).toContainText('49');
  await expect(internal).not.toContainText('mock-browser-key');
  await expect(internal.getByLabel('完整内部上下文')).toHaveCount(0);
  const order = await internal.locator('li').allTextContents();
  expect(order.join()).toContain('writing.conflict_pacing');
  expect(order.findIndex((value) => value.includes('writing.emotion_guard'))).toBeLessThan(
    order.findIndex((value) => value.includes('writing.conflict_pacing')),
  );
  await page.keyboard.press('Escape');
  await page.reload(); await openGameTools(page);
  await generated(page);
  await expect(page.getByTestId('story-reader')).toContainText(displayedStory);
  expect((await stored(page)).state).toBe(before);
  await page.screenshot({ path: info.outputPath('story-runtime.png'), fullPage: true });
});
test('有效正文草稿没有主动重生成入口，刷新后保持原稿且不请求模型', async ({ page }) => {
  const before = await seed(page);
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click(); await generated(page);
  const saved = await stored(page);
  await expect(page.getByRole('button', { name: /重新 Roll|重新生成正文/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '生成开局正文', exact: true })).toHaveCount(0);
  await page.reload(); await openGameTools(page); await generated(page);
  expect(await stored(page)).toEqual(saved); expect(saved.state).toBe(before); expect(requests).toHaveLength(1);
});
test('快速重复点击、取消重试、迟到请求与切档隔离、刷新保留空草稿', async ({ page }) => {
  const before = await seed(page); plans.push({ delay: 1500 });
  await page.getByRole('button', { name: '生成开局正文', exact: true }).evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  await expect.poll(() => requests.length).toBe(1);
  await page.getByRole('button', { name: '取消生成', exact: true }).click();
  expect((await stored(page)).draft.story).toBeUndefined();
  plans.push({ delay: 1500 }); await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
  await expect.poll(() => requests.length).toBe(2); await goHome(page);
  await openStoredSave(page, '另一个存档角色'); await openGameTools(page, true);
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click(); await generated(page);
  expect((await stored(page)).draft.story).toBeUndefined(); expect((await stored(page, 'story-e2e-b')).draft.storyRevision).toBe(1); expect((await stored(page)).state).toBe(before);
  await page.goto('/#game/story-e2e-a'); await openGameTools(page);
  plans.push({ delay: 1200 }); await page.getByRole('button', { name: '生成开局正文', exact: true }).click(); await expect.poll(() => requests.length).toBe(4);
  await page.reload(); await openGameTools(page); expect((await stored(page)).draft.story).toBeUndefined();
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click(); await generated(page);
});
test('已有 regular 草稿生成正确模式，没有草稿时不自动创建下一回合', async ({ page }) => {
  const before = await seed(page, 'regular');
  await page.getByLabel('你的行动').fill('编辑文本不会替换绑定输入');
  await page.getByRole('button', { name: '生成本回合正文', exact: true }).click();
  await generated(page);
  expect(JSON.stringify(requests[0])).toContain('绑定的本回合行动');
  expect(JSON.stringify(requests[0])).not.toContain('编辑文本不会替换绑定输入');
  expect((await stored(page)).draft.story.turnKind).toBe('regular');
  expect((await stored(page)).state).toBe(before);
  await page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    const draft = await repo.loadDraft('story-e2e-a');
    await repo.deleteDraft('story-e2e-a', draft.draftRevision);
    repo.close();
  });
  await page.reload(); await openGameTools(page);
  await expect(page.getByRole('region', { name: '四阶段详情' }).getByText(/没有可执行的回合草稿/)).toBeVisible();
  await expect(page.getByRole('button', { name: '生成开局正文', exact: true })).toBeDisabled();
  expect((await stored(page)).draft).toBeUndefined();
  expect(requests).toHaveLength(1);
});
test('长篇流式阅读自动跟随、手动上滚暂停、恢复跟随，移动端无横向溢出', async ({ page }) => {
  await seed(page);
  const long = '【旁白】雨落在站台上，行人安静等候。\n\n'.repeat(140);
  // Release each SSE chunk after the corresponding scroll has actually finished.
  let nextChunk!: () => void;
  plans.push({
    chunks: [
      '<thinking>本轮创作提纲：保持人物与场景连续，按行动呈现事实。</thinking><正文>' + long,
      '新到的车辆停在站台旁。',
      '\n\n' + '站台上的行人依次上车。\n'.repeat(8) + '最后一位乘客上了车。',
      '</正文><短期记忆>等候</短期记忆><变量规划>[]</变量规划><行动选项>看看站台\n留在原地\n询问路线</行动选项>',
    ],
    onNextChunk: send => { nextChunk = send; },
  });
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
  await workflowTrigger(page).click();
  const reader = page.getByTestId('story-reader');
  const preview = reader.getByTestId('stream-narrative');
  const atEnd = () => expect.poll(() => reader.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(2);
  await expect(preview).toContainText('雨落在站台');
  await expect.poll(() => reader.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await atEnd();
  await reader.hover();
  await page.mouse.wheel(0, -await reader.evaluate(el => el.scrollHeight));
  await expect.poll(() => reader.evaluate(el => el.scrollTop)).toBe(0);
  const bottom = page.getByRole('navigation', { name: '正文快捷导航', exact: true })
    .getByRole('button', { name: '回到底部', exact: true });
  await expect(bottom).toBeInViewport({ ratio: 1 });
  await expect(bottom).toBeEnabled();
  nextChunk();
  await expect(preview).toContainText('新到的车辆');
  expect(await reader.evaluate(el => el.scrollTop)).toBe(0);
  await bottom.click();
  await atEnd();
  const position = await reader.evaluate(el => el.scrollTop);
  expect(position).toBeGreaterThan(0);
  nextChunk();
  await expect(preview).toContainText('最后一位乘客上了车。');
  await atEnd();
  expect(await reader.evaluate(el => el.scrollTop)).toBeGreaterThan(position);
  nextChunk();
  await openGameTools(page);
  await generated(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(reader).not.toContainText('变量规划');
});


test('P6：完整文本与原生思考在统一原文查看，正文/存档隔离，刷新清除临时资料', async ({ page }) => {
  const before = await seed(page);
  plans.push({ reasoning: '公开原生标记 mock-browser-key', chunks: [result().replace('本轮创作提纲：保持人物与场景连续，按行动呈现事实。', '私人规划标记，不是正文事实。')] });
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click(); await generated(page);
  const reader = page.getByTestId('story-reader'); await expect(reader).toContainText(displayedStory);
  await expect(reader).not.toContainText('私人规划标记'); await expect(reader).not.toContainText('公开原生标记');
  const inspection = page.locator('.wf-raw'); await expect(inspection.locator('pre')).toHaveCount(0);
  const saved = await stored(page); expect(saved.state).toBe(before); expect(JSON.stringify(saved.draft)).not.toContain('私人规划标记');
  await openStoryInspection(page);
  await expect(inspection.getByRole('textbox', { name: '正文模型完整原文', exact: true })).toHaveValue(/<thinking>私人规划标记/);
  await expect(inspection.getByRole('textbox', { name: '正文模型完整原文', exact: true })).toHaveValue(/公开原生标记/);
  await expect(inspection.locator('textarea')).toHaveCount(1);
  await expect(inspection.getByLabel('供应商公开原生思考全文', { exact: true })).toHaveCount(0);
  await expect(inspection).not.toContainText('mock-browser-key'); expect(await stored(page)).toEqual(saved); expect(requests).toHaveLength(1);
  const messages = requests[0].messages as { role: string; content: string }[];
  expect(messages.slice(-3).map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
  expect(messages.filter((message) => message.content.includes('### Step 0｜'))).toHaveLength(1);
  await page.reload(); await openGameTools(page); await openStoryInspection(page);
  await expect(inspection).toContainText('没有可恢复的模型原文'); await expect(reader).toContainText(displayedStory);
  expect(await stored(page)).toEqual(saved); expect(requests).toHaveLength(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('P6：截断请求不保存正文，明确预算诊断；失败重试无原生输出依然成功', async ({ page }) => {
  await seed(page); const saved = await stored(page);
  plans.push({ reasoning: '只有临时原生内容', finishReason: 'length', chunks: ['<thinking>长规划尚未结束'] });
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('达到输出上限'); const failed = await expectFailedStory(page, saved, 'output_limit', '<thinking>长规划尚未结束');
  expect(requests).toHaveLength(1);
  await discardForRetry(page, failed);
  plans.push({}); await page.getByRole('button', { name: '生成开局正文', exact: true }).click(); await generated(page);
  expect((await stored(page)).draft.storyRevision).toBe(1); expect(requests).toHaveLength(2);
  const inspection = await openStoryInspection(page);
  // 统一原文视图应精确显示重试响应；上次失败的独立思考不能混入。
  await expect(inspection.getByRole('textbox', { name: '正文模型完整原文', exact: true })).toHaveValue(result());
});

test('Story精确诊断：1268/1500字符直接可见，可复制单条，原文仍可查看且不自动重试', async ({ page }) => {
  await seed(page);
  await page.evaluate(async () => {
    const path = '/src/ui/settings/model.ts', { settingsKey } = await import(path);
    const value = JSON.parse(localStorage.getItem(settingsKey)!); value.prompts.minNarrativeChars = 1500;
    localStorage.setItem(settingsKey, JSON.stringify(value));
  });
  // Reload settings; clipboard is installed after reload so it remains a deterministic browser Mock.
  await page.reload(); await openGameTools(page);
  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value: string) => { Reflect.set(window, 'copiedStoryDiagnostic', value); } } }); });
  const before = await stored(page), raw = result('字'.repeat(1268)); plans.push({ chunks: [raw] });
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
  const alert = page.getByRole('alert'); await expect(alert).toContainText('正文长度不足');
  await expect(alert).toContainText('1268 字符'); await expect(alert).toContainText('1500 字符'); await expect(alert).toContainText('本次正文未保存');
  const log = page.getByTestId('runtime-log'); await expect(log).toContainText('narrative_short');
  await openWorkflowDiagnostics(page); await log.getByRole('button', { name: '复制此条' }).click(); await expect(log).toContainText('已复制此条错误日志');
  const copied = JSON.parse(await page.evaluate(() => Reflect.get(window, 'copiedStoryDiagnostic')));
  expect(copied).toMatchObject({ stage: 'story', code: 'invalid_output', storyRule: 'narrative_short', actualCount: 1268, minimumCount: 1500 });
  expect(JSON.stringify(copied)).not.toContain('字'.repeat(20)); expect(JSON.stringify(copied)).not.toContain('mock-browser-key');
  await expect(await openStageRaw(page, 'story')).toContainText('未通过验收');
  await expect(page.locator('.stage-responses')).toContainText('正文长度不足');
  expect(await page.getByLabel('正文模型完整原文').textContent()).toBe(raw);
  const failed = await expectFailedStory(page, before, 'invalid_output'); expect(requests).toHaveLength(1);
  await page.reload(); await openGameTools(page); expect(await stored(page)).toEqual(failed); expect(requests).toHaveLength(1);
});

test('Story标签与变量规划诊断分别定位；只有玩家明确重试才再次请求，合法原协议仍成功', async ({ page }) => {
  await seed(page); const before = await stored(page);
  const cases = [
    [result().replace(/<正文>.*?<\/正文>/s, ''), 'tag_missing', '标签：<正文>'],
    [result().replace('</行动选项>', ''), 'tag_unclosed', '未闭合'], // 最后一段缺闭合＝可能被截断，仍拒绝；中间段缺闭合会按下一个开标签补回，见下方成功用例。
    [result().replace('等车</短期记忆>', ' </短期记忆>'), 'summary_empty', '<短期记忆> 内容为空'],
  ];
  let last = before;
  for (const [index, [raw, rule, message]] of cases.entries()) {
    plans.push({ chunks: [raw] }); await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText(message);
    const latest = page.getByTestId('runtime-log').locator('li').first(); await expect(latest).toContainText(rule);
    await expect(latest).not.toContainText('private-game-detail'); await expect(latest).not.toContainText('mock-browser-key');
    last = await expectFailedStory(page, last, 'invalid_output',
      rule === 'tag_missing' || rule === 'tag_unclosed' ? raw : undefined);
    expect(requests).toHaveLength(index + 1);
    if (last.draft.storyPartial) last = await discardForRetry(page, last);
  }
  // 模型漏写 </正文> 直接开 <短期记忆>：边界无歧义，整回合照常保存，正文不混入后续段落（合法原协议的成功在本文件其他用例覆盖）。
  const repaired = result()
    .replace('本轮创作提纲：保持人物与场景连续，按行动呈现事实。', ' ')
    .replace('看看站台\n留在原地\n询问路线', '等候\n离开')
    .replace('</正文>', '')
    .replace(/<变量规划>.*?<\/变量规划>/s, '<变量规划>[private-game-detail</变量规划>');
  plans.push({ finishReason: 'stop', chunks: [repaired] });
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click(); await generated(page);
  expect((await stored(page)).draft.story.narrative).toBe(story);
  expect((await stored(page)).draft.story.summary).toBe('等车');
  expect((await stored(page)).state).toBe(before.state); expect(requests).toHaveLength(cases.length + 1);
  expect((await stored(page)).draft.story.variableGuideRaw).toBe('[private-game-detail');
  expect((await stored(page)).draft.story.actionOptions).toEqual(['等候', '离开']);
});

test('Story后置凭证拒绝同步到原文面板，诊断与原文均不泄露密钥', async ({ page }) => {
  await seed(page); const before = await stored(page);
  plans.push({ chunks: [result(story + 'mock-browser-key')] }); await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('模型输出包含凭证内容');
  const log = page.getByTestId('runtime-log'); await expect(log).toContainText('credential_output'); await expect(log).not.toContainText('mock-browser-key');
  const panel = await openStageRaw(page, 'story'); await expect(panel).toContainText('未通过验收'); await expect(panel).toContainText('credential_output'); await expect(panel).not.toContainText('mock-browser-key');
  await expect(panel.getByText('正文程序校验后的结果', { exact: true })).toHaveCount(0);
  await expectFailedStory(page, before, 'invalid_output'); expect(requests).toHaveLength(1);
});

test('Story保存版本冲突保留原DataError处理，原文面板显示具体失败而非校验成功', async ({ page }) => {
  await seed(page); const before = await stored(page);
  await page.evaluate(async () => {
    const repoPath = '/src/services/storage/saveRepository.ts', errorPath = '/src/domain/common.ts';
    const [{ SaveRepository }, { DataError }] = await Promise.all([import(repoPath), import(errorPath)]);
    SaveRepository.prototype.saveDraft = async () => { throw new DataError('DRAFT_CONFLICT', 'private-storage-detail'); };
  });
  await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('存档或草稿版本已变化');
  await expect(page.getByTestId('runtime-log')).toContainText('draft_conflict');
  await expect(page.getByTestId('runtime-log')).not.toContainText('private-storage-detail');
  await expect(await openStageRaw(page, 'story')).toContainText('未通过验收');
  await expect(page.locator('.stage-responses')).toContainText('draft_conflict');
  expect(await stored(page)).toEqual(before); expect(requests).toHaveLength(1);
});
