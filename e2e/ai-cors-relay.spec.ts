import { expect, test } from './helpers/test';
import { settingsCategory, openAiSettings, addChannel, openChannel, saveAi, stageModel, testReply } from './helpers/aiSettings';

const glm = 'https://open.bigmodel.cn/api/paas/v4';
test('GLM 列表可自动中转，测试回复只走先选路线，设置可保存', async ({ page }) => {
  const calls: string[] = [];
  let relayUnavailable = false;
  await page.route('https://**/*', (route) => {
    calls.push('direct ' + route.request().method() + ' ' + route.request().url());
    return route.abort('failed');
  });
  await page.route('**/api/ai-relay?*', (route) => {
    const r = route.request();
    calls.push('relay ' + r.method() + ' ' + new URL(r.url()).searchParams.get('target'));
    if (relayUnavailable) return route.fulfill({
      status: 502, headers: { 'X-Heijin-Relay-Error': '1' }, json: { error: 'synthetic-private-detail' },
    });
    return route.fulfill({
      headers: { 'X-Heijin-Relay-Upstream': '1' },
      json:
        r.method() === 'GET'
          ? { data: [{ id: 'glm-mock' }] }
          : { choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] },
    });
  });
  await page.goto('/');
  let settings = await openAiSettings(page);
  const label = '允许本站跨域中转';
  await settingsCategory(page,'跨域与网络');
  await expect(settings.getByLabel(label)).toBeChecked();
  await settings.getByLabel(label).uncheck();
  await page.reload();
  settings = await openAiSettings(page);
  await settingsCategory(page,'跨域与网络');
  await expect(settings.getByLabel(label)).not.toBeChecked();
  await settings.getByLabel(label).check();
  expect(calls).toEqual([]);
  await addChannel(settings, { name: '合成 GLM', url: glm, key: 'synthetic-glm-key' });
  await expect(settings.getByRole('status').filter({ hasText: '连接正常' }).first()).toBeVisible();
  await testReply(settings);
  await expect(settings.getByRole('status').filter({ hasText: '测试失败' }).first()).toContainText('服务商可能已受理或计费');
  expect(calls).toEqual([
    'direct GET ' + glm + '/models',
    'relay GET ' + glm + '/models',
    'direct POST ' + glm + '/chat/completions',
  ]);
  const generationRelay = '通过本站中转发送生成请求';
  await settings.getByLabel(generationRelay, { exact: true }).check();
  await testReply(settings);
  await expect(settings.getByRole('status').filter({ hasText: '收到了回复' }).first()).toBeVisible();
  expect(calls.slice(3)).toEqual(['relay POST ' + glm + '/chat/completions']);
  await stageModel(settings, '正文生成', '合成 GLM', 'glm-mock');
  await saveAi(settings);
  await page.reload();
  settings = await openAiSettings(page);
  await openChannel(settings, '合成 GLM');
  await expect(settings.getByLabel(generationRelay, { exact: true })).toBeChecked();
  relayUnavailable = true;
  calls.length = 0;
  await testReply(settings);
  await expect(settings.getByRole('status').filter({ hasText: '测试失败' }).first()).toContainText('本站中转未能完成请求');
  await expect(settings).not.toContainText('synthetic-private-detail');
  expect(calls.filter(call => call.includes('POST'))).toEqual(['relay POST ' + glm + '/chat/completions']);
});
