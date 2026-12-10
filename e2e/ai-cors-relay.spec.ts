import { expect, test } from './helpers/test';
import { settingsCategory, openAiSettings, addChannel, openChannel, saveAi, setUrl, stageModel, testReply } from './helpers/aiSettings';

const glm = 'https://open.bigmodel.cn/api/paas/v4';
const generationRelay = '通过本站中转发送生成请求';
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

test('局域网与公网 HTTP 可保存，并显示各自直连提示和锁定的中转开关', async ({ page }) => {
  const local = 'http://192.168.10.4:18080/v1';
  const publicHttp = 'http://203.0.113.10:3200/v1';
  const calls: string[] = [];
  await page.route(/(?:192\.168\.10\.4|203\.0\.113\.10|\/api\/ai-relay)/, route => {
    calls.push(route.request().url());
    return route.abort('failed');
  });
  await page.goto('/');
  let settings = await openAiSettings(page);
  let relay = settings.getByLabel(generationRelay, { exact: true });
  await addChannel(settings, { name: '局域网渠道', url: `${local}?page=1` });
  await expect(settings).toContainText('服务地址需使用 HTTP 或 HTTPS，不能包含凭证、查询参数或片段。');
  await setUrl(settings, local);
  await expect(settings.locator('.ai-field.is-bad')).toHaveCount(0);
  await expect(relay).toBeDisabled();
  await expect(relay).not.toBeChecked();
  await expect(relay).toHaveAccessibleDescription(/本站服务器无法访问你的局域网/);
  await expect(settings).toContainText('Chrome 会询问是否允许访问本地网络，请选择「允许」');
  await expect(settings).toContainText('Firefox、Safari 可能仍会拦截');

  await addChannel(settings, { name: '公网渠道', url: publicHttp });
  await expect(relay).toBeDisabled();
  await expect(relay).not.toBeChecked();
  await expect(relay).toHaveAccessibleDescription('本站中转仅支持 HTTPS，此地址由浏览器直连。');
  await expect(settings.getByText('浏览器默认会拦截 https 网页对 http 地址的请求。如需使用，请在 Chrome 或 Edge 中点击地址栏左侧图标 → 网站设置 → 将「不安全内容」改为「允许」，然后刷新页面。http 连接不加密，存在泄露风险，请自行承担。', { exact: true })).toBeVisible();
  await stageModel(settings, '正文生成', '公网渠道', 'mock-chat');
  await saveAi(settings);
  expect(await page.evaluate(() => {
    const channels: { baseUrl: string; generationRoute?: string }[] = JSON.parse(localStorage.getItem('heijin.ai.v1')!).channels;
    return channels.map(({ baseUrl, generationRoute }) => [baseUrl, generationRoute ?? 'direct']);
  })).toEqual([[local, 'direct'], [publicHttp, 'direct']]);

  await page.reload();
  settings = await openAiSettings(page);
  relay = settings.getByLabel(generationRelay, { exact: true });
  await openChannel(settings, '公网渠道');
  await expect(relay).toBeDisabled();
  await expect(relay).not.toBeChecked();
  expect(calls).toEqual([]);
});
