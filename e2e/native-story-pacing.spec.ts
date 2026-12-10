import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from './helpers/test';

// Digests of complete HTTP request bodies from main after PR #338 (682fd795).
const exploration = {
  'huluhulu-120': 'ab03101106f323b67e40c8a2bb73126f56ee86e33f9129e3e6629f54a13521d2',
  'meowssiah': 'edfc0f4d96ef369e150393d2c619096aca526bebed30a900c0d3fa8c57524e3b',
  'meowssiah-219': 'af0fe22dea9c33e874eab60e8a43de89b90de20e4afa24b1b030335582dc9130',
  'peinture-1118': '49e0ccb75f9bb8731846849fdb85fd3ad47c68d35e1dae1742cebaf376e1f435',
  'peinture-1124': '35a21f25ec4fc5cf5694bb141ff20c005afe718f019f83b5b10a272cffa21610',
  'peinture-1203': '8fa18efc911d06d426194c074fad2b9182dad983e0e318636d1f330a1e5ec59a',
};
const adventure: typeof exploration = {
  'huluhulu-120': '369ec49fcaff21182e636cfecd8e59831a4144df7c61ad3695a6ffaa785cdc25',
  'meowssiah': '4a6eac900e9b4b3446e59ecc6a1058a9789ce370f52ce9c6611876e20ba157d1',
  'meowssiah-219': '470914225b8edce849615a92b9b0674daed7bdc1e3fe69b020fe01a20591c20f',
  'peinture-1118': '3dd8f3c33f783c2125b50997b006434a7776ac59185db1403ae2b8fec73c5eac',
  'peinture-1124': 'ac8859eefc8d57afe9b6543b1d95351f14c7fc55506c061cf0c9bb22662087c4',
  'peinture-1203': 'bad791baf94ed81b36ad082ccf43c0eeda1540c15436f27c805994b6c02d47bd',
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
      const body = requests[0];
      expect(body.toString()).not.toMatch(/NEARBY_STORY_EVENTS|RECENT_STORY_INTENSITY/u);
      expect(createHash('sha256').update(body).digest('hex')).toBe(digest);
    } finally { upstream.closeAllConnections(); await new Promise<void>(resolve => upstream.close(() => resolve())); }
  });
}
