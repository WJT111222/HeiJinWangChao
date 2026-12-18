import { goToCreationStep } from './helpers/creation';
import { openWorkflow } from './helpers/gameLayout';
import { expect, test } from './helpers/test';
import type { Page } from '@playwright/test';
import { openingLives, openingValues, openingStart, openingEnd } from '../src/tests/fixtures/openingLives';
import { variableTextEnvelope } from '../src/tests/fixtures/variableReply';
import { worldResult } from '../src/tests/fixtures/world';

async function prepare(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    const sp = '/src/ui/settings/model.ts', cp = '/src/services/ai/configuration.ts', vp = '/src/services/ai/credentials.ts';
    const { defaultSettings, settingsKey } = await import(sp), { defaultAiConfig, newChannel, saveAiConfig } = await import(cp), { CredentialVault } = await import(vp);
    const settings = defaultSettings(); settings.prompts.minNarrativeChars = 1; settings.prompts.actionOptions = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const channel = newChannel(), config = defaultAiConfig(); channel.baseUrl = 'https://opening-life.mock.invalid/v1'; config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'story' };
    config.routes.entities = { mode: 'independent', channelId: channel.id, modelId: 'entities' };
    config.routes.variables = { mode: 'independent', channelId: channel.id, modelId: 'variables' };
    config.routes.world = { mode: 'independent', channelId: channel.id, modelId: 'world' };
    saveAiConfig(localStorage, config); new CredentialVault(sessionStorage, localStorage).set(channel.id, 'opening-life-mock-only');
  });
  await page.reload();
}
async function create(page: Page) {
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await goToCreationStep(page, 3);
  await page.getByLabel('姓名', { exact: true }).fill('林舟'); await page.getByLabel('年龄', { exact: true }).fill('30');
  await page.getByLabel('人物背景（可选）').fill(openingLives[0].background);
  await page.getByRole('radio', { name: '男性', exact: true }).check(); await page.getByRole('button', { name: /下一步/ }).click();
  await page.getByRole('button', { name: '专业与公共服务', exact: true }).click();
  await page.getByRole('radio', { name: /^教师/ }).check(); await page.getByRole('button', { name: /下一步/ }).click();
  await page.getByRole('button', { name: '跳过同伴，继续' }).click();
  await page.getByRole('button', { name: '确认并创建存档', exact: true }).click();
}
async function stored(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(path), repo = await SaveRepository.open();
    try { return await repo.loadGame(location.hash.slice(6)); } finally { repo.close(); }
  });
}
const settled = (page: Page) => expect(page.getByRole('region', { name: '四阶段工作流' }).getByRole('status')).toContainText('本回合已结算');
const worldReply = (page: Page) => page.waitForResponse(response => response.url().startsWith('https://opening-life.mock.invalid/')
  && response.request().method() === 'POST' && response.request().postDataJSON().model === 'world');
async function mock(page: Page) {
  const calls: string[] = [], control = { badWorld: false };
  const storyContexts: { CREATION_PROFILE?: { companions?: unknown[] }; SAVE_STATE: unknown }[] = [];
  await page.route('https://opening-life.mock.invalid/**', async route => {
    const body = route.request().postDataJSON(), stage = String(body.model); calls.push(stage);
    const messages = body.messages.map((m: { content: string }) => m.content).join('\n');
    const context = JSON.parse(messages.match(/<GAME_CONTEXT>\n([\s\S]*?)\n<\/GAME_CONTEXT>/)![1]), opening = Boolean(context.OPENING_TIME);
    if (stage === 'story') storyContexts.push(context);
    const guide = opening ? [{ group: 'time', subjectHint: 'time:opening', observedFact: JSON.stringify({ startAt: openingStart, endAt: openingEnd }) }] : [];
    const commands = opening
      ? [`set worldClock = "${openingStart}"`, `set worldClock = "${openingEnd}"`, `set opening.initialState = ${JSON.stringify(openingValues(openingLives[0]))}`]
      : ['set worldClock = "2015-07-08T08:15:00+08:00"', 'add economy.balances[CNY].cash = -1200'];
    const text = stage === 'story' ? `<thinking>保留背景，用日常细节展开。</thinking><正文>${opening ? openingLives[0].narrative : '【旁白】林舟走进早餐店，买了一份早餐。'}</正文><短期记忆>建立日常生活，了解新的机会。</短期记忆><变量规划>${JSON.stringify(guide)}</变量规划>`
      : stage === 'entities' ? '<接触者>[]</接触者><thinking>本幕没有新增实体。</thinking><说明>沿用现有场景。</说明><命令></命令>'
      : stage === 'variables' ? variableTextEnvelope(`<命令>\n${commands.join('\n')}\n</命令>`)
      : control.badWorld ? '{"worldCommands":"bad"}' : JSON.stringify(worldResult());
    await route.fulfill({ contentType: stage === 'story' ? 'text/event-stream' : 'application/json', body: stage === 'story'
      ? `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`
      : JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] }) });
  });
  return { calls, control, storyContexts };
}

test('创角自动四阶段初始化生活基础，刷新不重复，下一回合正常消费', async ({ page }) => {
  await prepare(page); const server = await mock(page);
  await Promise.all([worldReply(page), create(page)]); await settled(page);
  const first = await stored(page);
  expect(first.state).toMatchObject({ turnNumber: 1, revision: 1, worldClock: openingEnd, economy: { balances: { CNY: { cash: 30000, onlineBalance: 3200000 } }, debts: {} } });
  expect(first.state.economy.incomes['income-teacher']).toMatchObject({ status: 'expected', amount: 580000, scheduleText: '每月15日发薪' });
  expect(first.state.economy.incomes['income-teacher'].receivedAt).toBeUndefined(); expect(first.state.openingInitializationPending).toBeUndefined();
  expect(first.state.weatherText).toBe(openingValues(openingLives[0]).weatherText);
  expect(first.state.journal[0].story.narrative).toBe(openingLives[0].narrative); expect(server.calls).toEqual(['story', 'entities', 'variables', 'world']);
  await page.reload(); await settled(page); expect(await stored(page)).toEqual(first); expect(server.calls).toHaveLength(4);
  await page.getByLabel('你的行动', { exact: true }).fill('去买早餐');
  await Promise.all([worldReply(page), page.getByRole('button', { name: '发送', exact: true }).click()]);
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(2); await settled(page);
  const second = await stored(page); expect(second.state.economy.balances.CNY.cash).toBe(28800); expect(second.state.worldClock).toBe('2015-07-08T08:15:00+08:00');
  expect(second.state.economy.incomes).toEqual(first.state.economy.incomes);
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world', 'story', 'entities', 'variables', 'world']);
});

test('三名初始同伴走完正式开局与下一回合，保持各自身份与四阶段请求数', async ({ page }) => {
  await prepare(page);
  const server = await mock(page);
  const expected = await page.evaluate(async () => {
    const { initialCompanionCreation } = await import('/src/tests/fixtures/initialCompanions.ts' as string);
    const { creationKey, creationStep } = await import('/src/ui/creation/model.ts' as string);
    const { pendingOpeningClock } = await import('/src/domain/openingTime.ts' as string);
    const form = { ...initialCompanionCreation(3), step: creationStep.confirm, cityConfirmed: true,
      customProfession: '教师', worldClock: pendingOpeningClock, openingTimePending: true };
    localStorage.setItem(creationKey, JSON.stringify(form));
    return form.companions.map(({ fields }: { fields: { name: string; relationship: string } }) => [fields.name, fields.relationship, false]);
  });
  await page.reload();
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await Promise.all([worldReply(page), page.getByRole('button', { name: '确认并创建存档', exact: true }).click()]);
  await settled(page);
  const first = (await stored(page)).state;
  const ids = Object.keys(first.initialCompanionProfiles);
  expect(ids).toHaveLength(expected.length);
  expect(first.turnNumber).toBe(1);
  expect(first.contactNpcIds).toEqual(ids);
  expect(first.harem).toBeUndefined();
  expect(ids.map(id => [first.npc[id].name, first.npc[id].relationshipText, first.npc[id].onScene]))
    .toEqual(expected);
  expect(server.storyContexts[0].CREATION_PROFILE?.companions).toEqual(Object.values(first.initialCompanionProfiles));
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world']);
  await page.getByLabel('你的行动', { exact: true }).fill('去买早餐');
  await Promise.all([worldReply(page), page.getByRole('button', { name: '发送', exact: true }).click()]);
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(2);
  await settled(page);
  const second = (await stored(page)).state;
  expect(second.turnNumber).toBe(2);
  expect(second.initialCompanionProfiles).toEqual(first.initialCompanionProfiles);
  expect(server.storyContexts[1].CREATION_PROFILE).toBeUndefined();
  expect(server.storyContexts[1].SAVE_STATE).toMatchObject({ initialCompanionIds: ids });
  expect(server.calls).toEqual(['story', 'entities', 'variables', 'world', 'story', 'entities', 'variables', 'world']);
});

test('World失败不提前初始化，刷新后明确恢复只请求World', async ({ page }) => {
  await prepare(page); const server = await mock(page); server.control.badWorld = true;
  await Promise.all([worldReply(page), create(page)]);
  const workflow = page.getByRole('region', { name: '四阶段工作流' });
  await expect(workflow.getByRole('status')).toHaveText('四阶段 · 场外与网络生成失败 · 查看详情');
  const before = await stored(page); expect(before.state.economy.balances.CNY.cash).toBeNull(); expect(before.state.openingInitializationPending).toBe(true);
  expect(before.draft.variables.validation).toBe('validated'); expect(server.calls).toEqual(['story', 'entities', 'variables', 'world']);
  await page.reload(); await expect(workflow.getByRole('status')).toHaveText('四阶段 · 场外与网络生成失败 · 查看详情'); expect(await stored(page)).toEqual(before); expect(server.calls).toHaveLength(4);
  server.control.badWorld = false; await openWorkflow(page);
  await Promise.all([worldReply(page), page.getByRole('button', { name: '继续未完成阶段', exact: true }).click()]); await settled(page);
  expect((await stored(page)).state.economy.balances.CNY.cash).toBe(30000); expect(server.calls).toEqual(['story', 'entities', 'variables', 'world', 'world']);
});
