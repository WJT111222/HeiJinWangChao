import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page, Route, TestInfo } from '@playwright/test';
import type { CustomTalentFields } from '../src/domain/protagonist/customTalent';
import { defaultSettings, settingsKey } from '../src/ui/settings/model';
import { goToCreationStep } from './helpers/creation';
import { expect, test } from './helpers/test';

const url = 'https://talent-completion.mock.invalid/v1';
const idea = '在商业谈判中，能从措辞、停顿和细微的反常中，找出双方都错过的机会。';
const generated: CustomTalentFields = {
  name: '弦外之音',
  coreDomain: '谈判与信息研判',
  mechanismName: '言外留白',
  introduction: '在一场谈判里，你会留意对方反复绕开的细节。把这些空白与既有资料相互印证，常能看见新的交易机会。',
  mechanism: '对方第三次避开交付日期时，你想起港区下周即将封航。试探着提出分批交付，或许就能打开僵局。',
  longTermImpact: '你逐渐积累起一套辨认交易阻力的经验。遇上谈不拢的生意，合作伙伴也愿意请你来听一听。',
  boundary: '只有见过、听过或查到的线索才可供推断。沉默也可能源于疲倦，最终判断仍需查证。',
};
const labels = {
  name: '天赋名称', coreDomain: '核心领域', mechanismName: '专属机制名称', introduction: '能力介绍',
  mechanism: '专属机制', longTermImpact: '长期影响', boundary: '能力边界', idea: '天赋构思',
};
const editor = (page: Page) => page.getByRole('dialog', { name: '创作天赋', exact: true });
const field = (page: Page, key: keyof typeof labels) => editor(page).getByRole('textbox', { name: labels[key], exact: true });
const button = (page: Page, name: string) => editor(page).getByRole('button', { name, exact: true });
const complete = (page: Page) => button(page, 'AI 智能补全');

async function shot(page: Page, info: TestInfo, state: string) {
  const directory = process.env.TALENT_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  const path = resolve(directory, `${info.project.name}-ai-${state}.png`);
  await page.screenshot({ path, animations: 'disabled', scale: 'css' });
}

async function openEditor(page: Page, timeoutSeconds = 120) {
  const requests: Route[] = [];
  await page.route(url + '/**', route => { requests.push(route); });
  const settings = defaultSettings();
  settings.runtime.timeoutSeconds = timeoutSeconds;
  if (process.env.TALENT_APPEARANCE === 'day') settings.display.appearance = 'day';
  await page.addInitScript(({ baseUrl, key, settings }) => {
    const channel = {
      id: 'talent-story', name: '正文渠道', baseUrl, protocol: 'openai', defaultModel: 'wrong-default',
      parameters: { maxOutputTokens: 9000 },
      compatibility: { temperature: true, maxOutputTokens: true, jsonMode: true, cotMode: 'confirmation', cotModels: [] },
    };
    localStorage.setItem(key, JSON.stringify(settings));
    localStorage.setItem('heijin.ai.v1', JSON.stringify({
      version: 1, channels: [channel],
      routes: { story: { channelId: channel.id, modelId: 'story-talent-mock' }, variables: { mode: 'follow-story' },
        world: { mode: 'follow-story' }, memory: { mode: 'follow-story' } },
    }));
    sessionStorage.setItem('heijin.credential.v1:' + channel.id, 'fixture-talent-key');
  }, { baseUrl: url, key: settingsKey, settings });
  await page.goto('/');
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  // 从玩法直接跳到第四步，主角、城市和职业均未指定。
  await goToCreationStep(page, 4);
  await page.getByRole('button', { name: '新建天赋', exact: true }).click();
  await expect(editor(page)).toBeVisible();
  // 等待抽屉滑入完成，避免 Playwright 在入场动画中提前滚动表单。
  await editor(page).evaluate(async node => { await Promise.allSettled(node.getAnimations().map(animation => animation.finished)); });
  return requests;
}

async function expectFields(page: Page, expected: CustomTalentFields) {
  for (const key of Object.keys(expected) as (keyof CustomTalentFields)[])
    await expect(field(page, key)).toHaveValue(expected[key]);
}

function readInput(route: Route) {
  const request = route.request(), body = request.postDataJSON();
  expect(request.headers().authorization).toBe('Bearer fixture-talent-key');
  expect(body).toMatchObject({ model: 'story-talent-mock', stream: false });
  expect(JSON.stringify(body)).not.toContain('fixture-talent-key');
  return JSON.parse(body.messages.at(-1).content);
}

function respond(route: Route, value: object) {
  return route.fulfill({ json: { choices: [{ message: { content: JSON.stringify(value) }, finish_reason: 'stop' }] } });
}

const persisted = (page: Page) => page.evaluate(async () => {
  const { talentLibrary } = await import('/src/services/storage/talentLibrary.ts' as string);
  const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
  const repository = await SaveRepository.open();
  try {
    const draft = JSON.parse(localStorage.getItem('heijin.creation.v1')!);
    return { talents: await talentLibrary.list(), saves: await repository.list(), selected: draft.customTalent ?? draft.talentId ?? null };
  } finally { repository.close(); }
});
const untouched = { talents: [], saves: [], selected: null };

test('天赋补全保留手写内容，重新生成需确认，只有手动保存才入库', { tag: '@ui-webkit' }, async ({ page }, info) => {
  const requests = await openEditor(page);
  const manual = { name: '见微知著', coreDomain: '商业谈判与人际洞察' };
  await field(page, 'name').fill(manual.name);
  await field(page, 'coreDomain').fill(manual.coreDomain);
  await field(page, 'idea').fill(idea);
  await shot(page, info, 'before');
  await complete(page).evaluate((node: HTMLButtonElement) => { node.click(); node.click(); });
  await expect.poll(() => requests.length).toBe(1);
  await expect(button(page, '取消生成')).toBeVisible();
  await expect(complete(page)).toBeDisabled();
  await expect(button(page, '保存到天赋库')).toBeDisabled();
  await shot(page, info, 'generating');
  expect(readInput(requests[0])).toMatchObject({ idea, action: 'fill', draft: manual, foundation: { official: [expect.any(String), expect.any(String)] } });
  await respond(requests[0], generated);
  await expectFields(page, { ...generated, ...manual });
  await expect(editor(page).getByRole('status')).toContainText('补全完成');
  await expect(editor(page).getByRole('status')).toBeInViewport();
  await shot(page, info, 'after');
  expect(await persisted(page)).toEqual(untouched);

  const boundary = '保留我对风险的判断。';
  await field(page, 'boundary').fill(boundary);
  await button(page, 'AI 重新生成').click();
  const confirm = page.getByRole('button', { name: '确认重新生成', exact: true });
  await expect(confirm).toBeVisible();
  await expect(page.getByRole('dialog', { name: '重新生成天赋' })).toContainText('替换');
  await shot(page, info, 'regenerate');
  expect(requests).toHaveLength(1);
  await confirm.click();
  await expect.poll(() => requests.length).toBe(2);
  expect(readInput(requests[1])).toMatchObject({ idea, action: 'regenerate', draft: { ...manual, boundary } });
  await respond(requests[1], generated);
  await expectFields(page, generated);
  expect(await persisted(page)).toEqual(untouched);

  await field(page, 'boundary').fill(boundary);
  await button(page, '保存到天赋库').click();
  await expect(editor(page)).toBeHidden();
  expect(await persisted(page)).toEqual({ ...untouched, talents: [{ ...generated, id: expect.stringMatching(/^custom:/), boundary }] });
  expect(requests).toHaveLength(2);
});

test('仅填名称也能请求，模型越权字段被拒，保留草稿后可改用构思补全', { tag: '@ui-webkit' }, async ({ page }, info) => {
  const requests = await openEditor(page);
  await field(page, 'name').fill('识微');
  await complete(page).click();
  await expect.poll(() => requests.length).toBe(1);
  expect(readInput(requests[0])).toMatchObject({ draft: { name: '识微' } });
  await respond(requests[0], { ...generated, id: 'golden_edict' });
  await expect(editor(page).getByRole('alert')).toContainText('返回内容格式不正确');
  await expect(editor(page).getByRole('alert')).toBeInViewport();
  await expect(field(page, 'name')).toHaveValue('识微');
  await expect(field(page, 'mechanism')).toHaveValue('');
  await shot(page, info, 'error');
  await field(page, 'name').clear();
  await field(page, 'idea').fill(idea);
  await complete(page).click();
  await expect.poll(() => requests.length).toBe(2);
  expect(readInput(requests[1])).toMatchObject({ idea, draft: { name: '' } });
  await respond(requests[1], generated);
  await expectFields(page, generated);
  await expect(editor(page).getByRole('alert')).toHaveCount(0);
  expect(await persisted(page)).toEqual(untouched);
});

test('取消、改写构思和退出创作均中止请求，迟到回包不能串入新草稿', { tag: '@ui-webkit' }, async ({ page }, info) => {
  // 保留真实请求与取消信号，模拟上游仍将已经发出的旧结果送回。
  await page.addInitScript(baseUrl => {
    const send = window.fetch.bind(window);
    const signals: AbortSignal[] = [];
    Reflect.set(window, 'talentSignals', signals);
    window.fetch = (url, init) => {
      if (init?.method === 'POST' && String(url).startsWith(baseUrl) && init.signal) {
        signals.push(init.signal);
        return send(url, { ...init, signal: null });
      }
      return send(url, init);
    };
  }, url);
  const requests = await openEditor(page);
  const aborted = () => page.evaluate(() => (Reflect.get(window, 'talentSignals') as AbortSignal[]).map(signal => signal.aborted));
  await field(page, 'idea').fill(idea);
  await complete(page).click();
  await expect.poll(() => requests.length).toBe(1);
  await button(page, '取消生成').click();
  await expect(editor(page).getByRole('status')).toContainText('已取消生成');
  await expect(editor(page).getByRole('status')).toBeInViewport();
  await shot(page, info, 'cancel');
  await expect(field(page, 'idea')).toHaveValue(idea);
  expect(await aborted()).toEqual([true]);

  await complete(page).click();
  await expect.poll(() => requests.length).toBe(2);
  await field(page, 'idea').fill('观察水面，辨认潮汐。');
  await expect(complete(page)).toBeEnabled();
  expect(await aborted()).toEqual([true, true]);
  const late = (route: Route) => Promise.all([
    page.waitForResponse(response => response.request() === route.request()), respond(route, generated),
  ]);
  await late(requests[0]);
  await expect(field(page, 'name')).toHaveValue('');

  await complete(page).click();
  await expect.poll(() => requests.length).toBe(3);
  await button(page, '取消').click();
  await page.getByRole('dialog', { name: '放弃天赋草稿' }).getByRole('button', { name: '放弃修改' }).click();
  await expect(editor(page)).toBeHidden();
  expect(await aborted()).toEqual([true, true, true]);
  await page.getByRole('button', { name: '新建天赋', exact: true }).click();
  await field(page, 'name').fill('潮汐之眼');
  await late(requests[1]);
  await late(requests[2]);
  await expect(field(page, 'name')).toHaveValue('潮汐之眼');
  await expect(field(page, 'mechanism')).toHaveValue('');
  expect(await persisted(page)).toEqual(untouched);
  expect(requests).toHaveLength(3);
});

test('天赋补全沿用正文超时设置，失败后仍可手动编辑', { tag: '@ui-webkit' }, async ({ page }) => {
  const requests = await openEditor(page, 1);
  const introduction = '从各家报价的细节推断存货状况。';
  await field(page, 'introduction').fill(introduction);
  await complete(page).click();
  await expect.poll(() => requests.length).toBe(1);
  await expect(editor(page).getByRole('alert')).toContainText('生成超时');
  await expect(field(page, 'introduction')).toHaveValue(introduction);
  await expect(complete(page)).toBeEnabled();
  await field(page, 'name').fill('听市');
  await expect(field(page, 'name')).toHaveValue('听市');
  expect(await persisted(page)).toEqual(untouched);
  expect(requests).toHaveLength(1);
});
