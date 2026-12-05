import { expect, test as base } from './helpers/test';
import { createServer } from 'node:http';
import type { Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { openStageSwitches } from './helpers/gameLayout';
import { loadGameReader } from './helpers/gameReader';
import { prepareLockLoss, removeWebLocks } from './helpers/withoutWebLocks';
import { variableTextEnvelope } from '../src/tests/fixtures/variableReply';

async function seed(page: Page, baseUrl: string, bound?: 'pending' | 'failed') {
  await page.goto('/');
  await page.evaluate(async baseUrl => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts', '/src/tests/fixtures/turn.ts',
      '/src/ui/settings/model.ts', '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts'];
    const [{ SaveRepository }, { worldState }, { completeDraft }, { defaultSettings, settingsKey },
      { defaultAiConfig, newChannel, saveAiConfig }, { CredentialVault }] = await Promise.all(paths.map(path => import(path)));
    const repo = await SaveRepository.open();
    try {
      await repo.create(worldState());
      await repo.commitTurn({ draft: await completeDraft(repo), nextAction: '', useVariableStage: true, useWorldStage: true });
    } finally { repo.close(); }
    const settings = defaultSettings(); settings.runtime.useEntityStage = false; settings.prompts.minNarrativeChars = 5; settings.prompts.actionOptions = false;
    for (const config of Object.values(settings.memory.summaries) as { automatic: boolean }[]) config.automatic = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const channel = newChannel(), config = defaultAiConfig(); channel.baseUrl = baseUrl;
    config.channels = [channel]; config.routes.story = { channelId: channel.id, modelId: 'story' };
    config.routes.variables = { mode: 'independent', channelId: channel.id, modelId: 'variables' };
    config.routes.world = { mode: 'independent', channelId: channel.id, modelId: 'world' };
    saveAiConfig(localStorage, config); new CredentialVault(sessionStorage, localStorage).set(channel.id, 'mock-pr158-not-a-credential', true);
  }, baseUrl);
  if (bound) await bindFixtureAction(page, bound === 'failed');
  // One real navigation loads the fixture settings and draft together.
  await loadGameReader(page, () => page.goto('/?fixture=pr158#game/save-a'));
}
async function stored(page: Page) {
  return page.evaluate(async () => {
    const p = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(p), repo = await SaveRepository.open();
    try { return await repo.loadGame('save-a'); } finally { repo.close(); }
  });
}
async function tryPeerBinding(peer: Page, withoutLocks: boolean) {
  return peer.evaluate(async withoutLocks => {
    if (withoutLocks) Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    const p = '/src/services/storage/saveRepository.ts', { SaveRepository } = await import(p), repo = await SaveRepository.open();
    try {
      const before = await repo.loadGame('save-a');
      let code = 'bound';
      try { await repo.bindTurnAction(before.draft, '第二页面不应替换运行中的行动', true, true); }
      catch (error) { code = String((error as { code?: string }).code ?? 'unknown'); }
      const after = await repo.loadGame('save-a');
      return { code, locksAvailable: Boolean(navigator.locks),
        stateUnchanged: JSON.stringify(before.state) === JSON.stringify(after.state),
        draftUnchanged: JSON.stringify(before.draft) === JSON.stringify(after.draft) };
    } finally { repo.close(); }
  }, withoutLocks);
}

async function closeDiagnostics(page: Page) {
  if (await page.locator('dialog.mobile-diagnostics-sheet[open]').isVisible()) await page.keyboard.press('Escape');
}
async function holdsTurnLock(page: Page) {
  return page.evaluate(async () => (await navigator.locks.query()).held?.some(lock => lock.name === 'heijin.turn:save-a') ?? false);
}
async function bindFixtureAction(page: Page, failed: boolean) {
  await page.evaluate(async failed => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/domain/drafts.ts'];
    const [{ SaveRepository }, { TurnDraftSchema }] = await Promise.all(paths.map(path => import(path)));
    const repo = await SaveRepository.open();
    try {
      const d = await repo.bindTurnAction(await repo.loadDraft('save-a'), '原来的行动', true, true);
      if (failed) await repo.saveDraft(TurnDraftSchema.parse({ ...d, draftRevision: d.draftRevision + 1,
        stageStatus: { ...d.stageStatus, story: 'failed' }, failures: [{ stage: 'story', attempt: 1,
          storyRevision: 0, errorCode: 'authorization', retryable: false }] }),
        d.draftRevision, undefined, d, await repo.prepareWorldview(d, false));
    } finally { repo.close(); }
  }, failed);
}
async function mockApi(origin: string) {
  const calls: string[] = []; let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const server = createServer(async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Allow-Headers', 'content-type,authorization');
    if (request.method === 'OPTIONS') { response.writeHead(204).end(); return; }
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') { response.writeHead(404).end(); return; }
    let body = '';
    for await (const chunk of request) body += String(chunk);
    const stage = String(JSON.parse(body).model);
    calls.push(stage);
    if (calls.length === 1) {
      await held;
      if (!response.destroyed) response.writeHead(401).end('isolated mock failure');
      return;
    }
    const text = stage === 'story'
      ? '<thinking>沿用玩家重新发送的行动。</thinking><正文>主角沿街查看周围环境，继续自己的行程。</正文><短期记忆>沿街查看环境。</短期记忆><变量规划>[]</变量规划>'
      : stage === 'variables' ? variableTextEnvelope('<命令>\nset worldClock = "2026-10-18T08:20:00+08:00"\n</命令>')
        : JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] });
    if (!response.destroyed) {
      response.setHeader('Content-Type', stage === 'story' ? 'text/event-stream' : 'application/json');
      response.end(stage === 'story'
        ? `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`
        : JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] }));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing mock API port');
  const baseUrl = `http://127.0.0.1:${address.port}/v1`;
  return { baseUrl, calls, release, async close() {
    release();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  } };
}

type MockApi = Awaited<ReturnType<typeof mockApi>>;
const test = base.extend<{ api: MockApi }>({
  api: async ({ baseURL }, use) => {
    // A real loopback response lets reloading tabs keep the browser's module cache.
    if (!baseURL) throw new Error('missing game base URL');
    const api = await mockApi(new URL(baseURL).origin);
    try { await use(api); } finally { await api.close(); }
  },
});
async function nextTurn(page: Page, api: MockApi, before: Awaited<ReturnType<typeof stored>>) {
  const { calls } = api;
  await closeDiagnostics(page);
  const input = page.locator('#player-input');
  await input.fill('停止后重新发送的行动');
  const [world] = await Promise.all([
    page.waitForResponse(response => response.url() === api.baseUrl + '/chat/completions' &&
      response.request().method() === 'POST' && response.request().postDataJSON().model === 'world'),
    page.getByRole('button', { name: '发送', exact: true }).click(),
  ]);
  expect(world.ok()).toBe(true);
  await expect.poll(async () => (await stored(page)).state.turnNumber).toBe(2);
  const committed = await stored(page);
  expect(committed.state.revision).toBe(before.state.revision + 1);
  expect(committed.state.journal).toHaveLength(before.state.journal.length + 1);
  expect(committed.draft).toMatchObject({ userInput: '', failures: [], baseSaveRevision: committed.state.revision });
  expect(calls).toEqual(['story', 'story', 'variables', 'world']);
  await loadGameReader(page, () => page.reload());
  expect(await stored(page)).toEqual(committed); expect(calls).toEqual(['story', 'story', 'variables', 'world']);
}

test('Web Locks：正常请求保护、真正失败后重发、下一回合及刷新', async ({ page, context, api: server }, info) => {
  await prepareLockLoss(context);
  await seed(page, server.baseUrl); const before = await stored(page), peer = await context.newPage();
  try {
    await page.locator('#player-input').fill('隔离的原行动'); await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect.poll(() => server.calls.length).toBe(1);
    expect(await page.evaluate(async () => (await navigator.locks.query()).held?.map(lock => lock.name))).toContain('heijin.turn:save-a');
    await loadGameReader(peer, () => peer.goto('/#game/save-a'));
    const result = await tryPeerBinding(peer, false);
    expect(result).toMatchObject({ code: 'STORY_BUSY', stateUnchanged: true, draftUnchanged: true });
    expect(server.calls).toEqual(['story']);
    // 请求已在执行时，两页同时失去 Web Locks API；仍必须在重绑前保守拒绝。
    await page.evaluate(() => Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined }));
    const unavailable = await tryPeerBinding(peer, true);
    expect(unavailable).toMatchObject({ code: 'concurrency_unavailable', stateUnchanged: true, draftUnchanged: true });
    expect(server.calls).toEqual(['story']);
    await writeFile(info.outputPath('inflight-no-lock-result.json'), JSON.stringify({ unavailable, calls: server.calls }, null, 2));
    await page.evaluate(() => Reflect.deleteProperty(navigator, 'locks'));
    server.release(); await expect.poll(async () => (await stored(page)).draft?.stageStatus.story).toBe('failed');
    await closeDiagnostics(page); await expect(page.locator('#player-input')).toHaveValue('隔离的原行动');
    expect((await stored(page)).state).toEqual(before.state);
    await nextTurn(page, server, before);
    await page.screenshot({ path: info.outputPath('rebound-next-turn.png') });
  } finally { server.release(); await peer.close(); }
});

for (const failed of [false, true]) {
  test(`两页均无 Web Locks：${failed ? 'failed' : 'pending'} 草稿不重绑、不请求，输入与正式状态保留`, async ({ page, context, api: server }, info) => {
    await prepareLockLoss(context);
    await seed(page, server.baseUrl, failed ? 'failed' : 'pending');
    const before = await stored(page), { calls } = server;
    const peer = await context.newPage();
    try {
      await loadGameReader(peer, () => peer.goto('/#game/save-a'));
      for (const tab of [page, peer]) {
        await expect(tab.getByTestId('story-reader')).toBeVisible();
        // The startup check now requires Web Locks. Exercise their loss in a loaded game.
        await removeWebLocks(tab);
      }
      for (const tab of [page, peer]) {
        const input = tab.locator('#player-input'); await input.fill('不应丢失的玩家编辑');
        await tab.getByRole('button', { name: '发送', exact: true }).click();
        await expect(tab.getByText(/当前浏览器无法使用 Web Locks/).filter({ visible: true }).first()).toBeVisible();
        await expect(input).toHaveValue('不应丢失的玩家编辑');
        await closeDiagnostics(tab);
        await expect(input).toBeInViewport({ ratio: 1 });
        await expect(tab.locator('#action-concurrency-error')).toBeVisible();
        const result = await tryPeerBinding(tab, true);
        expect(result).toMatchObject({ code: 'concurrency_unavailable', locksAvailable: false, stateUnchanged: true, draftUnchanged: true });
        // 手动 Story 与 Coordinator 也不能绕过绑定入口发出请求。
        const codes = await tab.evaluate(async () => {
          const paths = ['/src/services/storage/saveRepository.ts', '/src/workflows/storyStage.ts', '/src/workflows/turnCoordinator.ts',
            '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts', '/src/ui/settings/model.ts'];
          const [{ SaveRepository }, { StoryStage }, { TurnCoordinator }, { readAiConfig }, { CredentialVault }, { settingsKey }] = await Promise.all(paths.map(path => import(path)));
          const repo = await SaveRepository.open();
          try {
            const results = [];
            for (const runner of [new StoryStage(repo), new TurnCoordinator(repo)]) {
              try { await runner.generate({ draft: await repo.loadDraft('save-a'), config: readAiConfig(localStorage),
                settings: JSON.parse(localStorage.getItem(settingsKey)!), vault: new CredentialVault(sessionStorage, localStorage) }); results.push('sent'); }
              catch (error) { results.push((error as { code: string }).code); }
            }
            return results;
          } finally { repo.close(); }
        });
        expect(codes).toEqual(['concurrency_unavailable', 'concurrency_unavailable']);
        expect(await stored(tab)).toEqual(before);
      }
      expect(calls).toEqual([]);
      await page.screenshot({ path: info.outputPath('no-lock-input-preserved.png') });
      await loadGameReader(page, () => page.reload());
      expect(await stored(page)).toEqual(before); expect(calls).toEqual([]);
      await writeFile(info.outputPath('no-lock-result.json'), JSON.stringify({ failed, calls, stateAndDraftUnchanged: true }, null, 2));
    } finally { await peer.close(); }
  });
}

test('failed 草稿正在手动重试：有锁或缺锁的他页均不可重绑，取消后刷新可恢复', async ({ page, context, api: server }, info) => {
  await prepareLockLoss(context);
  await seed(page, server.baseUrl, 'failed');
  const before = await stored(page), peer = await context.newPage();
  try {
    await loadGameReader(peer, () => peer.goto('/#game/save-a'));
    await page.evaluate(async () => {
      const paths = ['/src/services/storage/saveRepository.ts', '/src/workflows/storyStage.ts', '/src/services/ai/configuration.ts',
        '/src/services/ai/credentials.ts', '/src/ui/settings/model.ts'];
      const [{ SaveRepository }, { StoryStage }, { readAiConfig }, { CredentialVault }, { settingsKey }] = await Promise.all(paths.map(path => import(path)));
      const repo = await SaveRepository.open(), runner = new StoryStage(repo);
      (window as unknown as { __pr158Cancel: () => void }).__pr158Cancel = () => { runner.cancel(); };
      void runner.generate({ draft: await repo.loadDraft('save-a'), config: readAiConfig(localStorage),
        settings: JSON.parse(localStorage.getItem(settingsKey)!), vault: new CredentialVault(sessionStorage, localStorage) })
        .catch(() => undefined).finally(() => repo.close());
    });
    await expect.poll(() => server.calls.length).toBe(1);
    expect(await holdsTurnLock(page)).toBe(true);
    expect((await stored(page)).draft?.stageStatus.story).toBe('failed');
    expect(await tryPeerBinding(peer, false)).toMatchObject({ code: 'STORY_BUSY', stateUnchanged: true, draftUnchanged: true });
    expect(await tryPeerBinding(peer, true)).toMatchObject({ code: 'concurrency_unavailable', stateUnchanged: true, draftUnchanged: true });
    expect(server.calls).toEqual(['story']); expect(await stored(page)).toEqual(before);
    await page.evaluate(() => (window as unknown as { __pr158Cancel: () => void }).__pr158Cancel());
    await expect.poll(() => holdsTurnLock(page)).toBe(false);
    server.release();
    await loadGameReader(peer, () => peer.reload());
    expect(server.calls).toEqual(['story']); expect(await stored(peer)).toEqual(before);
    await nextTurn(peer, server, before);
    await peer.screenshot({ path: info.outputPath('cancelled-retry-recovered.png') });
  } finally {
    await page.evaluate(() => (window as unknown as { __pr158Cancel?: () => void }).__pr158Cancel?.()).catch(() => undefined);
    server.release(); await peer.close();
  }
});

test('普通请求显式取消后刷新：不自动请求，可回填修改并进入下一回合', async ({ page, context, api: server }) => {
  await prepareLockLoss(context);
  await seed(page, server.baseUrl); const before = await stored(page);
  try {
    await page.locator('#player-input').fill('待取消的行动'); await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect.poll(() => server.calls.length).toBe(1);
    expect(await holdsTurnLock(page)).toBe(true);
    await openStageSwitches(page);
    await page.getByRole('button', { name: '取消自动执行', exact: true }).click();
    await expect.poll(() => holdsTurnLock(page)).toBe(false);
    server.release(); await loadGameReader(page, () => page.reload());
    expect(server.calls).toEqual(['story']); expect((await stored(page)).state).toEqual(before.state);
    await expect(page.locator('#player-input')).toHaveValue('待取消的行动');
    await nextTurn(page, server, before);
  } finally { server.release(); }
});
