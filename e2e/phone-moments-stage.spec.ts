import { test, expect } from './helpers/test';

test('场外请求只调用一次，并且朋友圈仅在显式回合提交后写入 IndexedDB', async ({ page }) => {
  const requests: string[] = [];
  const modelText = JSON.stringify({
    worldCommands: [
      { type: 'PublishMoment', commandId: 'post', momentId: 'rain', npcId: 'npc-a',
        at: '2026-10-18T08:10:00+08:00', text: '雨后有晚霞。', evidence: '公开见闻' },
      { type: 'LikeMoment', commandId: 'like', momentId: 'rain', npcId: 'scene',
        at: '2026-10-18T08:10:00+08:00', evidence: '熟人看见动态' },
      { type: 'PublishMoment', commandId: 'no-number', momentId: 'hidden', npcId: 'scene',
        at: '2026-10-18T08:10:00+08:00', text: '不应保存。', evidence: '模拟无号码发布者' },
    ],
    eventCommands: [], taskCommands: [], visibleHooks: [], unresolved: [],
  });
  await page.route('https://moments-fixture.invalid/v1/chat/completions', async route => {
    requests.push(route.request().postData() ?? '');
    await route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { choices: [{ message: { content: modelText }, finish_reason: 'stop' }] },
    });
  });
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const [{ SaveRepository }, { defaultSettings }, { defaultAiConfig, newChannel }, { CredentialVault },
      { requestFixtureStage }, { completeDraft, submission }, { worldState }] = await Promise.all([
      '/src/services/storage/saveRepository.ts', '/src/ui/settings/model.ts', '/src/services/ai/configuration.ts',
      '/src/services/ai/credentials.ts', '/src/tests/fixtures/stageRequest.ts', '/src/tests/fixtures/turn.ts', '/src/tests/fixtures/world.ts',
    ].map(path => import(path)));
    const state = worldState();
    state.npc['npc-a'].phoneContact = { status: 'known' };
    const repo = await SaveRepository.open();
    try {
      await repo.create(state);
      const draft = await completeDraft(repo);
      const config = defaultAiConfig();
      const channel = { ...newChannel(), baseUrl: 'https://moments-fixture.invalid/v1', defaultModel: 'mock-world' };
      config.channels.push(channel);
      config.routes.story = { channelId: channel.id, modelId: '' };
      const vault = new CredentialVault(sessionStorage, localStorage);
      vault.set(channel.id, 'synthetic-credential');
      const { result } = await requestFixtureStage({
        stage: 'world', mode: 'opening', state, draft, settings: defaultSettings(), userInput: draft.userInput,
      }, config, vault, { stream: false });
      const stored = await repo.saveDraft({ ...draft, draftRevision: draft.draftRevision + 1,
        world: { ...draft.world, candidateRevision: draft.world.candidateRevision + 1, result } }, draft.draftRevision);
      const candidate = await repo.loadGame(state.saveId);
      const committed = await repo.commitTurn(submission(stored, ''));
      const reloaded = await repo.load(state.saveId);
      return {
        skipped: candidate.draft?.world?.result.settlement?.skipped ?? [],
        before: [candidate.state.revision, candidate.state.phone.moments ?? []],
        committed: committed.state.revision, after: reloaded.phone.moments,
      };
    } finally { repo.close(); }
  });
  expect(requests).toHaveLength(1);
  expect(requests[0]).toContain('PHONE_MOMENTS');
  expect(requests[0]).toContain('PublishMoment');
  expect(result.before).toEqual([0, []]);
  expect(result.skipped).toMatchObject([{ groupIndex: 2, reason: 'permission' }]);
  expect(result.committed).toBe(1);
  expect(result.after).toMatchObject([{ id: 'rain', text: '雨后有晚霞。', npcLikes: ['scene'] }]);
});
