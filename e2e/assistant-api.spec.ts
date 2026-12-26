import { writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { calls, plan, send, setup, stopped } from './helpers/actionRecovery';
import { localFeedback } from './helpers/feedbackServer';
import { ask, chat, credential, open, prepare, type Wire } from './helpers/assistantActions';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { expect, test } from './helpers/test';

const endpoint = 'https://fusheng.mock.invalid/v1';
const model = 'fusheng-mock';
const secret = 'synthetic-fusheng-credential';
const api = (page: Page) => page.getByRole('dialog', { name: '浮生 API 设置', exact: true });
const button = (page: Page, name: string) => api(page).getByRole('button', { name, exact: true });
const dedicated = (page: Page) => button(page, '使用浮生专属 API 渠道');
const shared = (page: Page) => button(page, '使用游戏已有 API 渠道');
const readProfile = (page: Page) => page.evaluate(() => localStorage.getItem('heijin.ai.assistant-api.v1'));

async function gameSettings(page: Page) {
  return page.evaluate(() => {
    const config = localStorage.getItem('heijin.ai.v1');
    const ids = (JSON.parse(config ?? '{}').channels ?? []) as { id: string }[];
    return { config, route: localStorage.getItem('heijin.ai.assistant-route.v1'), keys: ids.map(({ id }) =>
      [localStorage, sessionStorage].map(store => store.getItem('heijin.credential.v1:' + id))) };
  });
}

async function mockDedicated(page: Page) {
  const posts: (Wire & { max_tokens: number })[] = [];
  await page.route('https://**/*', async route => {
    const request = route.request();
    if (!request.url().startsWith(endpoint + '/')) return route.abort();
    const auth = request.headers().authorization;
    if (request.method() === 'GET') return route.fulfill({ json: { data: [{ id: model }] } });
    expect(request.url()).toBe(endpoint + '/chat/completions');
    posts.push(request.postDataJSON());
    if (auth !== 'Bearer ' + secret) return route.fulfill({ status: 401, json: { error: { message: '拒绝 ' + auth } } });
    await route.fulfill({ json: { choices: [{ message: { content: '专属渠道已收到。' }, finish_reason: 'stop' }] } });
  });
  return posts;
}

async function settings(page: Page, touch: boolean) {
  const entry = chat(page).getByRole('button', { name: 'API 设置', exact: true });
  await expect(entry).toBeInViewport({ ratio: 1 });
  const box = (await entry.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(40);
  expect(box.x).toBeGreaterThan(page.viewportSize()!.width / 2);
  if (touch) await entry.tap();
  else await entry.click();
  await expect(api(page)).toBeVisible();
}

async function configure(page: Page, key: string) {
  await expect(shared(page)).toHaveAttribute('aria-pressed', 'true');
  await dedicated(page).click();
  await expect(dedicated(page)).toHaveAttribute('aria-pressed', 'true');
  await button(page, 'OpenAI 兼容').click();
  await api(page).getByLabel('服务地址', { exact: true }).fill(endpoint);
  await api(page).getByLabel('API 密钥', { exact: true }).fill(key);
  await api(page).getByLabel('浮生模型 ID', { exact: true }).fill(model);
  await button(page, '4K').click();
  const body = api(page).locator('.modal-body');
  expect(await body.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
}

async function save(page: Page) {
  await button(page, '保存并使用').click();
  await expect(api(page)).toBeHidden();
  await expect(chat(page).getByRole('textbox', { name: '向助手提问' })).toBeEditable();
}

test('局内浮生独立渠道在刷新后仍可用，切回原模型分配不改游戏设置、密钥或回合', async ({ page, isMobile }) => {
  const posts = await mockDedicated(page);
  const game = await prepare(page, () => '使用游戏中的助手分配。');
  const before = await gameSettings(page);
  await open(page, isMobile);
  await ask(page, '请介绍玩法');
  const answers = chat(page).locator('.assistant-answer');
  await expect(answers).toHaveText(['使用游戏中的助手分配。']);
  await settings(page, isMobile);
  await configure(page, secret);
  await api(page).getByRole('switch', { name: '记住密钥' }).check();
  await save(page);
  expect(posts).toHaveLength(0);
  expect(await gameSettings(page)).toEqual(before);
  const stored = await readProfile(page);
  expect(stored).not.toContain(secret);
  const profile = JSON.parse(stored!);
  expect(profile).toMatchObject({ mode: 'dedicated', channel: { baseUrl: endpoint, defaultModel: model } });
  expect(await page.evaluate(id => localStorage.getItem('heijin.credential.v1:assistant/' + id), profile.channel.id)).toBe(secret);
  await ask(page, '查一下渠道 ' + secret);
  await expect(answers.last()).toHaveText('专属渠道已收到。');
  await expect(chat(page)).not.toContainText(secret);
  expect(await calls(page)).toEqual([]);

  await page.reload();
  await waitForCommittedTurn(page, 1);
  await open(page, isMobile);
  await expect(answers).toHaveText(['使用游戏中的助手分配。', '专属渠道已收到。']);
  await ask(page, '继续用这个渠道');
  await expect(answers).toHaveCount(3);
  await expect(answers.last()).toHaveText('专属渠道已收到。');
  expect(posts).toHaveLength(2);
  for (const body of posts) {
    expect(body).toMatchObject({ model, max_tokens: 4096 });
    expect(body.messages[0].content).toContain('<Identity>');
    expect(JSON.stringify(body)).not.toContain(secret);
    expect(JSON.stringify(body)).not.toContain(credential);
  }
  await settings(page, isMobile);
  await expect(dedicated(page)).toHaveAttribute('aria-pressed', 'true');
  await shared(page).click();
  await save(page);
  expect(JSON.parse((await readProfile(page))!)).toEqual({ ...profile, mode: 'game' });
  await ask(page, '再确认游戏助手分配');
  await expect(answers.last()).toHaveText('使用游戏中的助手分配。');
  expect(game.map(request => request.model)).toEqual(['action-assistant', 'action-assistant']);
  expect(JSON.stringify(game)).not.toContain(secret);
  expect(posts).toHaveLength(2);
  expect(await gameSettings(page)).toEqual(before);
  expect(await calls(page)).toEqual([]);
  await settings(page, isMobile);
  await expect(shared(page)).toHaveAttribute('aria-pressed', 'true');
  await dedicated(page).click();
  await expect(api(page).getByLabel('浮生模型 ID', { exact: true })).toHaveValue(model);
  await expect(api(page).getByLabel('API 密钥', { exact: true })).toHaveValue(secret);
});

test('首页未设置游戏渠道也能测试专属连接，认证失败后修正草稿并保存', async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
  const posts = await mockDedicated(page);
  await page.goto('/');
  await open(page, false);
  const before = await gameSettings(page);
  expect(before.config).toBeNull();
  await settings(page, isMobile);
  const wrong = 'synthetic-wrong-credential';
  await configure(page, wrong);
  const testReply = api(page).getByRole('button', { name: /测试回复（可能产生少量费用）/ });
  const status = api(page).locator('.ai-connect');
  await testReply.click();
  await expect(status).toContainText('测试失败');
  await expect(status).not.toContainText(wrong);
  expect(posts).toHaveLength(1);
  await api(page).getByLabel('API 密钥', { exact: true }).fill(secret);
  await testReply.click();
  await expect(status).toContainText('测试回复成功');
  expect(posts).toHaveLength(2);
  expect(await readProfile(page)).toBeNull();
  await save(page);
  await ask(page, '在首页能问些什么？');
  await expect(chat(page).locator('.assistant-answer')).toHaveText('专属渠道已收到。');
  expect(posts.map(body => body.model)).toEqual([model, model, model]);
  expect(await gameSettings(page)).toEqual(before);
});

test('测试游戏分配只发送短测试，清除专属配置后仍可使用原渠道', async ({ page, isMobile }) => {
  const posts = await mockDedicated(page);
  const game = await prepare(page, () => 'OK');
  const before = await gameSettings(page);
  await open(page, isMobile);
  await settings(page, isMobile);
  await button(page, '测试回复（可能产生少量费用）').click();
  await expect(api(page).getByRole('status')).toHaveText('测试回复成功');
  expect(game).toHaveLength(1);
  expect(game[0]).toMatchObject({ model: 'action-assistant', messages: [{ content: '请仅回复 OK。' }] });
  expect(await readProfile(page)).toBeNull();
  await configure(page, secret);
  await save(page);
  const { channel } = JSON.parse((await readProfile(page))!);
  await settings(page, isMobile);
  await button(page, '清除专属配置').click();
  await expect(shared(page)).toHaveAttribute('aria-pressed', 'true');
  await save(page);
  expect(JSON.parse((await readProfile(page))!)).toEqual({ mode: 'game' });
  expect(await page.evaluate(id => [localStorage, sessionStorage].map(store =>
    store.getItem('heijin.credential.v1:assistant/' + id)), channel.id)).toEqual([null, null]);
  await ask(page, '清除后能否继续？');
  await expect(chat(page).locator('.assistant-answer')).toHaveText('OK');
  expect(game.map(request => request.model)).toEqual(['action-assistant', 'action-assistant']);
  expect(await gameSettings(page)).toEqual(before);
  expect(posts).toHaveLength(0);
  expect(await calls(page)).toEqual([]);
});

test('自动上报旧授权仍只发技术报告，玩家确认新范围后发送真实故障原文', { tag: '@core' }, async ({ page, isMobile }, info) => {
  const server = await localFeedback(page);
  try {
    await page.goto('/prompts/manifest.json');
    await page.evaluate(() => localStorage.setItem('heijin.feedback.assistance.v1.automatic', crypto.randomUUID()));
    await setup(page);
    await open(page, isMobile);
    await settings(page, isMobile);
    const options = api(page).getByRole('region', { name: '故障协助' });
    const approve = button(page, '确认新版上报范围');
    await expect(options.getByLabel('自动错误上报')).toBeChecked();
    await expect(options).toContainText('仍仅发送技术信息');
    await expect(options).toContainText('原文可能包含游戏剧情及角色信息');
    await expect(options.getByRole('checkbox')).toHaveCount(3);
    await options.evaluate(node => node.scrollIntoView({ block: 'center' }));
    expect(await options.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await expect(approve).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath('automatic-upgrade.png') });
    expect(await page.evaluate(async () => {
      const { captureModelFailure } = await import('/src/tests/fixtures/automaticReport.ts' as string);
      return captureModelFailure('variables', '旧范围不可发送此原文');
    })).toBe('attached');
    await expect.poll(() => server.rows().length).toBe(1);
    expect(server.uploads[0].feedback).toMatchObject({ source: 'automatic', errors: [{ stage: 'variables', code: 'invalid_output' }] });
    expect(server.rows()[0].payload).toEqual(server.uploads[0].feedback);
    expect(JSON.stringify(server.uploads)).not.toMatch(/旧范围不可发送此原文|attachments|attachmentStatus/);
    await approve.click();
    await expect(approve).toHaveCount(0);
    await options.evaluate(node => node.scrollIntoView({ block: 'center' }));
    await page.screenshot({ path: info.outputPath('automatic-options.png') });
    await page.getByLabel('关闭 API 设置').click();
    await page.getByLabel('关闭智能助手').click();
    await page.reload();
    await waitForCommittedTurn(page, 1);
    await plan(page, 'incomplete');
    await send(page);
    await stopped(page);
    await expect.poll(() => server.rows().length).toBe(2);
    expect(await calls(page)).toHaveLength(1);
    expect(server.uploads).toHaveLength(2);
    const { feedback } = server.uploads[1];
    const text = '<正文>主角在街边观察，';
    expect(feedback).toMatchObject({ source: 'automatic',
      errors: [{ ref: 1, stage: 'story', code: 'invalid_output', attachmentStatus: 'attached' }],
      attachments: [{ errorRef: 1, content: text }] });
    expect(JSON.stringify(feedback)).not.toMatch(/按本轮行动继续|thinking|沿江走一走|synthetic|save-a|GAME_CONTEXT/);
    const accepted = server.rows()[1];
    expect(accepted.payload).toEqual(feedback);
    await writeFile(info.outputPath('automatic-payload.json'), JSON.stringify(server.uploads, null, 2));
    await page.goto('/admin/feedback/' + accepted.id);
    const item = page.locator('#attachment-1');
    await expect(item).toContainText('已附带原文');
    await item.locator('summary').click();
    await expect(item.locator('pre')).toHaveText(text);
    await item.evaluate(node => node.scrollIntoView({ block: 'center' }));
    await page.screenshot({ path: info.outputPath('automatic-admin.png') });
  } finally { server.close(); }
});
