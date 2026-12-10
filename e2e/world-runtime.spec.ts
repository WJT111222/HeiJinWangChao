import { openGameTools, openWorkflowStage, openStageTab, openCandidateRaw, openStageCandidates, closeStageCandidates } from './helpers/gameLayout';
import { expect, test } from './helpers/test';
import type { Page } from '@playwright/test';
import { schoolEvidence, schoolTask, syntheticSchoolBatch } from '../src/tests/fixtures/worldChineseFact';
// 电脑端流程测试：只在 desktop 项目运行。三阶段、存档、校验等逻辑两端共用，手机界面由 mobile-* 专项覆盖。
test.skip(({ isMobile }) => isMobile, '电脑端流程测试，手机界面由 mobile-* 专项覆盖');
const result = {
  worldCommands: [
    {
      type: 'UpdateNpc',
      commandId: 'world-action',
      npcId: 'npc-a',
      expectedRevision: 0,
      changes: { healthText: '稍感疲倦' },
      evidence: JSON.stringify({
        version: 1,
        kind: 'derived',
        at: '2026-10-18T08:05:00+08:00',
        sources: ['goal:npc-a:0'],
        fact: '同事整理了诊室。',
        rationale: '依据独立工作目标，在十分钟内整理器材。',
      }),
    },
  ],
  taskCommands: [],
  eventCommands: [],
  visibleHooks: [{ text: '尚未发布的诊室线索', revealAfter: '2026-10-18T08:00:00+08:00' }],
  unresolved: ['内部经营变化不结算'],
};
const response = (value: unknown = result) =>
  JSON.stringify({
    choices: [
      {
        message: { content: typeof value === 'string' ? value : JSON.stringify(value) },
        finish_reason: 'stop',
      },
    ],
    usage: { prompt_tokens: 80, completion_tokens: 30, total_tokens: 110 },
  });
async function seed(page: Page, variables = true, disabled = false, school = false) {
  await page.goto('/');
  const before = await page.evaluate(
    async ({ variables, disabled, school }) => {
      const repoPath = '/src/services/storage/saveRepository.ts',
        fixturePath = '/src/tests/fixtures/world.ts',
        draftPath = '/src/domain/drafts.ts',
        configPath = '/src/services/ai/configuration.ts',
        vaultPath = '/src/services/ai/credentials.ts',
        settingsPath = '/src/ui/settings/model.ts';
      const { SaveRepository } = await import(repoPath),
        { worldState, worldDraft } = await import(fixturePath),
        { createTurnDraft, rerollStory } = await import(draftPath),
        { defaultAiConfig, newChannel, saveAiConfig } = await import(configPath),
        { CredentialVault } = await import(vaultPath),
        { defaultSettings, settingsKey } = await import(settingsPath);
      const settings = defaultSettings(); settings.runtime.useEntityStage = false;
      settings.prompts.minNarrativeChars = 10;
      settings.runtime.useVariableStage = !disabled;
      settings.runtime.useWorldStage = !disabled;
      localStorage.setItem(settingsKey, JSON.stringify(settings));
      const config = defaultAiConfig(),
        channel = newChannel();
      channel.baseUrl = 'https://world.mock.invalid/v1';
      channel.defaultModel = 'world-browser-model';
      config.channels = [channel];
      config.routes.story = { channelId: channel.id, modelId: 'story-browser-model' };
      config.routes.world = { mode: 'independent', channelId: channel.id, modelId: '' };
      saveAiConfig(localStorage, config);
      new CredentialVault(sessionStorage, localStorage).set(
        channel.id,
        'mock-world-browser-secret',
      );
      const schoolFixturePath = '/src/tests/fixtures/worldChineseFact.ts';
      const context = school ? (await import(schoolFixturePath)).schoolContext() : undefined;
      const repo = await SaveRepository.open(),
        state = await repo.create({ ...(context?.state ?? worldState()), title: '世界阶段测试（隔离）' }),
        initial = createTurnDraft('save-a', 0, 'turn-a', 'regular', '', !disabled, !disabled, false);
      await repo.saveDraft(initial, null);
      const d = context?.draft ?? worldDraft(variables),
        ready = rerollStory(initial, d.story);
      await repo.saveDraft(ready, 0, undefined, initial, await repo.prepareWorldview(initial,false));
      if (variables) await repo.saveDraft({ ...d, draftRevision: 2 }, 1);
      repo.close();
      return JSON.stringify(state);
    },
    { variables, disabled, school },
  );
  await page.goto('/#game/save-a'); await openGameTools(page);
  await page.reload(); await openGameTools(page);
  await expect(page.getByRole('heading', { name: '林舟', exact: true })).toBeVisible();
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
async function ready(page: Page) {
  await expect(page.getByRole('region', { name: '四阶段工作流' }).locator('.workflow-stages > li[data-stage=world]')).toContainText('已完成');
}

test('真实迎检准备文本：隔离无效行动者，保留同批事件，明确重生成后可恢复任务', async ({ page }) => {
  const before = await seed(page, true, false, true), initial = await stored(page);
  let valid = false, calls = 0;
  await page.route('https://world.mock.invalid/**', async route => {
    calls++;
    const batch = syntheticSchoolBatch();
    if (!valid) batch.taskCommands = [{ ...schoolTask(), task: { ...schoolTask().task, actorRef: { kind: 'organization', id: 'missing-org' } } }];
    await route.fulfill({ contentType: 'application/json', body: response(batch) });
  });
  await openWorkflowStage(page, 'world'); await page.getByRole('button', { name: '生成世界候选', exact: true }).click();
  await ready(page);
  const failed = await stored(page);
  expect(failed.formal).toBe(before);
  expect(failed.draft.world.result.taskCommands).toEqual([]);
  expect(failed.draft.world.result.eventCommands).toHaveLength(2);
  expect(failed.draft.world.result.settlement).toEqual({ accepted: 2, skipped: [expect.objectContaining({
    group: 'taskCommands', commandIndex: 0, groupIndex: 0, category: 'task',
  })] });
  expect(failed.draft.story).toEqual(initial.draft.story);
  expect(failed.draft.variables).toEqual(initial.draft.variables);
  await openStageTab(page, 'world', '未通过');
  const rejected = page.getByRole('tabpanel', { name:/^未通过/u });
  await expect(rejected.locator('.wf-rejected-updates > li')).toHaveCount(1);
  await expect(rejected).toContainText(schoolTask().task.goal);
  await rejected.getByText('技术详情', { exact:true }).click();
  await expect(rejected).toContainText('actorRef');
  expect(calls).toBe(1);
  valid = true;
  await openWorkflowStage(page, 'world'); await page.getByRole('button', { name: '重新生成世界候选', exact: true }).click();
  await ready(page);
  const saved = await stored(page);
  expect(saved.formal).toBe(before);
  expect(saved.draft.world.validation).toBe('validated');
  expect(JSON.parse(saved.draft.world.result.taskCommands[0].evidence).fact).toBe(schoolEvidence.fact);
  expect(saved.draft.world.result.eventCommands).toHaveLength(2);
  expect(calls).toBe(2);
  await page.reload(); await openGameTools(page); await ready(page);
  await openStageTab(page, 'world', '未通过');
  await expect(rejected).toContainText('本阶段没有未通过的更新');
  await expect(rejected.locator('.wf-rejected-updates > li')).toHaveCount(0);
  expect((await stored(page)).formal).toBe(before);
  expect(calls).toBe(2);
});

test('世界生成、补算、只读查看与刷新恢复，真实路由和快照；正式世界不变', async ({ page }, info) => {
  const before = await seed(page),
    bodies: Record<string, unknown>[] = [];
  await page.route('https://world.mock.invalid/**', async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ contentType: 'application/json', body: response() });
  });
  await page.getByLabel('主角与现场', { exact: true }).uncheck();
  await openWorkflowStage(page, 'world'); await page.getByRole('button', { name: '生成世界候选', exact: true }).click();
  await ready(page);
  const first = await stored(page);
  expect(first.formal).toBe(before);
  expect(first.draft.world.validation).toBe('validated');
  expect(first.draft.world.basedOnVariableRevision).toBeUndefined();
  expect(first.draft.useVariableStage).toBe(false);
  expect(bodies[0].model).toBe('world-browser-model');
  expect(JSON.stringify(bodies[0])).toContain('NPC_CONTEXT');expect(JSON.stringify(bodies[0])).not.toContain('WORLD_SOURCES');
  await expect(page.locator('main')).not.toContainText('尚未发布的诊室线索');
  const raw = await openCandidateRaw(page, 'world');
  await expect(raw).toContainText('尚未发布的诊室线索'); await expect(raw).not.toContainText('mock-world-browser-secret');
  await expect(page.getByTestId('story-reader')).not.toContainText('尚未发布的诊室线索');
  expect((await stored(page)).formal).toBe(before);
  const dialog = await openStageCandidates(page, 'world');
  await dialog.getByRole('button', { name: '主动查看完整世界候选', exact: true }).click();
  await expect(dialog.getByLabel('完整世界候选')).toContainText('尚未发布的诊室线索');
  await expect(dialog).not.toContainText('mock-world-browser-secret');
  await page.screenshot({ path: info.outputPath('world-candidates.png'), fullPage: true });
  await closeStageCandidates(page);
  await openWorkflowStage(page, 'world'); await page.getByRole('button', { name: '重新生成世界候选', exact: true }).click();
  await ready(page);
  const second = await stored(page);
  expect(second.draft.world.candidateRevision).toBeGreaterThan(first.draft.world.candidateRevision);
  expect(second.draft.story).toEqual(first.draft.story);
  expect(second.draft.variables).toEqual(first.draft.variables);
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '提示词管理', exact: true }).click();
  await page.getByRole('button', { name: '高级', exact: true }).click();
  await page.getByRole('combobox', { name: '检查阶段', exact: true }).selectOption('world');
  await page.getByRole('combobox', { name: '回合模式', exact: true }).selectOption('regular');
  await page.getByRole('combobox', { name: '数据来源', exact: true }).selectOption('actual');
  const inspection = page.getByRole('region', { name: '上下文与统计' });
  await expect(inspection).toContainText('world-browser-model');
  await expect(inspection).toContainText('stages.regular.world');
  await expect(inspection).toContainText('110');
  await expect(inspection).not.toContainText('mock-world-browser-secret');
  await page.keyboard.press('Escape');
  await page.reload(); await openGameTools(page);
  await ready(page);
  expect((await stored(page)).formal).toBe(before);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('双开关关闭后只补算世界，无变量时明确预览；不 Roll 正文', async ({ page }) => {
  const before = await seed(page, false, true),
    initial = await stored(page);
  await openWorkflowStage(page, 'world'); await expect(page.getByRole('button', { name: '启用并补算世界', exact: true })).toBeDisabled();
  await page.getByLabel('场外与网络', { exact: true }).check();
  const planned = {
    ...result,
    worldCommands: [
      {
        ...result.worldCommands[0],
        changes: {},
        activeGoals: ['整理明日排班'],
        evidence: JSON.stringify({
          version: 1,
          kind: 'planned',
          at: '2026-10-18T08:00:00+08:00',
          sources: ['goal:npc-a:0'],
          fact: '同事计划整理明日排班。',
          rationale: '既有工作目标的后续计划，不表示已执行。',
        }),
      },
    ],
  };
  await page.route('https://world.mock.invalid/**', (route) =>
    route.fulfill({ contentType: 'application/json', body: response(planned) }),
  );
  await openWorkflowStage(page, 'world'); await page.getByRole('button', { name: '启用并补算世界', exact: true }).click();
  await expect(page.getByRole('region', { name: '四阶段工作流' }).locator('.workflow-stages > li[data-stage=world]')).toContainText('已完成');
  const saved = await stored(page);
  expect(saved.formal).toBe(before);
  expect(saved.draft.world.validation).toBe('validated');
  expect(saved.draft.story).toEqual(initial.draft.story);
  expect(saved.draft.variables).toBeUndefined();
});

test('错误输出可重试；取消后新请求不受旧回包影响；世界生成中其他阶段禁止执行', async ({ page }) => {
  const before = await seed(page);
  let mode: 'bad' | 'slow' | 'good' = 'bad',
    count = 0;
  let releaseSlow!: () => void;
  const slowResponse = new Promise<void>(resolve => { releaseSlow = resolve; });
  let slowFinished!: () => void;
  const slowResponseFinished = new Promise<void>(resolve => { slowFinished = resolve; });
  await page.route('https://world.mock.invalid/**', async (route) => {
    count++;
    const current = mode;
    if (current === 'slow') await slowResponse;
    await route
      .fulfill({
        contentType: 'application/json',
        body: response(current === 'bad' ? '{bad-json' : result),
      })
      .catch(() => undefined);
    if (current === 'slow') slowFinished();
  });
  await openWorkflowStage(page, 'world'); await page.getByRole('button', { name: '生成世界候选', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  expect((await stored(page)).draft.world).toBeUndefined();
  mode = 'slow';
  await openWorkflowStage(page, 'world'); await page
    .getByRole('button', { name: '生成世界候选', exact: true })
    .evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
  await expect.poll(() => count).toBe(2);
  await expect(page.getByRole('button', { name: '重新 Roll', exact: true })).toHaveCount(0);
  await openWorkflowStage(page, 'variables'); await expect(page.getByRole('button', { name: '重新生成变量候选', exact: true })).toBeDisabled();
  await openWorkflowStage(page, 'world'); await page.getByRole('button', { name: '取消世界生成', exact: true }).click();
  mode = 'good';
  await openWorkflowStage(page, 'world'); await page.getByRole('button', { name: '生成世界候选', exact: true }).click();
  await ready(page);
  releaseSlow();
  await slowResponseFinished;
  expect((await stored(page)).formal).toBe(before);
  expect(count).toBe(3);
});

test('隔离非法地点与事件预结案；保留独立更新，可重生成双任务和预计时间', async ({
  page,
}) => {
  const before = await seed(page);
  let calls = 0;
  let mode: 'invalid-location' | 'premature-event' | 'parallel-tasks' | 'valid-event' =
    'invalid-location';
  await page.route('https://world.mock.invalid/**', async (route) => {
    calls++;
    const e = {
      id: 'event-a',
      title: '诊室器材清点',
      backgroundText: '值班后核对现有器材',
      goalText: '完成器材清点',
      status: 'scheduled',
      startAt: '2026-10-18T09:00:00+08:00',
      estimatedEndAt: '2026-10-18T10:30:00+08:00',
      actorRefs: [{ kind: 'npc', id: 'npc-a' }],
      linkedTaskIds: [],
      prerequisites: [],
      blockers: [],
      visibility: 'hidden',
      impact: 'minor',
      sourceTurnIds: ['turn-a'],
    };
    const evidence = JSON.stringify({
      version: 1,
      kind: 'planned',
      at: '2026-10-18T08:05:00+08:00',
      sources: ['goal:npc-a:0'],
      fact: '同事计划整理诊室。',
      rationale: '安排后续工作并估算时间，不表示已经结束。',
    });
    const value = {
      ...result,
      worldCommands: [] as unknown[],
      taskCommands: [] as unknown[],
      eventCommands: [] as unknown[],
    };
    if (mode === 'invalid-location')
      value.worldCommands = [...result.worldCommands,
        {
          type: 'CreateLocation',
          commandId: 'loc',
          evidence,
          location: { id: 'warehouse', name: '计划中的仓库', parentId: 'missing-parent' },
        },
      ];
    else if (mode === 'parallel-tasks')
      value.taskCommands = ['a', 'b'].map((id) => ({
        type: 'SaveTask',
        commandId: `job-${id}`,
        evidence,
        task: {
          id,
          goal: `清点工作 ${id}`,
          actorRef: { kind: 'npc', id: 'npc-a' },
          status: 'planned',
          startAt: '2026-10-18T08:05:00+08:00',
          dueAt: '2026-10-18T09:00:00+08:00',
          prerequisites: [],
          blockers: [],
        },
      }));
    else {
      if (mode === 'premature-event') value.worldCommands = result.worldCommands;
      const event = mode === 'premature-event' ? { ...e, resolutionText: '已取得成功' } : e;
      value.eventCommands = [{ type: 'SaveEvent', commandId: 'event', evidence, event }];
    }
    await route.fulfill({ contentType: 'application/json', body: response(value) });
  });
  for (const attempt of ['invalid-location', 'premature-event'] as const) {
    mode = attempt;
    await openWorkflowStage(page, 'world'); await page.getByRole('button', { name: /^(?:重新)?生成世界候选$/ }).click();
    await ready(page);
    const isolated = await stored(page);
    expect(isolated.draft.world.result.worldCommands).toEqual([expect.objectContaining({ commandId: 'world-action' })]);
    expect(isolated.draft.world.result.eventCommands).toEqual([]);
    expect(isolated.draft.world.result.settlement).toMatchObject({ accepted: 1, skipped: [{
      group: attempt === 'invalid-location' ? 'worldCommands' : 'eventCommands', commandIndex: 1,
    }] });
    expect(isolated.formal).toBe(before);
  }
  mode = 'parallel-tasks';
  await openWorkflowStage(page, 'world'); await page.getByRole('button', { name: '重新生成世界候选', exact: true }).click();
  await ready(page);
  const parallel = await stored(page);
  expect(parallel.formal).toBe(before);
  expect(parallel.draft.world.result.taskCommands.map((command: {task: {id: string}}) => command.task.id)).toEqual(['a', 'b']);
  mode = 'valid-event';
  await openWorkflowStage(page, 'world'); await page.getByRole('button', { name: '重新生成世界候选', exact: true }).click();
  await ready(page);
  const saved = await stored(page);
  expect(saved.formal).toBe(before);
  expect(saved.draft.world.result.eventCommands[0].event).toMatchObject({
    status: 'scheduled',
    estimatedEndAt: '2026-10-18T10:30:00+08:00',
  });
  expect(saved.draft.world.result.eventCommands[0].event.resolvedAt).toBeUndefined();
  expect(saved.draft.world.result.eventCommands[0].event.resolutionText).toBeUndefined();
  expect(calls).toBe(4);
});
