import { calls } from './helpers/actionRecovery';
import { ask, chat, credential, open, prepare, type Wire } from './helpers/assistantActions';
import { choose, createCustom } from './helpers/customAssistant';
import { expect, test } from './helpers/test';

test('自定义助手设置专属渠道后浮生共用同一模型与密钥，切换不请求模型也不改变游戏分配', async ({ page, isMobile }) => {
  const game = await prepare(page, () => '游戏渠道');
  const settings = () => page.evaluate(() => [
    localStorage.getItem('heijin.ai.v1'), localStorage.getItem('heijin.ai.assistant-route.v1'),
  ]);
  const before = await settings();
  const endpoint = 'https://assistant-shared.mock.invalid/v1';
  const secret = 'synthetic-shared-secret';
  const model = 'shared-assistant-model';
  const posts: Wire[] = [];
  await page.route(endpoint + '/**', async route => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: { data: [{ id: model }] } });
    expect(request.url()).toBe(endpoint + '/chat/completions');
    expect(request.headers().authorization).toBe('Bearer ' + secret);
    posts.push(request.postDataJSON());
    await route.fulfill({ json: { choices: [{ message: { content: '专属回复' + posts.length }, finish_reason: 'stop' }] } });
  });

  await open(page, isMobile);
  await createCustom(page, '朝雨');
  const dialog = chat(page);
  await dialog.getByRole('button', { name: 'API 设置', exact: true }).click();
  const api = page.getByRole('dialog', { name: '助手 API 设置', exact: true });
  await api.getByRole('button', { name: '使用助手专属 API 渠道' }).click();
  await api.getByRole('button', { name: 'OpenAI 兼容', exact: true }).click();
  await api.getByLabel('服务地址', { exact: true }).fill(endpoint);
  await api.getByLabel('API 密钥', { exact: true }).fill(secret);
  await api.getByLabel('助手模型 ID', { exact: true }).fill(model);
  await api.getByRole('button', { name: '保存并使用' }).click();
  await expect(api).toBeHidden();
  expect(posts).toHaveLength(0);
  await ask(page, '问朝雨的问题');
  await expect(dialog.locator('.assistant-answer')).toHaveText('专属回复1');
  await choose(page, '使用浮生');
  await expect(dialog.getByRole('button', { name: '切换助手', exact: true })).toContainText('浮生');
  await expect(dialog.getByLabel('向助手提问')).toBeEditable();
  await dialog.getByRole('checkbox', { name: '流式' }).uncheck();
  expect(posts).toHaveLength(1);
  await ask(page, '问浮生的问题');
  await expect(dialog.locator('.assistant-answer')).toHaveText('专属回复2');
  expect(posts.map(body => body.model)).toEqual([model, model]);
  expect(posts[0].messages[0].content).toContain('朝雨');
  expect(posts[1].messages[0].content).toContain('浮生');
  expect(JSON.stringify(posts[1])).not.toContain('朝雨');
  for (const key of [secret, credential]) expect(JSON.stringify(posts)).not.toContain(key);
  expect(game).toHaveLength(0);
  expect(await settings()).toEqual(before);
  expect(await calls(page)).toEqual([]);
});
