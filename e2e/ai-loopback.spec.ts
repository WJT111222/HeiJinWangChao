import { createServer } from 'node:http';
import { expect, test } from './helpers/test';
import { openAiSettings, openChannel, testReply } from './helpers/aiSettings';

test('本机 HTTP 渠道直接获取模型、测试回复并结算开局', async ({ page, baseURL }) => {
  const name = '本机合成渠道', key = 'synthetic-loopback-key', model = 'loopback-mock';
  const narrative = '她走到窗前，望着雨后的街道，把手边的笔记整理好。';
  const origin = new URL(baseURL!).origin;
  const delivered: { method: string; path: string; kind: string }[] = [];
  const preflights: string[] = [];
  const relay: string[] = [];
  const server = createServer(async (request, response) => {
    if (request.headers.origin !== origin) return response.writeHead(403).end();
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Content-Type', 'application/json');
    if (request.method === 'OPTIONS') {
      preflights.push(request.headers['access-control-request-headers'] ?? '');
      if (request.headers['access-control-request-private-network'] === 'true')
        response.setHeader('Access-Control-Allow-Private-Network', 'true');
      return response.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': '*, Authorization',
      }).end();
    }
    if (request.headers.authorization !== `Bearer ${key}`) return response.writeHead(401).end();
    const path = request.url ?? '';
    if (request.method === 'GET' && path === '/models') {
      delivered.push({ method: 'GET', path, kind: 'list' });
      return response.end(JSON.stringify({ data: [{ id: model }] }));
    }
    if (request.method !== 'POST' || path !== '/chat/completions') return response.writeHead(404).end();
    if (request.headers['content-type'] !== 'application/json') return response.writeHead(415).end();
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString()) as { model: string; messages: { content: string }[] };
    if (body.model !== model) return response.writeHead(400).end();
    const testing = body.messages.at(-1)?.content === '请仅回复 OK。';
    delivered.push({ method: 'POST', path, kind: testing ? 'test' : 'story' });
    const content = testing ? 'OK' : `<正文>${narrative}</正文><短期记忆>窗边整理笔记。</短期记忆><变量规划>[]</变量规划>`;
    return response.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('缺少 Mock 监听端口');
    page.on('request', request => {
      if (new URL(request.url()).pathname === '/api/ai-relay') relay.push(request.method());
    });
    await page.goto('/');
    await page.evaluate(async ({ url, name, key, model }) => {
      const [config, keys, preferences, store, fixture, drafts] = await Promise.all([
        '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts', '/src/ui/settings/model.ts',
        '/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts', '/src/domain/drafts.ts',
      ].map(path => import(path)));
      const ai = config.defaultAiConfig(), channel = { ...config.newChannel(), name, baseUrl: url, defaultModel: model };
      ai.channels = [channel];
      ai.routes.story = { channelId: channel.id, modelId: model };
      config.saveAiConfig(localStorage, ai);
      new keys.CredentialVault(sessionStorage, localStorage).set(channel.id, key, true);
      const settings = preferences.defaultSettings();
      settings.prompts.minNarrativeChars = 5;
      settings.prompts.actionOptions = false;
      Object.assign(settings.runtime, { streamStory: false, useEntityStage: false, useVariableStage: false, useWorldStage: false });
      localStorage.setItem(preferences.settingsKey, JSON.stringify(settings));
      const repo = await store.SaveRepository.open(), state = fixture.worldState();
      try {
        await repo.create(state);
        await repo.saveDraft(drafts.createTurnDraft(state.saveId, state.revision, 'loopback-opening', 'opening', '', false, false, false), null);
      } finally { repo.close(); }
    }, { url: `http://127.0.0.1:${address.port}`, name, key, model });
    await page.reload();
    const settings = await openAiSettings(page);
    await openChannel(settings, name);
    const editor = settings.getByRole('region', { name: `编辑渠道：${name}`, exact: true });
    await editor.getByRole('button', { name: '获取模型', exact: true }).click();
    await expect(editor.getByRole('status')).toContainText('模型列表连接正常');
    await testReply(editor);
    await expect(editor.getByRole('status')).toContainText('测试回复成功');
    await page.goto('/?loopback-transport=1#game/save-a');
    await page.getByRole('button', { name: '生成开局正文', exact: true }).click();
    await expect(page.getByTestId('story-reader')).toContainText(narrative);
    await expect(page.locator('.composer-workflow-action')).toHaveAttribute('data-kind', 'idle');
    expect(preflights).toContain('authorization');
    expect(preflights).toContain('authorization,content-type');
    expect(delivered).toEqual([
      { method: 'GET', path: '/models', kind: 'list' },
      { method: 'POST', path: '/chat/completions', kind: 'test' },
      { method: 'POST', path: '/chat/completions', kind: 'story' },
    ]);
    expect(relay).toEqual([]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
