import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from './helpers/test';

const deliveries = [
  null, 'heijin-native-story-delivery', 'peinture-1118', 'peinture-1124', 'peinture-1203',
  'huluhulu-120', 'meowssiah', 'meowssiah-219', 'creation-corridor-086',
] as const;

for (const preset of deliveries) {
  test(`${preset ?? '默认原生正文'}实际出站包含各自绑定的初始同伴`, async ({ page }) => {
    const requests: string[] = [];
    const upstream = createServer(async (request, response) => {
      response.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1:5174');
      response.setHeader('Access-Control-Allow-Headers', request.headers['access-control-request-headers'] ?? '*');
      response.setHeader('Access-Control-Allow-Methods', 'OPTIONS, POST');
      if (request.method === 'OPTIONS') { response.writeHead(204).end(); return; }
      if (request.method !== 'POST') { response.writeHead(405).end(); return; }
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      requests.push(Buffer.concat(chunks).toString('utf8'));
      response.writeHead(401, { 'Content-Type': 'application/json' }).end('{"error":{"message":"fixture complete"}}');
    });
    await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
    try {
      await page.goto('/');
      await page.evaluate(async selected => {
        const { enableNativeDelivery, nativeDeliveryId, savePresetSettings } = await import('/src/presets/settings.ts' as string);
        const literary = selected !== nativeDeliveryId ? selected : null;
        const settings = { enabled: Boolean(literary), selected: literary, packages: {} };
        if (selected === nativeDeliveryId) enableNativeDelivery(settings);
        savePresetSettings(settings);
      }, preset);
      await page.reload();
      const { expected, failure } = await page.evaluate(async port => {
        const [{ startAssistant }, { initialCompanionCreation }, { buildCreationState }, { defaultSettings },
          { createTurnDraft }, { companionProfiles }, { requestFixtureStage }, { defaultAiConfig, newChannel }, { CredentialVault }] =
          await Promise.all([
            '/src/presets/tavern/hostState.ts', '/src/tests/fixtures/initialCompanions.ts', '/src/ui/creation/model.ts',
            '/src/ui/settings/model.ts', '/src/domain/drafts.ts', '/src/services/local/companionProfile.ts',
            '/src/tests/fixtures/stageRequest.ts', '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts',
          ].map(path => import(path)));
        await startAssistant();
        const settings = defaultSettings(), config = defaultAiConfig(), channel = newChannel('openai');
        channel.baseUrl = 'http://127.0.0.1:' + port + '/v1';
        config.channels = [channel];
        config.routes.story = { channelId: channel.id, modelId: 'companion-browser-mock' };
        const vault = new CredentialVault(sessionStorage, localStorage);
        vault.set(channel.id, 'synthetic-companion-key');
        const state = buildCreationState(initialCompanionCreation(3), settings);
        const userInput = '从档案馆开始，本幕独自查阅旧报。';
        const draft = createTurnDraft(state.saveId, state.revision, 'opening', 'opening', userInput);
        const expected = JSON.stringify(companionProfiles(state));
        try {
          await requestFixtureStage({ stage: 'story', mode: 'opening', state, settings, draft, userInput }, config, vault, { stream: false });
          return { expected };
        } catch (error) {
          return { expected, failure: String(error) };
        }
      }, (upstream.address() as AddressInfo).port);
      expect(requests, failure).toHaveLength(1);
      const { model, messages, tools } = JSON.parse(requests[0]) as {
        model: string; messages: { content: string }[];
        tools?: { function: { name: string; description?: string } }[];
      };
      expect(model).toBe('companion-browser-mock');
      const reference = tools?.find(tool => tool.function.name === 'wave_context_reference')?.function.description;
      const records = reference ? JSON.parse(reference.slice(reference.lastIndexOf('\n') + 1)) as typeof messages : [];
      const wire = [...messages, ...records].map(message => message.content).join('\n');
      const profiles = '"companions":' + expected;
      expect(wire).toContain(preset === 'meowssiah-219' ? JSON.stringify(profiles).slice(1, -1) : profiles);
      expect(wire).toContain('根据玩家设定与剧情安排各自是否在本幕出场');
      expect(wire).not.toContain('initialCompanionProfiles');
    } finally {
      upstream.closeAllConnections();
      await new Promise<void>(resolve => upstream.close(() => resolve()));
    }
  });
}
