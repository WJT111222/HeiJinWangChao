import { expect, test } from './helpers/test';

for (const preset of ['peinture-1118', 'peinture-1124', 'meowssiah']) {
  test(preset + ' 文学处理器保留当前存档的系统开局与正文资料', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(async selected => {
      const { savePresetSettings } = await import('/src/presets/settings.ts' as string);
      savePresetSettings({ enabled: true, selected, packages: {} });
    }, preset);
    await page.reload();
    const results = await page.evaluate(async () => {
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
      savePromptOverrides({ 'system_flow.opening': rules.opening, 'system_flow.story': rules.regular });
      const receipts = [];
      for (const mode of ['opening', 'regular'] as const) {
        const input = talentPromptInput('story', mode);
        const system = initializeSystem(createSystemConfig('faction'));
        system.personality = '晴日账房先生';
        input.state.system = system;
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
          toolNames: wire.tools?.map(tool => tool.function.name) ?? [] });
      }
      return receipts;
    });
    for (const result of results) {
      expect(result).toMatchObject({ calls: 1, hasName: true, hasPersonality: true, hasRule: true });
      expect(result.toolNames).toContain(preset === 'meowssiah' ? 'soliumbra_reply' : 'actual_content');
    }
  });
}
