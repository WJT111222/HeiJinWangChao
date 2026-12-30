import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from './helpers/test';

const deliveries = [
  null, 'heijin-native-story-delivery', 'peinture-1118', 'peinture-1124', 'peinture-1203', 'peinture-1228',
  'huluhulu-120', 'huluhulu-125', 'meowssiah', 'meowssiah-219', 'creation-corridor-086', 'creation-corridor-091-3',
] as const;

const cases = deliveries.flatMap(preset => [0, 1, 3].map(count => ({ preset, count })));
for (const { preset, count } of cases) {
  test(`${preset ?? '默认原生正文'}实际出站保留${count}名初始同伴的请求结构`, async ({ page }) => {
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
      const { expected, failure } = await page.evaluate(async ({ port, count }) => {
        const [{ startAssistant }, { initialCompanionCreation, legacySingleCompanionCreation }, { buildCreationState }, { defaultSettings },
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
        const form = count === 1 ? legacySingleCompanionCreation() : initialCompanionCreation(count);
        const state = buildCreationState(form, settings);
        const userInput = '从档案馆开始，本幕独自查阅旧报。';
        const draft = createTurnDraft(state.saveId, state.revision, 'opening', 'opening', userInput);
        const expected = companionProfiles(state);
        try {
          await requestFixtureStage({ stage: 'story', mode: 'opening', state, settings, draft, userInput }, config, vault, { stream: false });
          return { expected };
        } catch (error) {
          return { expected, failure: String(error) };
        }
      }, { port: (upstream.address() as AddressInfo).port, count });
      expect(requests, failure).toHaveLength(1);
      const { model, messages, tools } = JSON.parse(requests[0]) as {
        model: string; messages: { content: string }[];
        tools?: { function: { name: string; description?: string } }[];
      };
      expect(model).toBe('companion-browser-mock');
      const reference = tools?.find(tool => tool.function.name === 'wave_context_reference')?.function.description;
      const records = reference ? JSON.parse(reference.slice(reference.lastIndexOf('\n') + 1)) as typeof messages : [];
      const wire = [...messages, ...records].map(message => message.content).join('\n');
      const encoding = (json: string) => preset === 'meowssiah-219' ? JSON.stringify(json).slice(1, -1) : json;
      expect(wire).toContain(encoding('"schemaVersion":16'));
      if (count > 1) {
        expect(wire).toContain(encoding('"companions":' + JSON.stringify(expected)));
        expect(wire).toContain('根据玩家设定与剧情安排各自是否在本幕出场');
      } else {
        expect(wire).not.toContain(encoding('"companions":'));
        if (count === 1) expect(wire).toContain(encoding('"companion":' + JSON.stringify(expected[0])));
        else expect(wire).not.toContain(encoding('"companion":'));
      }
      expect(wire).not.toContain('initialCompanionProfiles');
    } finally {
      upstream.closeAllConnections();
      await new Promise<void>(resolve => upstream.close(() => resolve()));
    }
  });
}
