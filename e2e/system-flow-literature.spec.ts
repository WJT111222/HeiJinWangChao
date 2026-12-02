import { expect, test } from './helpers/test';

const samples = [
  ...['peinture-1118', 'peinture-1124', 'meowssiah'].map(preset => ({ preset, template: 'faction' })),
  { preset: 'peinture-1118', template: 'clown' }, { preset: 'peinture-1124', template: 'red' },
  { preset: 'meowssiah', template: 'doll' }, { preset: 'meowssiah', template: 'custom' },
];
for (const { preset, template } of samples) {
  test(preset + ' ' + template + ' 文学处理器保留当前存档的系统开局与正文资料', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(async selected => {
      const { savePresetSettings } = await import('/src/presets/settings.ts' as string);
      savePresetSettings({ enabled: true, selected, packages: {} });
    }, preset);
    await page.reload();
    const results = await page.evaluate(async template => {
      const [{ talentPromptInput }, { createSystemConfig, initializeSystem }, { defaultAiConfig, newChannel },
        { CredentialVault }, { runStageRequest }, { AiClient }, { savePromptOverrides }] = await Promise.all([
        '/src/tests/fixtures/talentPrompt.ts', '/src/domain/systemFlow/templates.ts', '/src/services/ai/configuration.ts',
        '/src/services/ai/credentials.ts', '/src/services/ai/runtime.ts', '/src/services/ai/client.ts', '/src/prompts/overrides.ts',
      ].map(path => import(path)));
      const { startAssistant } = await import('/src/presets/tavern/hostState.ts' as string);
      await startAssistant();
      const channel = { ...newChannel('openai'), baseUrl: 'https://system-fixture.invalid/v1', defaultModel: 'fixture' };
      const config = defaultAiConfig(); config.channels = [channel];
      config.routes.story = { channelId: channel.id, modelId: 'fixture' };
      const vault = new CredentialVault(localStorage, sessionStorage);
      vault.set(channel.id, 'fixture-credential');
      const rules = { opening: '在开局使用自定义系统措辞', regular: '本回合保留自定义系统措辞' };
      const hasTemplateRule = ['clown', 'red', 'doll'].includes(template);
      const templateText = '当前模板在实际正文请求中的自定义规则';
      savePromptOverrides({ 'system_flow.opening': rules.opening, 'system_flow.story': rules.regular,
        ...(hasTemplateRule ? { ['system_flow.' + template]: templateText } : {}) });
      const receipts = [];
      for (const mode of ['opening', 'regular'] as const) {
        const input = talentPromptInput('story', mode);
        const system = initializeSystem(createSystemConfig(template));
        system.personality = '晴日账房先生';
        input.state.system = system;
        if (template === 'doll') {
          const { initializeSystemDoll } = await import('/src/domain/systemFlow/doll.ts' as string);
          initializeSystemDoll(input.state);
        }
        const wires: { messages: { content: string }[]; tools?: { function: { name: string } }[] }[] = [];
        const client = new AiClient(async (_url: string, request: RequestInit) => {
          wires.push(JSON.parse(String(request.body)));
          return Response.json({}, { status: 400 });
        });
        await runStageRequest(input, config, vault, { stream: false }, client).catch((error: unknown) => {
          if (wires.length === 0) throw error;
        });
        const wire = wires[0];
        receipts.push({ mode, calls: wires.length, hasName: JSON.stringify(wire).includes(system.name),
          hasPersonality: JSON.stringify(wire).includes(system.personality), hasRule: JSON.stringify(wire).includes(rules[mode]),
          hasTemplateRule: JSON.stringify(wire).includes(templateText),
          toolNames: wire.tools?.map(tool => tool.function.name) ?? [] });
      }
      return receipts;
    }, template);
    for (const result of results) {
      expect(result).toMatchObject({ calls: 1, hasName: true, hasPersonality: true, hasRule: true });
      expect(result.hasTemplateRule).toBe(['clown', 'red', 'doll'].includes(template));
      expect(result.toolNames).toContain(preset === 'meowssiah' ? 'soliumbra_reply' : 'actual_content');
    }
  });
}
