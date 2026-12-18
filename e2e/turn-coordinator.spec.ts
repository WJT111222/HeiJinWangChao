import { variableReply } from '../src/tests/fixtures/variableReply';
import { openGameTools, openWorkflowDiagnostics, goHome } from './helpers/gameLayout';
import { expect, test } from './helpers/test';
import type { Page } from '@playwright/test';
import type { StageResponse } from '../src/services/ai/stageResponses';
// 电脑端流程测试：只在 desktop 项目运行。三阶段、存档、校验等逻辑两端共用，手机界面由 mobile-* 专项覆盖。
test.skip(({ isMobile }) => isMobile, '电脑端流程测试，手机界面由 mobile-* 专项覆盖');

type Stage = 'story' | 'variables' | 'world';
function holdRequest() {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { hold, release };
}
async function seed(page: Page, mode: 'opening' | 'regular' = 'opening') {
  await page.goto('/');
  const before = await page.evaluate(async (mode) => {
    const repositoryPath = '/src/services/storage/saveRepository.ts',
      fixturePath = '/src/tests/fixtures/world.ts',
      draftPath = '/src/domain/drafts.ts',
      configPath = '/src/services/ai/configuration.ts',
      credentialPath = '/src/services/ai/credentials.ts',
      settingsPath = '/src/ui/settings/model.ts';
    const { SaveRepository } = await import(repositoryPath),
      { worldState } = await import(fixturePath),
      { createTurnDraft } = await import(draftPath),
      { defaultAiConfig, newChannel, saveAiConfig } = await import(configPath),
      { CredentialVault } = await import(credentialPath),
      { defaultSettings, settingsKey } = await import(settingsPath);
    const settings = defaultSettings(); settings.runtime.useEntityStage = false;
    settings.prompts.minNarrativeChars = 5;
    settings.prompts.actionOptions = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const channel = newChannel(),
      config = defaultAiConfig();
    channel.baseUrl = 'https://turn.mock.invalid/v1';
    channel.compatibility.jsonMode = true;
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'story' };
    config.routes.variables = { mode: 'independent', channelId: channel.id, modelId: 'variables' };
    config.routes.world = { mode: 'independent', channelId: channel.id, modelId: 'world' };
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(channel.id, 'mock-auto-key');
    const repo = await SaveRepository.open();
    let state = await repo.create({ ...worldState(), title: '自动协调测试（隔离）' });
    if (mode === 'regular') {
      const turnFixturePath = '/src/tests/fixtures/turn.ts';
      const { completeDraft, submission } = await import(turnFixturePath);
      const completed = await completeDraft(repo, { variables: { commands: [], rejectedSuggestions: [], unresolved: [] }, world: { worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] } });
      const committed = await repo.commitTurn(submission(completed));
      state = committed.state;
      await repo.deleteDraft(state.saveId, committed.draft.draftRevision);
    }
    await repo.saveDraft(createTurnDraft('save-a', state.revision, 'turn-a', mode, mode === 'regular' ? '主角完成用餐' : '', true, true, false), null);
    repo.close();
    return JSON.stringify(state);
  }, mode);
  await page.goto('/#game/save-a'); await openGameTools(page);
  await page.reload(); await openGameTools(page);
  await expect(page.getByRole('region', { name: '四阶段工作流' })).toBeVisible();
  return before;
}
async function stored(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts',
      { SaveRepository } = await import(path),
      repo = await SaveRepository.open();
    try {
      return {
        formal: JSON.stringify(await repo.load('save-a')),
        draft: await repo.loadDraft('save-a'),
      };
    } finally {
      repo.close();
    }
  });
}
const narrative = '经过十分钟，主角完成用餐。主角已经用现金支付30元吃饭。';
function payload(stage: Stage, bad = false) {
  const text = bad
    ? '{bad-json'
    : stage === 'story'
      ? `<thinking>本轮创作提纲：保持人物与场景连续，按行动呈现事实。</thinking><正文>${narrative}</正文><短期记忆>用餐</短期记忆><变量规划>[]</变量规划>`
      : (stage === 'variables' ? variableReply : JSON.stringify)(
          stage === 'variables'
            ? {
                commands: [
                  {
                    type: 'SetWorldClock',
                    commandId: 'clock',
                    worldClock: '2026-10-18T08:10:00+08:00',
                    evidence: '经过十分钟，主角完成用餐。',
                  },
                  {
                    type: 'SpendFunds',
                    commandId: 'meal',
                    account: { currencyId: 'CNY', kind: 'cash' },
                    amount: 3000,
                    purpose: '用餐',
                    evidence: '主角已经用现金支付30元吃饭。',
                  },
                ],
                rejectedSuggestions: [],
                unresolved: [],
              }
            : {
                worldCommands: [],
                taskCommands: [],
                eventCommands: [],
                visibleHooks: [{ text: '未发布的后台线索' }],
                unresolved: [],
              },
        );
  return stage === 'story'
    ? `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`
    : JSON.stringify({
        choices: [{ message: { content: text }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
      });
}
async function mock(
  page: Page,
  options: { bad?: Stage; slow?: Stage; serverOnce?: Stage; hold?: Promise<void> } = {},
) {
  const calls: Stage[] = [];
  await page.route('https://turn.mock.invalid/**', async (route) => {
    const stage: Stage = route.request().postDataJSON().model;
    calls.push(stage);
    if (stage === options.slow)
      await (options.hold ?? new Promise((resolve) => setTimeout(resolve, 800)));
    await route
      .fulfill({
        status:
          options.serverOnce === stage && calls.filter((s) => s === stage).length === 1 ? 503 : 200,
        contentType: stage === 'story' ? 'text/event-stream' : 'application/json',
        body: payload(stage, stage === options.bad),
      })
      .catch(() => undefined);
  });
  return { calls, options };
}
const workflow = (page: Page) => page.getByRole('region', { name: '四阶段工作流' });
async function complete(page: Page) {
  await expect(workflow(page)).toContainText('本回合已结算');
  await expect(page.getByRole('button', { name: '发送', exact: true })).toBeDisabled();
}
for (const mode of ['opening', 'regular'] as const) {
  test(`${mode} 一次点击依次完成三阶段；真实快照、候选与移动布局`, async ({ page }, info) => {
    const waiting = holdRequest();
    const before = await seed(page, mode),
      { calls } = await mock(page, { slow: 'variables', hold: waiting.hold });
    await workflow(page)
      .getByRole('button', {
        name: mode === 'opening' ? '自动生成开局' : '自动生成本回合',
        exact: true,
      })
      .click();
    await expect(workflow(page).getByRole('status')).toContainText('主角与现场生成中 · 3/4');
    await expect(page.getByTestId('story-reader')).toContainText(narrative);
    waiting.release();
    await complete(page);
    const after = await stored(page);
    expect(calls).toEqual(['story', 'variables', 'world']);
    expect(JSON.parse(after.formal).revision).toBe(JSON.parse(before).revision + 1);
    expect(JSON.parse(after.formal).journal.at(-1).story.narrative).toBe(narrative);
    expect(after.draft.userInput).toBe(''); expect(after.draft.stageStatus).toEqual({ story: 'pending', entities: 'skipped', variables: 'pending', world: 'pending' });
    await expect(page.locator('main')).not.toContainText('未发布的后台线索');
    const snapshot = await page.evaluate(async () => {
      const path = '/src/services/ai/inspection.ts',
        { requestInspections } = await import(path);
      return requestInspections.getSnapshot();
    });
    for (const stage of ['story', 'variables', 'world'])
      expect(
        snapshot
          .find((s: { stage: string }) => s.stage === stage)
          .scope.modules.some((m: { id: string }) => m.id === `stages.${mode}.${stage}`),
      ).toBe(true);
    expect(JSON.stringify(snapshot)).not.toContain('mock-auto-key');
    await expect(workflow(page).getByRole('button', { name: '继续未完成阶段', exact: true })).toHaveCount(0);
    await complete(page);
    expect(calls).toHaveLength(3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath(`auto-${mode}.png`), fullPage: true });
  });
}
for (const failed of ['variables', 'world'] as const) {
  test(`${failed} 失败保留上游；刷新后恢复只请求失败及后续阶段`, async ({ page }) => {
    const before = await seed(page),
      plan = await mock(page, { bad: failed });
    await workflow(page).getByRole('button', { name: '自动生成开局', exact: true }).click();
    await expect(workflow(page).getByRole('alert')).toContainText(
      failed === 'variables' ? '主角与现场' : '场外与网络',
    );
    expect(plan.calls).toEqual(
      failed === 'variables' ? ['story', 'variables'] : ['story', 'variables', 'world'],
    );
    const partial = await stored(page);
    expect(partial.draft.story.narrative).toBe(narrative);
    await page.reload(); await openGameTools(page);
    plan.options.bad = undefined;
    await workflow(page).getByRole('button', { name: '继续未完成阶段', exact: true }).click();
    await complete(page);
    expect(plan.calls).toEqual(
      failed === 'variables'
        ? ['story', 'variables', 'variables', 'world']
        : ['story', 'variables', 'world', 'world'],
    );
    expect(JSON.parse((await stored(page)).formal).revision).toBe(JSON.parse(before).revision + 1);
  });
}
test('瞬时服务失败重试一次后完成，费用与次数可见', async ({ page }) => {
  await seed(page);
  // Direct-only mode retains the existing transient 5xx recovery and cost contract.
  await page.evaluate(async () => {
    const modulePath = '/src/services/ai/corsRelay.ts';
    (await import(modulePath)).setRelayMode('off');
  });
  const plan = await mock(page, { serverOnce: 'variables' });
  await expect(workflow(page)).toContainText('生成可能产生费用');
  await workflow(page).getByRole('button', { name: '自动生成开局', exact: true }).click();
  await complete(page);
  expect(plan.calls).toEqual(['story', 'variables', 'variables', 'world']);
  const failure = await page.evaluate(async () => {
    const path = '/src/services/ai/stageResponses.ts', { stageResponses } = await import(path);
    return stageResponses.getSnapshot().find((item: StageResponse) => item.stage === 'variables' && item.status === 'failed')?.error;
  });
  expect(failure?.code).toBe('server');
  expect(JSON.parse((await stored(page)).formal).turnNumber).toBe(1);
});
test('取消世界后保留上游；快速双击不重复，旧回包不能推进新会话', async ({ page }) => {
  const waiting = holdRequest();
  const before = await seed(page),
    plan = await mock(page, { slow: 'world', hold: waiting.hold });
  await workflow(page)
    .getByRole('button', { name: '自动生成开局', exact: true })
    .evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
  await expect.poll(() => plan.calls.length).toBe(3);
  await workflow(page).getByRole('button', { name: '取消自动执行', exact: true }).click();
  await expect(workflow(page).getByRole('alert')).toContainText('取消');
  plan.options.slow = undefined;
  await workflow(page).getByRole('button', { name: '继续未完成阶段', exact: true }).click();
  await complete(page);
  waiting.release();
  expect(plan.calls).toEqual(['story', 'variables', 'world', 'world']);
  expect(JSON.parse((await stored(page)).formal).revision).toBe(JSON.parse(before).revision + 1);
});
test('关闭两个阶段只生成并结算正文，重新启用不会重算已结算回合', async ({ page }) => {
  const before = await seed(page),
    plan = await mock(page);
  await page.getByLabel('主角与现场', { exact: true }).uncheck();
  await page.getByLabel('场外与网络', { exact: true }).uncheck();
  await workflow(page).getByRole('button', { name: '自动生成开局', exact: true }).click();
  await complete(page);
  expect(plan.calls).toEqual(['story']);
  const settled = await stored(page);
  await page.getByLabel('主角与现场', { exact: true }).check();
  await page.getByLabel('场外与网络', { exact: true }).check();
  await expect(workflow(page).getByRole('button', { name: '继续未完成阶段', exact: true })).toHaveCount(0);
  await page.reload(); await openGameTools(page);
  await expect(page.getByLabel('主角与现场', { exact: true })).toBeChecked();
  await expect(page.getByLabel('场外与网络', { exact: true })).toBeChecked();
  await complete(page);
  expect((await stored(page)).formal).toBe(settled.formal);
  expect(JSON.parse(settled.formal).revision).toBe(JSON.parse(before).revision + 1);
  expect(plan.calls).toEqual(['story']);
});
test('运行中切换开关不会改变本次冻结配置', async ({ page }) => {
  await seed(page);
  const waiting = holdRequest();
  const plan = await mock(page, { slow: 'story', hold: waiting.hold });
  await workflow(page).getByRole('button', { name: '自动生成开局', exact: true }).click();
  await expect.poll(() => plan.calls.length).toBe(1);
  await page.getByLabel('主角与现场', { exact: true }).uncheck();
  await page.getByLabel('场外与网络', { exact: true }).uncheck();
  waiting.release();
  await complete(page);
  expect(plan.calls).toEqual(['story', 'variables', 'world']);
});
test('离开页面取消当前请求，不自动启动下游；再次打开可恢复', async ({ page }) => {
  const waiting = holdRequest();
  const before = await seed(page),
    plan = await mock(page, { slow: 'variables', hold: waiting.hold });
  await workflow(page).getByRole('button', { name: '自动生成开局', exact: true }).click();
  await expect.poll(() => plan.calls.length).toBe(2);
  await goHome(page);
  plan.options.slow = undefined;
  await page.goto('/#game/save-a'); await openGameTools(page);
  await workflow(page).getByRole('button', { name: '继续未完成阶段', exact: true }).click();
  await complete(page);
  waiting.release();
  expect(plan.calls).toEqual(['story', 'variables', 'variables', 'world']);
  expect(JSON.parse((await stored(page)).formal).revision).toBe(JSON.parse(before).revision + 1);
});
test('其他标签持有会话时拒绝第二个自动工作流', async ({ page, context }) => {
  await seed(page);
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = await mock(page, { slow: 'story', hold });
  await workflow(page).getByRole('button', { name: '自动生成开局', exact: true }).click();
  await expect.poll(() => first.calls.length).toBe(1);
  const other = await context.newPage();
  await other.goto('/#game/save-a'); await openGameTools(other);
  const second = await mock(other);
  await workflow(other).getByRole('button', { name: '自动生成开局', exact: true }).click();
  await expect(workflow(other).getByRole('alert')).toContainText('此存档已有阶段请求');
  expect(second.calls).toHaveLength(0);
  await workflow(page).getByRole('button', { name: '取消自动执行', exact: true }).click();
  release();
  await other.close();
});

test('正文失败不启动下游，安全失败状态刷新后仍保留并可恢复', async ({ page }) => {
  const before = await seed(page),
    plan = await mock(page, { bad: 'story' });
  await workflow(page).getByRole('button', { name: '自动生成开局', exact: true }).click();
  await expect(workflow(page).getByRole('alert')).toContainText('正文生成');
  const failed = await stored(page);
  expect(failed.draft.stageStatus.story).toBe('failed');
  expect(failed.draft.story).toBeUndefined();
  expect(plan.calls).toEqual(['story']);
  await page.reload(); await openGameTools(page);
  await expect(workflow(page).locator('.workflow-stages > li').nth(0)).toContainText('失败 · 可重试');
  plan.options.bad = undefined;
  await workflow(page).getByRole('button', { name: '继续未完成阶段', exact: true }).click();
  await complete(page);
  expect(plan.calls).toEqual(['story', 'story', 'variables', 'world']);
  expect(JSON.parse((await stored(page)).formal).revision).toBe(JSON.parse(before).revision + 1);
});

test('只开启场外时按已有合法时钟结算，现场不请求', async ({ page }) => {
  const before = await seed(page),
    plan = await mock(page);
  await page.getByLabel('主角与现场', { exact: true }).uncheck();
  await workflow(page).getByRole('button', { name: '自动生成开局', exact: true }).click();
  await complete(page);
  expect(plan.calls).toEqual(['story', 'world']);
  expect((await stored(page)).draft.world).toBeUndefined();
  expect(JSON.parse((await stored(page)).formal).revision).toBe(JSON.parse(before).revision + 1);
});

test('P6完善：生成附近逐请求显示完整输入估算、真实usage与输出设置，不汇总三阶段', async ({ page }) => {
  const before = await seed(page), gate = holdRequest();
  const posts: { stage: Stage; maxTokens?: number }[] = [];
  await page.route('https://turn.mock.invalid/**', async (route) => {
    const request = route.request();
    expect(request.method()).toBe('POST');
    const { model: stage, max_tokens: maxTokens } = request.postDataJSON() as { model: Stage; max_tokens?: number };
    posts.push({ stage, maxTokens });
    if (stage === 'world') await gate.hold;
    const index = { story: 1, variables: 2, world: 3 }[stage];
    const usage = { prompt_tokens: index * 101, completion_tokens: index * 10, total_tokens: index * 111,
      completion_tokens_details: { reasoning_tokens: index } };
    const body = stage === 'story' ? payload(stage).replace('data: [DONE]', `data: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]`)
      : JSON.stringify({ ...JSON.parse(payload(stage)), usage });
    await route.fulfill({ contentType: stage === 'story' ? 'text/event-stream' : 'application/json', body });
  });
  await workflow(page).getByRole('button', { name: '自动生成开局', exact: true }).click();
  await openWorkflowDiagnostics(page);
  const usage = page.getByRole('region', { name: '本次请求 Token 用量', exact: true });
  const outputLimit = '最大输出设置：32,768';
  await expect(usage).toContainText('场外与网络 · world · 请求中');
  await expect(usage).toContainText('估算输入 Token');
  const pendingWorld = usage.locator(':scope > div').first();
  await expect(pendingWorld).toContainText(outputLimit);
  await expect(pendingWorld).toContainText('实际输入：未提供');
  gate.release(); await complete(page); await expect(usage.locator(':scope > div')).toHaveCount(3);
  for (const [position, input, output, total] of [[0, 303, 30, 333], [1, 202, 20, 222], [2, 101, 10, 111]]) {
    const card = usage.locator(':scope > div').nth(position); await expect(card).toContainText(`实际输入：${input}`);
    await expect(card).toContainText(`实际输出：${output}`); await expect(card).toContainText(`实际总量：${total}`);
    await expect(card).toContainText(outputLimit);
  }
  expect(posts).toEqual([
    { stage: 'story', maxTokens: 32768 },
    { stage: 'variables', maxTokens: 32768 },
    { stage: 'world', maxTokens: 32768 },
  ]);
  expect(JSON.parse((await stored(page)).formal).revision).toBe(JSON.parse(before).revision + 1);
  await expect(page.locator('main')).not.toContainText('预计需要'); await expect(page.locator('main')).not.toContainText('输出上限可能不足');
  const records = await page.evaluate(async () => { const path = '/src/services/ai/inspection.ts', { requestInspections } = await import(path);
    return requestInspections.getSnapshot(); });
  expect(records.every((item: { statistics: { estimatedTokens: number } }) => item.statistics.estimatedTokens > 100)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
