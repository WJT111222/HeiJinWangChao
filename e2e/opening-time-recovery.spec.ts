import type { Page } from '@playwright/test';
import { sfOpening as sf } from '../src/tests/fixtures/openingSanFrancisco';
import { shot } from './helpers/systemFlow';
import { expect, test } from './helpers/test';
import { closeWorkflowSheet, openWorkflowDiagnostics, openStageSwitches } from './helpers/gameLayout';

const saveId = 'synthetic-opening-recovery';
const opening = '2015-07-08T14:00:00+08:00', ending = '2015-07-08T14:02:00+08:00';
const text = '<正文>林舟走到站台，在雨棚下停住。</正文><短期记忆>林舟来到站台。</短期记忆>';
function timedStory(startAt: string, endAt: string) {
  return `${text}<变量规划>${JSON.stringify([{ group: 'time', subjectHint: 'time:opening', observedFact: { startAt, endAt } }])}</变量规划>`;
}
const validStory = timedStory(opening, ending);

async function prepare(page: Page, mode?: 'retained' | 'failed' | 'missingBoth', invalidStory = text, snapshotOnly = false) {
  const calls: string[] = [];
  let missing = mode === undefined || mode === 'missingBoth';
  let missingVariable = mode === 'missingBoth';
  await page.route('https://**', route => route.abort());
  await page.route('https://opening-recovery.mock.invalid/v1/chat/completions', async route => {
    const { model, messages } = route.request().postDataJSON();
    calls.push(model);
    const content = model === 'story' ? (missing ? invalidStory : snapshotOnly ? timedStory(sf.startAt, sf.endAt) : validStory)
      : missingVariable ? '<thinking>本幕暂未定钟。</thinking><说明></说明><命令></命令>'
      : `<thinking>选定开局时钟。</thinking><说明></说明><命令>\nset worldClock = "${opening}"\nset worldClock = "${ending}"\n</命令>`;
    if (model === 'story') expect(messages.at(-1).content).toContain(mode ? '开局时间只作参考' : '<变量规划>必填');
    await route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
  });
  await page.goto('/');
  await page.evaluate(async ({ saveId, mode, city }) => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/ui/settings/model.ts', '/src/ui/creation/model.ts',
      '/src/domain/drafts.ts', '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts', '/src/workflows/turnCoordinator.ts'];
    const [{ SaveRepository }, { defaultSettings, settingsKey }, { newCreation, buildCreationState }, { createTurnDraft, rerollStory, startStageAttempt },
      { defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }, { TurnCoordinator }] = await Promise.all(paths.map(path => import(path)));
    const settings = defaultSettings(); settings.runtime.useEntityStage = false;
    settings.prompts.minNarrativeChars = 1;
    settings.prompts.actionOptions = false;
    settings.runtime.streamStory = false;
    settings.runtime.useVariableStage = Boolean(mode);
    settings.runtime.useWorldStage = false;
    settings.runtime.failureAutoRetry = mode === undefined || mode === 'missingBoth';
    settings.runtime.maxAutoRetries = 3;
    const channel = newChannel();
    channel.baseUrl = 'https://opening-recovery.mock.invalid/v1';
    const config = defaultAiConfig();
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'story' };
    config.routes.variables = { mode: 'independent', channelId: channel.id, modelId: 'variables' };
    const vault = new CredentialVault(sessionStorage, localStorage);
    vault.set(channel.id, 'synthetic-mock-only');
    saveAiConfig(localStorage, config);
    const repo = await SaveRepository.open();
    const fields = city ?? { person: { name: '林舟', age: '30', gender: '女性', appearance: '', personality: '' }, profession: '教师' };
    const state = buildCreationState({ ...newCreation(), saveId, ...fields }, settings);
    if (city) {
      settings.display.appearance = 'day';
      delete state.timeZone;
    }
    try {
      await repo.create(state);
      const draft = createTurnDraft(saveId, 0, 'synthetic-opening', 'opening', '', Boolean(mode), false, false);
      await repo.saveDraft(draft, null);
      if (mode === 'retained' || mode === 'failed') {
        // A pre-fix opening could persist this Story without a clock.
        const selected = rerollStory(draft, { turnKind: 'opening', narrative: '林舟走到站台，在雨棚下停住。', summary: '林舟来到站台。', variableGuide: [], variableGuideRaw: '' });
        const lease = await repo.prepareWorldview(draft, false);
        const saved = await repo.saveDraft(selected, draft.draftRevision, undefined, draft, lease);
        if (mode === 'failed') {
          const started = await repo.saveDraft(startStageAttempt(saved, ['variables']), saved.draftRevision);
          await repo.saveDraft({
            ...started, draftRevision: started.draftRevision + 1,
            stageStatus: { ...started.stageStatus, variables: 'failed' },
            failures: [{ stage: 'variables', storyRevision: started.storyRevision, attempt: started.executionRevision, errorCode: 'time_data', retryable: false }],
          }, started.draftRevision);
        } else {
          const runner = new TurnCoordinator(repo);
          try {
            const outcome = await runner.generate({ draft: saved, settings, config, vault });
            if (outcome.status !== 'complete') throw Error('Invalid retained candidate fixture');
          } finally { runner.dispose(); }
        }
      }
    } finally { repo.close(); }
    localStorage.setItem(settingsKey, JSON.stringify(settings));
  }, { saveId, mode, city: snapshotOnly ? sf.form : undefined });
  // Load the seeded settings and game together on a fresh document.
  await page.goto(`/?opening-fixture=ready#game/${saveId}`);
  await expect(page.getByTestId('story-reader')).toBeVisible();
  return { calls, supplyValidStory: () => { missing = false; }, supplyClock: () => { missingVariable = false; } };
}

async function stored(page: Page) {
  return page.evaluate(async (id) => {
    const path = '/src/services/storage/saveRepository.ts';
    const { SaveRepository } = await import(path);
    const repo = await SaveRepository.open();
    try { return await repo.loadGame(id); } finally { repo.close(); }
  }, saveId);
}

const recovery = (page: Page) => page.getByRole('note', { name: '开局时间恢复' });
const action = (page: Page) => page.locator('.composer-workflow-action');

async function openReport(page: Page, mobile: boolean) {
  await openWorkflowDiagnostics(page);
  if (mobile) {
    await page.getByRole('button', { name: '重试与变更详情', exact: true }).click();
    await page.getByRole('dialog', { name: '重试与变更详情', exact: true }).getByRole('tab', { name: /^运行日志/ }).click();
  }
  const log = (mobile ? page.getByRole('tabpanel', { name: '运行日志' })
    : page.getByRole('region', { name: '运行诊断' })).getByTestId('runtime-log');
  const summary = log.locator(':scope > summary');
  await expect(summary).toContainText('错误 1 条');
  if (!(await log.evaluate(details => details.hasAttribute('open')))) await summary.click();
  await log.getByRole('button', { name: '上报错误', exact: true }).click();
  return page.getByRole('dialog', { name: '上报错误', exact: true });
}

for (const [reason, message, reply] of [
  ['opening_missing', '开局时间未填写', text],
  ['opening_calendar', '不是有效的公历日期', timedStory('2015-02-30T14:00:00+08:00', ending)],
  ['opening_offset', 'UTC+08:00', timedStory('2015-07-08T06:00:00Z', ending)],
  ['opening_reversed', '结束时间早于开始时间', timedStory(ending, opening)],
] as const) {
  test(`关闭变量且开启自动重试：${reason} 保留完整正文并只请求一次`, async ({ page, isMobile }) => {
    const mock = await prepare(page, undefined, reply), before = await stored(page);
    await action(page).click();
    await expect(recovery(page)).toContainText(message);
    await expect(page.getByTestId('story-reader')).toContainText('林舟走到站台，在雨棚下停住。');
    const blocked = await stored(page);
    expect(blocked.state).toEqual(before.state);
    expect(blocked.draft.stageStatus.story).toBe('ready');
    expect(blocked.draft.story).toMatchObject({ narrative: '林舟走到站台，在雨棚下停住。', summary: '林舟来到站台。' });
    expect(mock.calls).toEqual(['story']);
    const report = await openReport(page, isMobile);
    await report.getByText('预览上传内容', { exact: true }).click();
    const preview = JSON.parse(await report.getByRole('textbox', { name: '上传内容预览' }).inputValue());
    expect(preview.errors).toEqual([expect.objectContaining({ stage: 'commit', code: 'time_data', domainRule: 'opening_time_unavailable',
      diagnostic: expect.objectContaining({ phase: 'commit_validation', openingTime: {
        pending: true, useVariableStage: false, useWorldStage: false, clockSource: reason === 'opening_missing' ? 'none' : 'story', reason,
        clockCount: 0, storyTimeAvailable: false, savedTimeZone: 'Asia/Shanghai',
        ...(reason === 'opening_offset' && { expectedOffset: '+08:00', receivedOffset: '+00:00' }),
      } }),
    })]);
    expect(preview).not.toHaveProperty('attachments');
    expect(JSON.stringify(preview)).not.toContain(saveId);
    expect(JSON.stringify(preview)).not.toContain('走到站台');
    await page.reload();
    await expect(recovery(page)).toContainText(message);
    expect(await stored(page)).toEqual(blocked);
    expect(mock.calls).toEqual(['story']);
    if (reason === 'opening_missing') {
      await recovery(page).getByRole('button', { name: '前往变量开关' }).click();
      await page.locator('#workflow-runtime-switches input[data-stage="variables"]').check();
      await closeWorkflowSheet(page);
      await expect(action(page)).toHaveAccessibleName('继续生成主角与现场');
      expect(mock.calls).toEqual(['story']);
      await action(page).click();
      await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(1);
      const settled = await stored(page);
      expect(settled.state.worldClock).toBe(ending);
      expect(settled.state.journal[0].story).toEqual(blocked.draft.story);
      expect(mock.calls).toEqual(['story', 'variables']);
    }
  });
}

test('关闭 Variables 排除其时钟，重新启用并主动继续时零请求复用', async ({ page }, info) => {
  const mock = await prepare(page, 'retained');
  const before = await stored(page);
  await expect(action(page)).toHaveAccessibleName('完成本回合结算');
  await openStageSwitches(page);
  await page.locator('#workflow-runtime-switches input[data-stage="variables"]').uncheck();
  await closeWorkflowSheet(page);
  await expect(recovery(page)).toContainText('重新启用主角与现场，继续时重新校验并尝试复用已有候选');
  expect(mock.calls).toEqual(['variables']);
  await recovery(page).getByRole('button', { name: '前往变量开关' }).click();
  await page.locator('#workflow-runtime-switches input[data-stage="variables"]').check();
  await closeWorkflowSheet(page);
  await expect(recovery(page)).toHaveCount(0);
  await expect(action(page)).toHaveAccessibleName('完成本回合结算');
  await expect(page.locator('#action-recovery-guidance')).toContainText('继续时会重新校验已有变量候选');
  expect(await stored(page)).toEqual(before);
  expect(mock.calls).toEqual(['variables']);
  await page.screenshot({ path: info.outputPath(`opening-reuse-${info.project.name}.png`) });
  await action(page).click();
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(1);
  const committed = (await stored(page)).state;
  expect(committed.worldClock).toBe(ending);
  expect(committed.journal[0].scene.worldClock).toBe(opening);
  expect(mock.calls).toEqual(['variables']);
});

test('旧草稿只有 time_data 时按原入口重试变量，无需重写正文', async ({ page }) => {
  const mock = await prepare(page, 'failed');
  const before = await stored(page);
  await expect(action(page)).toHaveAccessibleName('继续生成主角与现场');
  await expect(recovery(page)).toHaveCount(0);
  expect(mock.calls).toEqual([]);
  await action(page).click();
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(1);
  const after = await stored(page);
  expect(after.state.journal[0].story).toEqual(before.draft.story);
  expect(after.state.worldClock).toBe(ending);
  expect(mock.calls).toEqual(['variables']);
});

for (const choice of ['重试变量', '重新生成正文'] as const) {
  test(`双方都缺开局时间时保留正文，刷新后可主动${choice}`, async ({ page }) => {
    const mock = await prepare(page, 'missingBoth');
    await action(page).click();
    await expect.poll(async () => (await stored(page)).draft.stageStatus.variables).toBe('failed');
    const before = await stored(page);
    expect(before.state).toMatchObject({ turnNumber: 0, revision: 0 });
    expect(before.draft.story.narrative).toContain('林舟走到站台');
    await expect(recovery(page)).toBeVisible();
    await page.reload();
    await expect(recovery(page)).toContainText('建议重新生成开局正文，也可单独重试主角与现场');
    await expect(action(page)).toHaveAccessibleName('继续生成主角与现场');
    const reroll = recovery(page).getByRole('button', { name: '重新生成开局正文' });
    await expect(reroll).toBeVisible();
    expect(await stored(page)).toEqual(before);
    expect(mock.calls).toEqual(['story', 'variables']);
    if (choice === '重新生成正文') {
      mock.supplyValidStory();
      await reroll.click();
      await expect.poll(async () => (await stored(page)).draft.storyRevision).toBe(before.draft.storyRevision + 1);
    } else mock.supplyClock();
    await action(page).click();
    await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(1);
    const after = await stored(page);
    expect(after.state.worldClock).toBe(ending);
    expect(after.state.journal).toHaveLength(1);
    if (choice === '重试变量') expect(after.state.journal[0].story).toEqual(before.draft.story);
    expect(mock.calls).toEqual(choice === '重试变量' ? ['story', 'variables', 'variables'] : ['story', 'variables', 'story', 'variables']);
  });
}

test('旧金山旧档仅城市快照有时区，正文偏移错误后重 Roll 并结算', { tag: '@core' }, async ({ page, isMobile }, info) => {
  const story = timedStory(sf.startAt, sf.endAt).replaceAll('-07:00', '-08:00');
  const mock = await prepare(page, undefined, story, true);
  const before = await stored(page);
  expect(before.state.timeZone).toBeUndefined();
  expect(before.state.openingCityProfile.geography.timeZone).toBe(sf.timeZone);
  await action(page).click();
  await expect(recovery(page)).toContainText('该日期当地应使用 UTC-07:00，收到的是 UTC-08:00');
  const blocked = await stored(page);
  expect(blocked.state).toEqual(before.state);
  expect(blocked.draft.stageStatus.story).toBe('ready');
  await shot(page, info, 'day', 'snapshot-offset');
  const report = await openReport(page, isMobile);
  await report.getByText('预览上传内容', { exact: true }).click();
  const preview = JSON.parse(await report.getByRole('textbox', { name: '上传内容预览' }).inputValue());
  expect(preview.errors).toMatchObject([{ stage: 'commit', code: 'time_data', domainRule: 'opening_time_unavailable',
    diagnostic: { phase: 'commit_validation', openingTime: {
      reason: 'opening_offset', clockSource: 'story', useVariableStage: false, savedTimeZone: sf.timeZone,
      expectedOffset: '-07:00', receivedOffset: '-08:00', clockCount: 0, storyTimeAvailable: false,
    } },
  }]);
  expect(preview).not.toHaveProperty('attachments');
  await page.reload();
  await expect(recovery(page)).toContainText('该日期当地应使用 UTC-07:00，收到的是 UTC-08:00');
  expect(await stored(page)).toEqual(blocked);
  expect(mock.calls).toEqual(['story']);
  mock.supplyValidStory();
  await expect(action(page)).toHaveAccessibleName('重新 Roll 开局正文');
  await action(page).click();
  await expect(action(page)).toHaveAccessibleName('完成本回合结算');
  await action(page).click();
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(1);
  expect((await stored(page)).state).toMatchObject({
    worldClock: sf.endAt, timeZone: sf.timeZone, journal: [{ scene: { worldClock: sf.startAt } }],
  });
  expect(mock.calls).toEqual(['story', 'story']);
  await shot(page, info, 'day', 'snapshot-settled');
});
