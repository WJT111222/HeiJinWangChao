import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from './helpers/test';
import localTimeChanges from './fixtures/local-time-wire-changes.json' with { type: 'json' };

// #414 V15 source bodies. Verify the approved V16 differences and all remaining bytes.
const exploration = {
  'huluhulu-120': '6f4ec161edfa52a271da758c0307749f02423cd847a906585f403558195bbc41',
  'meowssiah': 'edc0732f26a1689c01f3c88d78ed5b17e00b56df0b3f938cec0e9b4cbaa9b1eb',
  'meowssiah-219': '70eebdf6d1644d32266db957c9665ebaba0527b0230eaf7d7dc5abdee84c989a',
  'peinture-1118': '10f19fd82af1efec5389cea88bf7ee590eaf46081f1a2c74f9efd044753e0610',
  'peinture-1124': 'f842c42de22ad6d93f9a461267c88fb787e60c8acbc64f68a8f24ba59da92dd0',
  'peinture-1203': 'f78fecdcd442230768fb70f1070393dddbc50d3c8962c364f8fbff4058509c38',
};
const adventure: typeof exploration = {
  'huluhulu-120': '5c880a3cbfaf8b3c6405b1d24290eb020c303c02aa6fe959ce8884e560e43f8f',
  'meowssiah': '0a4058a350658a7b4ed68bbebfdb3c547776dca819feb33d6749d5fcdd56fb2f',
  'meowssiah-219': '31ca18276fb167e6e2e4d1b527d62c797301d6dec24132e06820ffb73069d13e',
  'peinture-1118': '8844e39232c9080339ec75ea39309c5ee8b7f195a35a56d846ded681b566965c',
  'peinture-1124': 'c3821cd64c10dcb732229b8a62389cd3dc719e2e138c7319602edfe25250ef21',
  'peinture-1203': 'de32bd42a08e64244569a68eb5ed7a1076549018d9f6a87fbf2d260b81a4c068',
};
// Pin the readable 1203 request here. Shield output has its own browser tests.
const peinture1203 = {
  exploration:'1539927bd9a82fae352a244c0943efee68ff3ecb9308c742095085126e85c9d7',
  adventure:'8bbb2cfcc5442da8e15be912b086d935de2c04b6b9babcbb9a9e80306da578d7',
} as const;
const economyPolicy = '经济叙事尊重玩家设定与市场原币。先区分报价、折合查询、约定和实际成交；资产当地估值与实际付款可用不同币种。地点、行情或口头估价不改变持有的货币和资产。';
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
        const { editShieldMode } = await import('/src/presets/wave1203/settings.ts' as string);
        const packages = selected === 'peinture-1203'
          ? { [selected]: editShieldMode({ version:'1203-heijin.1', entries:{}, scripts:{} }, 'off') } : {};
        savePresetSettings({ enabled: true, selected, packages });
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
      expect(body).toContain('单恋或长期停滞');
      expect(body).toContain('一见钟情和重大突破');
      expect(body).not.toMatch(/NEARBY_STORY_EVENTS|RECENT_STORY_INTENSITY|playerAction|PA_HISTORY_SENTINEL_2BEC/u);
      const snapshots = [...body.matchAll(/(\\*")SAVE_STATE\1:\{\1schemaVersion\1:16\b/g)];
      expect(snapshots).toHaveLength(1);
      // Some presets nest the JSON in a second string. Verify the projection in either representation.
      const q = snapshots[0][1];
      const preference = `,${q}haremGenderPreference${q}:${q}female${q}`;
      expect(body.match(/haremGenderPreference/g)).toHaveLength(1);
      expect(body).toContain(`${q}tasks${q}:{}${preference},${q}timeline${q}:[]`);
      const encode = (data: object) => JSON.stringify(data).replaceAll('"', () => q);
      const rows = { incomes:{}, debts:{}, properties:{}, vehicles:{}, otherAssets:{} };
      const oldEconomy = encode({ cash:10000, onlineBalance:20000, ...rows });
      const economy = encode({ balances:{ CNY:{ cash:10000, onlineBalance:20000 } }, ...rows,
        currencies:{ CNY:{ name:'人民币', precision:2 } } });
      expect(body.split(economy)).toHaveLength(2);
      expect(body.split(economyPolicy)).toHaveLength(2);
      const policyOffset = body.indexOf(economyPolicy);
      const policySeparator = /(?:\\+n){2}$/u.exec(body.slice(0, policyOffset));
      expect(policySeparator).not.toBeNull();
      // The fixture is a legacy save with a Z clock and no named zone. The scenario
      // must now show the same instant on its +08 clock. Reconstruct exactly that
      // one field for the original hashes, including the nested tool payloads.
      const local = '2026-10-18T08:01:00+08:00';
      const original = '2026-10-18T00:01:00.000Z';
      expect(body.split(local)).toHaveLength(2);
      expect(Date.parse(local)).toBe(Date.parse(original));
      let previousWire = body.replace(local, original);
      // Shared rules also reach literary requests. Every approved clause is pinned
      // literally, exactly once. Keep the pre-globalization SHA for all other bytes.
      for (const { current, prior } of localTimeChanges) {
        expect(body.split(current)).toHaveLength(2);
        previousWire = previousWire.replace(current, prior);
      }
      for (const [current, prior] of [
        ['联系人状态不是接听保证', '电话状态不是接听保证'],
        ['联系人是独立人物状态。玩家明确要求添加时由人物与实体阶段登记，无需安排见面、互动或交换联系方式，也不因登记改变人物关系。', ''],
      ]) {
        expect(body.split(current)).toHaveLength(2);
        previousWire = previousWire.replace(current, prior);
      }
      const historical = previousWire.replace(snapshots[0][0], snapshots[0][0].replace(':16', ':15'))
        .replace(economy, oldEconomy)
        .replace(preference, '')
        .replace(policySeparator![0] + economyPolicy, '');
      const expected = preset === 'peinture-1203' ? peinture1203[mode as keyof typeof peinture1203] : digest;
      expect(createHash('sha256').update(preset === 'peinture-1203' ? previousWire : historical).digest('hex')).toBe(expected);
    } finally { upstream.closeAllConnections(); await new Promise<void>(resolve => upstream.close(() => resolve())); }
  });
}
