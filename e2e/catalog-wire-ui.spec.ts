import { inspectedContext } from '../src/services/ai/inspection';
import { test, expect } from './helpers/test';
import { inlineRecoveryNarrative } from '../src/tests/fixtures/storyRecovery';
import { describeTimeFormats, resolveCatalogRefs } from '../src/services/validation/catalogCompaction';

for (const mode of ['opening', 'regular'] as const) test(`${mode} 三阶段真实请求：World压缩目录在React检查器完整可读，其他阶段隔离且不写存档`, async ({ page }, info) => {
  const requests: { model: string; messages: { role: string; content: string }[] }[] = [];
  await page.route('https://**', route => route.abort());
  await page.route('**/mock-ai/**', async route => {
    const body = route.request().postDataJSON(); requests.push(body);
    const content = body.model === 'mock-story'
      ? `<正文>${inlineRecoveryNarrative}</正文><短期记忆>主角核对笔记。</短期记忆><变量规划>[]</变量规划><行动选项>继续核对\n看看周围\n留在原处</行动选项>`
      : body.model === 'mock-scene' ? '<thinking>确认没有新增变化。</thinking><说明></说明><命令></命令>'
        : JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] });
    await route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 42, completion_tokens: 7, total_tokens: 49 } } });
  });
  await page.goto('/');
  await page.evaluate(async mode => {
    const paths = ['/src/tests/fixtures/game.ts', '/src/services/storage/saveRepository.ts', '/src/domain/drafts.ts'];
    const [{ game }, { SaveRepository }, { createTurnDraft }] = await Promise.all(paths.map(path => import(path)));
    const repo = await SaveRepository.open();
    try {
      const fixture = await repo.create(game('format-tail-ui'));
      if (mode === 'regular') { fixture.turnNumber = 1; fixture.journal.push({turnId:'past-ui',revision:0,relatedActorRefs:[],story:{turnKind:'opening',narrative:'上一回合已核对笔记。',summary:'核对笔记',variableGuide:[]}}); }
      if (mode === 'regular') await new Promise<void>((resolve,reject)=>{
        const request=indexedDB.open('heijinwangchao');request.onerror=()=>reject(request.error);
        request.onsuccess=()=>{const db=request.result,tx=db.transaction('saves','readwrite');tx.objectStore('saves').put(fixture);tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>{db.close();reject(tx.error);};};
      });
      await repo.saveDraft(createTurnDraft(fixture.saveId, 0, 'format-ui-turn', mode, ''), null);
    }
    finally { repo.close(); }
  }, mode);
  await page.goto('/#game/format-tail-ui'); await expect(page.locator('.game-layout')).toBeVisible();
  const stateUnchanged = await page.evaluate(async mode => {
    const paths = ['/src/services/storage/saveRepository.ts','/src/services/ai/runtime.ts','/src/services/ai/configuration.ts','/src/services/ai/credentials.ts','/src/ui/settings/model.ts','/src/domain/drafts.ts','/src/services/worldbook/mainWorldview.ts'];
    const [{ SaveRepository }, { runStageRequest }, { newChannel, defaultAiConfig, saveAiConfig }, { CredentialVault }, { defaultSettings }, { rerollStory }, { loadMainWorldview }] = await Promise.all(paths.map(path => import(path)));
    const config = defaultAiConfig(), channel = newChannel(); channel.baseUrl = `${location.origin}/mock-ai/v1`; channel.defaultModel = 'mock-format-tail';
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'mock-story' };
    config.routes.variables = { mode: 'independent', channelId: channel.id, modelId: 'mock-scene' };
    config.routes.world = { mode: 'independent', channelId: channel.id, modelId: 'mock-world' };
    saveAiConfig(localStorage, config);
    const vault = new CredentialVault(sessionStorage, localStorage); vault.set(channel.id, 'fictional-wire-ui-key');
    const repo = await SaveRepository.open();
    try {
      const before = await repo.loadGame('format-tail-ui'), settings = defaultSettings();
      const input = { state: before.state, draft: before.draft, settings, mode, userInput: '', worldview: await loadMainWorldview() };
      const story = await runStageRequest({ ...input, stage: 'story' }, config, vault, { stream: false });
      input.draft = rerollStory(before.draft, story.result);
      await runStageRequest({ ...input, stage: 'variables' }, config, vault, { stream: false });
      await runStageRequest({ ...input, stage: 'world' }, config, vault, { stream: false });
      return JSON.stringify(await repo.loadGame('format-tail-ui')) === JSON.stringify(before);
    } finally { repo.close(); }
  }, mode);
  expect(stateUnchanged).toBe(true); expect(requests.map(request => request.model)).toEqual(['mock-story', 'mock-scene', 'mock-world']);
  for (const body of requests) {
    expect(body.messages.at(-1)).toMatchObject({ role: 'user', content: expect.stringContaining('【最终格式提醒】') });
    const context = body.messages.filter(message => /^<GAME_CONTEXT>\n[\s\S]*\n<\/GAME_CONTEXT>$/.test(message.content));
    expect(context).toHaveLength(1); expect(context[0].content).not.toContain('【最终格式提醒】');
    expect(JSON.stringify(body)).not.toContain('fictional-wire-ui-key');
  }
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '提示词管理', exact: true }).click();
  await page.getByRole('button', { name: '高级', exact: true }).click();
  await page.getByRole('combobox', { name: '回合模式', exact: true }).selectOption(mode);
  await page.getByRole('combobox', { name: '数据来源', exact: true }).selectOption('actual');
  for (const [index, stage] of ['story', 'variables', 'world'].entries()) {
    await page.getByRole('combobox', { name: '检查阶段', exact: true }).selectOption(stage);
    await page.getByRole('button', { name: '主动查看完整内部上下文', exact: true }).click();
    await page.getByRole('combobox', { name: '内部内容视图', exact: true }).selectOption('body');
    const raw = page.getByLabel('完整内部上下文', { exact: true });
    const shown = JSON.parse(await raw.innerText()); expect(shown).toEqual(requests[index]);
    const context = inspectedContext(shown.messages);
    expect(context).toBeDefined();
    if(stage === 'world') {
      const catalog = context?.COMMAND_CATALOG as { commandTypes: string[]; schema: { definitions: Record<string, unknown> } };
      const inline = await page.evaluate(async () => {
        const path = '/src/services/validation/commandCatalog.ts';
        return (await import(path)).inlineCommandCatalog('world');
      }) as { commandTypes: string[]; schema: { oneOf: unknown[] } };
      const types = inline.commandTypes.filter(type => mode === 'regular' || !['SchedulePhoneMessage', 'SeedTopic'].includes(type));
      const options = inline.schema.oneOf.filter((_, i) => types.includes(inline.commandTypes[i]));
      expect(catalog.commandTypes).toEqual(types);
      expect(Object.keys(catalog.schema.definitions).length).toBeGreaterThan(0);
      expect(JSON.stringify(catalog)).toContain('#/definitions/');
      expect(resolveCatalogRefs(catalog.schema)).toEqual(describeTimeFormats({ ...inline.schema, oneOf: options }));
    } else expect(context).not.toHaveProperty('COMMAND_CATALOG');
    await raw.evaluate(el => { el.scrollTop = el.scrollHeight; }); await raw.scrollIntoViewIfNeeded();
    await info.attach(`${info.project.name}-${mode}-${stage}-catalog-wire`, { body: await page.screenshot(), contentType: 'image/png' });
  }
});
