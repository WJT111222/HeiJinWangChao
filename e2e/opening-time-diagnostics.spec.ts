import type { Locator, Page, TestInfo } from '@playwright/test';
import { aiConfigKey, type AiStage } from '../src/services/ai/configuration';
import { sfOpening as sf, sfReroll } from '../src/tests/fixtures/openingSanFrancisco';
import { talentAi } from '../src/tests/fixtures/talentAi';
import { settingsKey } from '../src/ui/settings/model';
import { openStageSwitches, openWorkflowDiagnostics, waitForCommittedTurn } from './helpers/gameLayout';
import { stored } from './helpers/storyReading';
import { shot } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

const failure = { stage: 'variables', code: 'time_data', domainRule: 'opening_time_unavailable', variableStep: 'simulation' };
const offset = {
  reason: 'opening_offset', clockSource: 'variables', savedTimeZone: sf.timeZone, clockCount: 2, storyTimeAvailable: true,
  expectedOffset: '-07:00', receivedOffset: '-08:00',
};
const receipt = '91fa45a1-2f76-4e31-9af7-b353519154aa';
const privateData = /林舟|陈安|桃花帮|sf_taohua_motel|save-a|opening\.mock\.invalid|synthetic-opening-key/;
const action = (page: Page) => page.locator('.composer-workflow-action');
const sheet = (page: Page) => page.getByRole('dialog', { name: '重试与变更详情', exact: true });

async function fits(element: Locator) {
  await expect(element).toBeVisible();
  expect(await element.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

async function start(page: Page, theme: 'day' | 'night', variables: string) {
  const calls: AiStage[] = [], reports: unknown[] = [];
  const responses = { ...sf, variables };
  const { config, settings } = talentAi('deepseek');
  config.channels[0].baseUrl = 'https://opening.mock.invalid/v1';
  settings.display.appearance = theme;
  settings.runtime.failureAutoRetry = theme === 'day';
  await page.goto('/prompts/manifest.json');
  await page.evaluate(async ({ config, settings, aiConfigKey, settingsKey, fields }) => {
    const path = '/src/ui/creation/model.ts';
    const { newCreation, creationKey, creationStep } = await import(path);
    const form = { ...newCreation(), ...fields, step: creationStep.confirm, saveId: 'save-a' };
    localStorage.setItem(creationKey, JSON.stringify(form));
    localStorage.setItem(aiConfigKey, JSON.stringify(config));
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    sessionStorage.setItem('heijin.credential.v1:' + config.channels[0].id, 'synthetic-opening-key');
  }, { config, settings, aiConfigKey, settingsKey, fields: sf.form });
  await page.goto('/');
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', theme);
  await page.route('https://**', route => route.abort());
  await page.route('https://opening.mock.invalid/v1/chat/completions', route => {
    const stage: AiStage = route.request().postDataJSON().model;
    calls.push(stage);
    const content = responses[stage];
    return route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
  });
  await page.route('**/api/feedback', route => {
    reports.push(route.request().postDataJSON().feedback);
    return route.fulfill({ status: 201, json: { id: receipt } });
  });
  await page.getByRole('button', { name: '确认并创建存档', exact: true }).click();
  await page.getByTestId('story-reader').waitFor();
  return { calls, reports, responses };
}

async function settled(page: Page, endAt = sf.endAt) {
  await waitForCommittedTurn(page, 1);
  const { state } = await stored(page);
  expect(state).toMatchObject({
    turnNumber: 1, worldClock: endAt, timeZone: sf.timeZone,
    journal: [{ scene: { worldClock: sf.startAt } }],
    protagonist: { locationId: 'sf_taohua_motel', profession: '桃花帮老大' },
    economy: { balances: { USD: { cash: 430000 } } },
    protagonistFaction: { organizationId: 'taohua_gang' },
  });
  for (const { id } of sf.form.companions) expect(state.npc[id].lastInteractionAt).toBe(endAt);
  for (const [i, { id }] of sf.form.companions.slice(0, 2).entries())
    expect(state.items['coat_' + i].ownerRef).toEqual({ kind: 'npc', id });
  expect(state.openingTimePending).toBeUndefined();
  return state;
}

test('旧金山 1980 年双对象时钟在四阶段正式结算并可重新读档', async ({ page }, info) => {
  const { calls } = await start(page, 'day', sf.variables);
  const state = await settled(page);
  await shot(page, info, 'day', 'settled');
  await page.reload();
  expect(await settled(page)).toEqual(state);
  expect(calls).toEqual(['story', 'entities', 'variables', 'world']);
});

async function checkFeedback(page: Page, reports: unknown[], info: TestInfo, theme: string) {
  const panel = page.getByRole('complementary', { name: '助手故障提醒' });
  await panel.getByRole('button', { name: '查看原因' }).click();
  await expect(panel).toContainText('开局时间与当地时区不符');
  await expect(panel).toContainText('opening_offset');
  await shot(page, info, theme, 'assistant');
  await panel.getByRole('button', { name: '提交反馈' }).click();
  await panel.getByText('预览发送内容').click();
  await fits(panel.locator('pre'));
  const preview = JSON.parse(await panel.locator('pre').innerText());
  expect(preview).toMatchObject({ source: 'assistant', errors: [{
    ...failure, classification: 'conflict', protocol: 'deepseek', httpStatus: 200, diagnostic: { openingTime: offset },
  }] });
  expect(preview).not.toHaveProperty('attachments');
  expect(JSON.stringify(preview)).not.toMatch(privateData);
  expect(reports).toEqual([]);
  await panel.getByRole('button', { name: '委托助手提交' }).click();
  await expect(panel).toContainText(receipt);
  expect(reports).toEqual([preview]);
  await panel.getByRole('button', { name: '收起' }).click();
}

async function checkLog(page: Page, mobile: boolean, info: TestInfo, theme: string) {
  if (mobile) {
    await openStageSwitches(page);
    await page.locator('.wf-aux .wf-ri').filter({ hasText: '运行诊断' }).scrollIntoViewIfNeeded();
    await shot(page, info, theme, 'stages');
  }
  await openWorkflowDiagnostics(page);
  if (mobile) {
    await page.getByRole('button', { name: '重试与变更详情' }).click();
    await sheet(page).getByRole('tab', { name: /^运行日志/ }).click();
  }
  const log = (mobile ? sheet(page) : page).getByTestId('runtime-log');
  await expect(log).toContainText('开局时间与当地时区不符');
  await expect(log).toContainText('UTC-07:00');
  await expect(log).toContainText('UTC-08:00');
  await log.getByText('诊断详情', { exact: true }).click();
  await expect(log.locator('pre.response-code')).toContainText(sf.timeZone);
  await fits(log.locator('pre.response-code'));
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: async (text: string) => Reflect.set(window, 'openingCopy', text) },
  }));
  const copy = async (name: string) => {
    await log.getByRole('button', { name, exact: true }).click();
    const content = await page.evaluate(() => Reflect.get(window, 'openingCopy'));
    expect(content).not.toMatch(privateData);
    return JSON.parse(content);
  };
  const single = await copy('复制此条');
  expect(single).toMatchObject({ ...failure, diagnostic: { openingTime: offset } });
  expect(await copy('复制全部错误')).toEqual([single]);
  await log.getByRole('button', { name: '上报错误' }).click();
  const dialog = page.getByRole('dialog', { name: '上报错误' });
  await dialog.getByRole('checkbox', { name: '附带最近保留的报错环节模型原文' }).uncheck();
  await dialog.getByText('预览上传内容', { exact: true }).click();
  const manual = JSON.parse(await dialog.getByRole('textbox', { name: '上传内容预览' }).inputValue());
  expect(manual.errors).toMatchObject([{ ...failure, classification: 'conflict', diagnostic: { openingTime: single.diagnostic.openingTime } }]);
  expect(manual).not.toHaveProperty('attachments');
  expect(JSON.stringify(manual)).not.toMatch(privateData);
}

for (const [theme, choice] of [['night', '重试主角与现场'], ['day', '重新生成开局正文']] as const) {
  test(`旧金山偏移错误 · ${theme} · 浮生、匿名反馈、读档和主动${choice}`, async ({ page, isMobile }, info) => {
    const mock = await start(page, theme, sf.badVariables);
    const alert = page.getByRole('note', { name: '开局时间恢复' });
    await alert.waitFor();
    await expect(action(page)).toHaveAccessibleName('继续生成主角与现场');
    const failed = await stored(page);
    expect(failed.state).toMatchObject({ turnNumber: 0, revision: 0, openingTimePending: true });
    expect(failed.draft.stageStatus).toMatchObject({ story: 'ready', entities: 'ready', variables: 'failed' });
    expect(failed.draft.variables).toBeUndefined();
    await expect(page.locator('.workflow-summary')).toContainText('主角与现场生成失败');
    await expect(alert).toContainText('开局时间与当地时区不符');
    await expect(alert).toContainText('UTC-07:00');
    await expect(alert).toContainText('UTC-08:00');
    await expect(alert.getByRole('button', { name: '重试主角与现场', exact: true })).toBeEnabled();
    await fits(alert);
    await checkFeedback(page, mock.reports, info, theme);
    await shot(page, info, theme, 'offset');
    await checkLog(page, isMobile, info, theme);
    await page.reload();
    await page.getByTestId('story-reader').waitFor();
    await expect(action(page)).toHaveAccessibleName('继续生成主角与现场');
    expect(await stored(page)).toEqual(failed);
    expect(mock.calls).toEqual(['story', 'entities', 'variables']);
    if (choice === '重试主角与现场') {
      mock.responses.variables = sf.variables;
      await alert.getByRole('button', { name: choice, exact: true }).click();
      const state = await settled(page);
      expect(state.journal[0].story).toEqual(failed.draft.story);
      expect(mock.calls).toEqual(['story', 'entities', 'variables', 'variables', 'world']);
    } else {
      // Variables omits both clocks. Only the new Story window can be reused.
      Object.assign(mock.responses, sfReroll);
      await alert.getByRole('button', { name: choice }).click();
      await expect(action(page)).toHaveAccessibleName('继续生成人物与实体');
      const next = await stored(page);
      expect(next.draft.storyRevision).toBe(failed.draft.storyRevision + 1);
      expect(next.draft.entities).toBeUndefined();
      expect(next.draft.variables).toBeUndefined();
      await action(page).click();
      await settled(page, sfReroll.endAt);
      expect(mock.calls).toEqual(['story', 'entities', 'variables', 'story', 'entities', 'variables', 'world']);
    }
    await shot(page, info, theme, 'retried');
  });
}
