import { expect } from './helpers/test';
import { modelBase, test } from './helpers/relay-https';
import type { Page } from '@playwright/test';
import { openChannel, saveAi } from './helpers/aiSettings';
import { openSettings, openWorkflowDiagnostics } from './helpers/gameLayout';
import { variableTextEnvelope } from '../src/tests/fixtures/variableReply';

for (const automatic of [false, true]) {
  for (const mode of ['ok', 'preflight', 'opaque', 'disconnect'] as const) {
    test(`真实供应商 POST：${mode}，扩展自动重试 ${automatic ? '开' : '关'}`, async ({ page, network }, info) => {
      network.mode = mode;
      await page.goto(network.origin);
      const marker = `synthetic-${mode}-${info.project.name}-${automatic}`;
      network.actions++;
      const result = await page.evaluate(async ({ modelBase, automatic, marker }) => {
        const [client, config, snapshots, credentials, preferences, retry, errors] = await Promise.all([
          '/src/services/ai/client.ts', '/src/services/ai/configuration.ts', '/src/services/ai/snapshot.ts',
          '/src/services/ai/credentials.ts', '/src/ui/settings/model.ts', '/src/workflows/stageRetry.ts',
          '/src/services/ai/errors.ts',
        ].map(path => import(path)));
        const channel = { ...config.newChannel(), baseUrl: modelBase, defaultModel: 'mock' };
        const vault = new credentials.CredentialVault(sessionStorage, localStorage);
        vault.set(channel.id, 'synthetic-relay-proof');
        const snapshot = snapshots.channelSnapshot(channel, vault, 'mock', 'story');
        const settings = preferences.defaultSettings();
        settings.runtime.failureAutoRetry = automatic;
        const signal = new AbortController().signal;
        let retries = 0;
        try {
          const reply = await retry.executeWithAutoRetry({ settings, signal,
            run: () => new client.AiClient().generate(snapshot, [{ role: 'user', content: marker }], { signal }),
            onFailure() {}, onRetry() { retries++; },
          });
          return { text: reply.text, retries };
        } catch (error) { return { failure: errors.safeAiError(error), retries }; }
      }, { modelBase, automatic, marker });
      const evidence = {
        marker, mode, automatic, project: info.project.name, actions: network.actions,
        directAttempts: network.directAttempts, preflight: network.options, relayPosts: network.relayPosts,
        forwarded: network.forwards, relayStatus: network.relayStatus, supplier: network.posts, result,
      };
      await info.attach('real-post-count', { contentType: 'application/json', body: JSON.stringify(evidence) });
      console.log('RELAY_DELIVERY ' + JSON.stringify(evidence));
      expect(network.directAttempts).toBe(1);
      expect(network.options).toEqual([mode === 'preflight' ? 403 : 204]);
      expect(network.posts.map(post => post.route)).toEqual(mode === 'preflight' ? [] : ['direct']);
      expect(network.relayPosts).toBe(0);
      expect(network.forwards).toBe(0);
      expect(result.retries).toBe(0);
      if (mode === 'ok') expect(result).toMatchObject({ text: '合成回复' });
      else expect(result).toMatchObject({ failure: { code: 'network' } });
    });
  }
}

async function readGame(page: Page) {
  return page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try {
      const { records } = await repo.exportRaw('save-a');
      return { state: records.saves[0].value, draft: records.drafts[0]?.value, receipts: records.turnReceipts };
    } finally { repo.close(); }
  });
}

async function seedGame(page: Page, origin: string) {
  await page.goto(origin);
  await page.evaluate(async modelBase => {
    const [{ SaveRepository }, { worldState }, { completeDraft }, preferences, config, keys] = await Promise.all([
      '/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts', '/src/tests/fixtures/turn.ts',
      '/src/ui/settings/model.ts', '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts',
    ].map(path => import(path)));
    const settings = preferences.defaultSettings();
    settings.prompts.minNarrativeChars = 5;
    settings.prompts.actionOptions = false;
    settings.runtime.streamStory = true;
    settings.runtime.useEntityStage = true;
    settings.runtime.failureAutoRetry = true;
    for (const entry of Object.values(settings.memory.summaries) as { automatic: boolean }[]) entry.automatic = false;
    localStorage.setItem(preferences.settingsKey, JSON.stringify(settings));
    const ai = config.defaultAiConfig(), channel = { ...config.newChannel(), name: '合成传输渠道', baseUrl: modelBase, defaultModel: 'story' };
    ai.channels = [channel];
    ai.routes.story = { channelId: channel.id, modelId: 'story' };
    for (const stage of ['entities', 'variables', 'world']) ai.routes[stage] = { mode: 'independent', channelId: channel.id, modelId: stage };
    config.saveAiConfig(localStorage, ai);
    new keys.CredentialVault(sessionStorage, localStorage).set(channel.id, 'synthetic-only-key', true);
    const repo = await SaveRepository.open();
    try {
      await repo.create(worldState());
      await repo.commitTurn({ draft: await completeDraft(repo), nextAction: '', useEntityStage: true, useVariableStage: true, useWorldStage: true });
    } finally { repo.close(); }
  }, modelBase);
  // Force a single document navigation after seeding. Navigating by hash and
  // immediately reloading aborts the lazy GameScreen module imports in Vite.
  await page.goto(origin + '/?relay-test=1#game/save-a');
  await expect(page.getByTestId('story-reader')).toBeVisible();
  return readGame(page);
}

const narrative = '主角沿江观察来往车辆，随后到路边等候。';
for (const mode of ['direct', 'explicit-relay', 'automatic-relay', 'resume', 'cancel'] as const) {
  test(`实际回合与供应商 POST：${mode}`, async ({ page, context, network, isMobile }, info) => {
    const before = await seedGame(page, network.origin);
    async function selectRelay() {
      await openSettings(page);
      const settings = page.getByRole('dialog', { name: '设置', exact: true });
      await openChannel(settings, '合成传输渠道');
      await settings.getByLabel('通过本站中转发送生成请求', { exact: true }).check();
      await expect(settings.getByRole('button', { name: '保存 AI 配置', exact: true })).toBeEnabled();
      await saveAi(settings);
      await settings.getByRole('button', { name: '关闭资料界面', exact: true }).click();
    }
    if (mode === 'explicit-relay') await selectRelay();
    if (mode === 'automatic-relay') { network.mode = 'opaque'; network.modelListAllowsCors = false; }
    if (mode === 'resume') { network.mode = 'opaque'; network.failModel = 'variables'; }
    if (mode === 'cancel') network.mode = 'hold';
    network.reply = body => {
      let content: string;
      if (body.model === 'story') content = `<thinking>检查连续性。</thinking><正文>${narrative}</正文><短期记忆>在路边等候。</短期记忆><变量规划>[]</变量规划>`;
      else if (body.model === 'entities') content = '<接触者>[]</接触者>' + variableTextEnvelope('<命令></命令>');
      else if (body.model === 'variables') {
        const game = body.messages.find(message => message.content.startsWith('<GAME_CONTEXT>\n'))!;
        const start = JSON.parse(game.content.slice('<GAME_CONTEXT>\n'.length, -'\n</GAME_CONTEXT>'.length)).SAVE_STATE.worldClock;
        content = variableTextEnvelope(`<命令>\nset worldClock = "${new Date(Date.parse(start) + 60000).toISOString()}"\n</命令>`);
      } else content = JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] });
      return body.stream ? {
        contentType: 'text/event-stream',
        body: 'data: ' + JSON.stringify({ choices: [{ delta: { content, reasoning_content: '合成公开推理' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n',
      } : { contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }) };
    };

    let failed: Awaited<ReturnType<typeof readGame>> | undefined;
    await page.locator('#player-input').fill(`合成-${mode}-沿江观察`);
    network.actions++;
    await page.getByRole('button', { name: '发送', exact: true }).click();
    const action = page.locator('.composer-workflow-action');
    if (mode === 'automatic-relay') {
      await expect(page.getByText('此渠道不允许网页直连，已自动改为通过本站中转，可在渠道设置中修改。', { exact: true })).toBeVisible();
    }
    if (mode === 'cancel') {
      await expect.poll(() => network.posts.map(post => post.model)).toEqual(['story']);
      await expect(action).toHaveAttribute('data-kind', 'cancel');
      await action.click();
      await expect(action).toHaveAttribute('data-kind', 'continue');
      const cancelled = await readGame(page);
      expect(cancelled.state).toEqual(before.state);
      expect(cancelled.receipts).toEqual(before.receipts);
      expect(cancelled.draft.story).toBeUndefined();
      expect(network.posts.map(post => post.route)).toEqual(['direct']);
      expect(network.relayPosts).toBe(0);
      expect(network.forwards).toBe(0);
      console.log('RELAY_TURN ' + JSON.stringify({ mode, project: info.project.name, actions: network.actions,
        directAttempts: network.directAttempts, preflight: network.options, relayPosts: network.relayPosts,
        supplier: network.posts.map(({ route, model, sha256, status }) => ({ route, model, sha256, status })),
        turn: [before.state.turnNumber, cancelled.state.turnNumber], receipts: [before.receipts.length, cancelled.receipts.length] }));
      return;
    }
    if (mode === 'resume') {
      await expect.poll(async () => (await readGame(page)).draft.stageStatus.variables).toBe('failed');
      failed = await readGame(page);
      expect(failed.state).toEqual(before.state);
      expect(failed.receipts).toEqual(before.receipts);
      expect(failed.draft.story.narrative).toBe(narrative);
      expect(failed.draft.entities).toBeDefined();
      expect(failed.draft.variables).toBeUndefined();
      expect(failed.draft.world).toBeUndefined();
      expect(failed.draft.failures.at(-1)).toMatchObject({ stage: 'variables', errorCode: 'network' });
      const details = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: '重试与变更详情', exact: true }) });
      if (!isMobile) await openWorkflowDiagnostics(page);
      const log = (isMobile ? details : page).getByTestId('runtime-log');
      await expect(log).toContainText('服务商可能已受理或计费');
      await expect(log).toContainText('未再自动重试：不符合自动重试条件');
      if (isMobile) await details.getByRole('button', { name: '关闭资料界面', exact: true }).click();
      expect(network.posts.map(post => [post.route, post.model])).toEqual([['direct', 'story'], ['direct', 'entities'], ['direct', 'variables']]);
      expect(network.relayPosts).toBe(0);
      await page.reload();
      await expect(action).toHaveAttribute('data-kind', 'continue');
      const anotherTab = await context.newPage();
      await anotherTab.goto(network.origin + '/#game/save-a');
      await expect(anotherTab.locator('.composer-workflow-action')).toHaveAttribute('data-kind', 'continue');
      await anotherTab.close();
      expect(await readGame(page)).toEqual(failed);
      expect(network.posts).toHaveLength(3);

      await selectRelay();
      expect(network.posts).toHaveLength(3);
      network.mode = 'ok';
      network.actions++;
      await action.click();
    }

    await expect.poll(async () => (await readGame(page)).state.turnNumber).toBe(before.state.turnNumber + 1);
    const after = await readGame(page);
    expect(after.state.journal.at(-1).story.narrative).toBe(narrative);
    expect(after.receipts).toHaveLength(before.receipts.length + 1);
    const expected = mode === 'resume'
      ? [['direct', 'story'], ['direct', 'entities'], ['direct', 'variables'], ['relay', 'variables'], ['relay', 'world']]
      : ['story', 'entities', 'variables', 'world'].map(stage => [mode === 'direct' ? 'direct' : 'relay', stage]);
    expect(network.posts.map(post => [post.route, post.model])).toEqual(expected);
    expect(network.relayPosts).toBe(expected.filter(([route]) => route === 'relay').length);
    expect(network.forwards).toBe(network.relayPosts);
    if (mode === 'automatic-relay') {
      expect(network.directAttempts).toBe(0);
      expect(network.modelGets).toEqual([{ status: 200, hasAuthorization: true, precedingPosts: 0 }]);
    }
    await page.reload();
    await expect(action).toHaveAttribute('data-kind', 'idle');
    expect(await readGame(page)).toEqual(after);
    if (mode === 'automatic-relay') {
      const route = await page.evaluate(async () => {
        const { readAiConfig } = await import('/src/services/ai/configuration.ts' as string);
        return readAiConfig(localStorage).channels[0]?.generationRoute;
      });
      expect(route).toBe('relay');
    }
    expect(network.posts).toHaveLength(expected.length);
    const evidence = { mode, project: info.project.name, actions: network.actions, directAttempts: network.directAttempts,
      modelGets: network.modelGets, preflight: network.options, relayPosts: network.relayPosts, forwarded: network.forwards, relayStatus: network.relayStatus,
      supplier: network.posts.map(({ route, model, sha256, status }) => ({ route, model, sha256, status })),
      turn: [before.state.turnNumber, after.state.turnNumber], receipts: [before.receipts.length, after.receipts.length],
      failedReceipts: failed?.receipts.length, keptStory: failed?.draft.story.narrative };
    console.log('RELAY_TURN ' + JSON.stringify(evidence));
    await info.attach('real-turn-post-count', { contentType: 'application/json', body: JSON.stringify(evidence) });
  });
}
