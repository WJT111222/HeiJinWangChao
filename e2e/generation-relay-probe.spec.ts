import { expect } from './helpers/test';
import { modelBase, test } from './helpers/relay-https';

const cases = [
  { name: '模型 GET 的跨域响应被拦截时只发送一笔中转 POST', modelListStatus: 200,
    modelListAllowsCors: false, postMode: 'opaque', route: 'relay', probe: 'cors_blocked' },
  { name: '模型 GET 返回 401 时仍只发送一笔直连 POST', modelListStatus: 401,
    modelListAllowsCors: true, postMode: 'ok', route: 'direct', probe: 'reachable' },
  { name: '模型 GET 可达但 POST 的跨域响应被拦截时不重发', modelListStatus: 200,
    modelListAllowsCors: true, postMode: 'opaque', route: 'direct', probe: 'reachable' },
] as const;

for (const scenario of cases) {
  test(scenario.name, async ({ page, network }, info) => {
    network.mode = scenario.postMode;
    network.modelListStatus = scenario.modelListStatus;
    network.modelListAllowsCors = scenario.modelListAllowsCors;
    await page.goto(network.origin);
    const prompt = `生成渠道端到端验收 ${info.project.name}`;
    const result = await page.evaluate(async ({ modelBase, prompt }) => {
      const [client, config, snapshots, credentials, diagnostics, errors, relay] = await Promise.all([
        '/src/services/ai/client.ts', '/src/services/ai/configuration.ts', '/src/services/ai/snapshot.ts',
        '/src/services/ai/credentials.ts', '/src/services/ai/failureDiagnostic.ts', '/src/services/ai/errors.ts',
        '/src/services/ai/corsRelay.ts',
      ].map(path => import(path)));
      relay.setRelayMode('auto');
      const channel = { ...config.newChannel(), baseUrl: modelBase, defaultModel: 'mock' };
      const vault = new credentials.CredentialVault(sessionStorage, localStorage);
      vault.set(channel.id, 'synthetic-generation-probe-key');
      const snapshot = snapshots.channelSnapshot(channel, vault, 'mock', 'story');
      try {
        const reply = await new client.AiClient().generate(snapshot, [{ role: 'user', content: prompt }], { automaticRelay: true });
        return { text: reply.text, diagnostic: diagnostics.readFailureDiagnostic(reply) };
      } catch (error) {
        return { failure: errors.safeAiError(error), diagnostic: diagnostics.readFailureDiagnostic(error) };
      }
    }, { modelBase, prompt });

    const { modelGets, options, posts, relayPosts, forwards, directAttempts } = network;
    const automaticRelay = scenario.route === 'relay';
    const evidence = {
      modelGets, preflight: options, directAttempts, relayPosts, forwards,
      providerPosts: posts.map(({ route, model, status }) => ({ route, model, status })), result,
    };
    await info.attach('generation-relay-request-counts', { contentType: 'application/json', body: JSON.stringify(evidence) });
    console.log('GENERATION_RELAY_PROBE ' + JSON.stringify(evidence));

    expect(modelGets).toEqual([{ status: scenario.modelListStatus, hasAuthorization: true, precedingPosts: 0 }]);
    expect(options).toEqual(automaticRelay ? [204] : [204, 204]);
    expect(directAttempts).toBe(automaticRelay ? 0 : 1);
    expect(relayPosts).toBe(automaticRelay ? 1 : 0);
    expect(forwards).toBe(relayPosts);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ route: scenario.route, model: 'mock', status: 200 });
    expect(JSON.parse(posts[0].body).messages).toContainEqual({ role: 'user', content: prompt });
    expect(result.diagnostic).toMatchObject({ relayProbe: scenario.probe, automaticRelay });
    if (scenario.modelListAllowsCors && scenario.postMode === 'opaque') {
      expect(result.failure).toMatchObject({ code: 'network', details: { fieldPath: 'channel.delivery_unknown' } });
    } else {
      expect(result.text).toBe('合成回复');
    }
  });
}
