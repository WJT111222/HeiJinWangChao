import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from './helpers/test';

// V15 digests of complete HTTP request bodies. The V14 comparison permits only SAVE_STATE.schemaVersion to change.
const exploration = {
  'huluhulu-120': '6facc45da3dd287bf890ca0cbc9a3ac089abbf57f96b233f6c7cff1ee4a02ef8',
  'meowssiah': '58b9149bb6d646b83bf7c1e30faf2aa4a37ae66a00b84743baf7d15405d42bab',
  'meowssiah-219': 'a3c1945f7be85780b1e9f811cd27174e3d8f16f0e91967257b8b0613e2b6ea28',
  'peinture-1118': '9ee960510bb7a126e0a8521141dae49103989078e4ab01db54d9dca1c6eb52e5',
  'peinture-1124': 'ce18b3823257f614057a98fc8d0905e24b320ca276acdecd2fab1b20950ba307',
  'peinture-1203': '11d66bff9f5aa291c87b175f4d28b58ce76df1e8dc98188d7a2b80a19facfad9',
};
const adventure: typeof exploration = {
  'huluhulu-120': 'df178cb467ce3e48b4bfd8f8f38a2e75c38090b099d53f90d765b5c0fe4b383e',
  'meowssiah': 'a2fafbe1e85a1329cd347f53a76df4a30418c311ee001a423f4960094dfea842',
  'meowssiah-219': '7d0007c5c8faeeb1b67041bc492668b1b35da52320e614f0ee508e01ad9caf6b',
  'peinture-1118': 'cdf4a135064c6b8465655aaa5f05f1b10a73b12365be062ffa2b97a2ea832824',
  'peinture-1124': 'aa52ce71f09797bb871d5e7f2949584939333359372fa1f6ed6fa8cda9804d46',
  'peinture-1203': '2a3b3a1bbb3e504e535291859c098a75f72e5c23fd5351906dfa536ee69d2560',
};
const cases = Object.entries({ exploration, adventure }).flatMap(([mode, hashes]) =>
  Object.entries(hashes).map(([preset, digest]) => ({ mode, preset, digest })));
for (const { mode, preset, digest } of cases) {
  test(mode + ' ' + preset + ' 正文出站请求保留原始字节', async ({ page }) => {
    const requests: Buffer[] = [];
    const upstream = createServer(async (req, res) => {
      res.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1:5174');
      res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] ?? '*');
      res.setHeader('Access-Control-Allow-Methods', 'OPTIONS, POST');
      if (req.method === 'OPTIONS') return void res.writeHead(204).end();
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      requests.push(Buffer.concat(chunks));
      res.writeHead(401, { 'Content-Type': 'application/json' }).end('{"error":{"message":"fixture complete"}}');
    });
    await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
    try {
      await page.clock.setFixedTime(new Date('2026-10-18T00:00:00Z'));
      await page.addInitScript(() => { Math.random = () => 0.42; });
      await page.goto('/');
      await page.evaluate(async selected => {
        const { savePresetSettings } = await import('/src/presets/settings.ts' as string);
        savePresetSettings({ enabled: true, selected, packages: {} });
        const { WorldbookLibrary } = await import('/src/services/storage/worldbookLibrary.ts' as string);
        const opened = await WorldbookLibrary.open();
        if (!opened.ok) throw Error(opened.code);
        try {
          const prefs = await opened.library.preferences();
          if (!(await opened.library.savePreferences({ ...prefs, contextTokens: 1000 })).ok)
            throw Error('无法设置世界书预算参考');
        } finally { opened.library.close(); }
      }, preset);
      await page.reload();
      const error = await page.evaluate(async ({ port, mode }) => {
        const { startAssistant } = await import('/src/presets/tavern/hostState.ts' as string);
        await startAssistant();
        // Each mounted preset script has its own realm. Fix its entropy before assembling this request.
        const realms = [window, ...Array.from(document.querySelectorAll<HTMLIFrameElement>('iframe[data-tavern-script]'),
          frame => frame.contentWindow as Window & typeof globalThis)];
        for (const realm of realms) {
          realm.Math.random = () => 0.42;
          let seed = 17;
          realm.Crypto.prototype.getRandomValues = <T extends ArrayBufferView | null>(buffer: T): T => {
            if (!buffer) throw new TypeError('expected buffer');
            const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
            for (let i = 0; i < bytes.length; i++) {
              seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
              bytes[i] = seed >>> 24;
            }
            return buffer;
          };
        }
        const [{ talentPromptInput }, { event }, { requestFixtureStage }, { defaultAiConfig, newChannel }, { CredentialVault }] =
          await Promise.all(['/src/tests/fixtures/talentPrompt.ts', '/src/tests/fixtures/game.ts', '/src/tests/fixtures/stageRequest.ts',
            '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts'].map(path => import(path)));
        const input = talentPromptInput('story', 'regular');
        input.state.journal[0].playerAction = 'PA_HISTORY_SENTINEL_2BEC\n曾经输入的历史行动';
        if (mode === 'adventure') input.state.playMode = { kind: 'adventure', cityWorldview: '学校和街区共享活动场地。' };
        const nearby = { ...event(), status: 'active', sourceTurnIds: [input.state.journal[0].turnId],
          locationId: input.state.protagonist.locationId, developmentPhase: '酝酿', revealVia: '路过看到' };
        input.state.events[nearby.id] = nearby;
        input.state.nearbyAssessment = { locationId: nearby.locationId, eventIds: [nearby.id] };
        const config = defaultAiConfig(), channel = newChannel('openai');
        channel.baseUrl = 'http://127.0.0.1:' + port + '/v1';
        channel.defaultModel = 'fixture-model';
        // The historical wire baseline uses a channel configured for 8192 output tokens.
        channel.parameters.maxOutputTokens = 8192;
        config.channels = [channel]; config.routes.story = { channelId: channel.id, modelId: '' };
        const vault = new CredentialVault(sessionStorage, localStorage);
        vault.set(channel.id, 'fixture-key');
        try { await requestFixtureStage(input, config, vault, { stream: false }); }
        catch (failure) { return String((failure as Error).message); }
      }, { port: (upstream.address() as AddressInfo).port, mode });
      expect(requests, error).toHaveLength(1);
      const body = requests[0].toString('utf8');
      expect(body).not.toMatch(/NEARBY_STORY_EVENTS|RECENT_STORY_INTENSITY|playerAction|PA_HISTORY_SENTINEL_2BEC/u);
      const version = /(\\*"SAVE_STATE\\*":\{\\*"schemaVersion\\*":)15\b/g;
      expect([...body.matchAll(version)]).toHaveLength(1);
      expect(createHash('sha256').update(requests[0]).digest('hex')).toBe(digest);
    } finally { upstream.closeAllConnections(); await new Promise<void>(resolve => upstream.close(() => resolve())); }
  });
}
