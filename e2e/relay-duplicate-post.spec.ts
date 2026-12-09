import { expect } from './helpers/test';
import { modelBase, test } from './helpers/relay-https';

for (const automatic of [false, true]) {
  for (const mode of ['ok', 'preflight', 'opaque', 'disconnect'] as const) {
    test(`真实供应商 POST：${mode}，扩展自动重试 ${automatic ? '开' : '关'}`, async ({ page, network }, info) => {
      network.mode = mode;
      await page.goto(network.origin);
      const marker = `synthetic-${mode}-${info.project.name}-${automatic}`;
      network.actions++;
      const result = await page.evaluate(async ({ modelBase, automatic, marker }) => {
        const [client, config, snapshots, credentials, preferences, retry, errors] = await Promise.all([
          '/src/services/ai/client.ts', '/src/services/ai/configuration.ts', '/src/services/ai/snapshot.ts',
          '/src/services/ai/credentials.ts', '/src/ui/settings/model.ts', '/src/workflows/stageRetry.ts',
          '/src/services/ai/errors.ts',
        ].map(path => import(path)));
        const channel = { ...config.newChannel(), baseUrl: modelBase, defaultModel: 'mock' };
        const vault = new credentials.CredentialVault(sessionStorage, localStorage);
        vault.set(channel.id, 'synthetic-relay-proof');
        const snapshot = snapshots.channelSnapshot(channel, vault, 'mock', 'story');
        const settings = preferences.defaultSettings();
        settings.runtime.failureAutoRetry = automatic;
        const signal = new AbortController().signal;
        let retries = 0;
        try {
          const reply = await retry.executeWithAutoRetry({ settings, signal,
            run: () => new client.AiClient().generate(snapshot, [{ role: 'user', content: marker }], { signal }),
            onFailure() {}, onRetry() { retries++; },
          });
          return { text: reply.text, retries };
        } catch (error) { return { failure: errors.safeAiError(error), retries }; }
      }, { modelBase, automatic, marker });
      const evidence = {
        marker, mode, automatic, project: info.project.name, actions: network.actions,
        directAttempts: network.directAttempts, preflight: network.options, relayPosts: network.relayPosts,
        forwarded: network.forwards, relayStatus: network.relayStatus, supplier: network.posts, result,
      };
      await info.attach('real-post-count', { contentType: 'application/json', body: JSON.stringify(evidence) });
      console.log('RELAY_DELIVERY ' + JSON.stringify(evidence));
      expect(network.directAttempts).toBe(1);
      expect(network.options).toEqual([mode === 'preflight' ? 403 : 204]);
      expect(network.posts.map(post => post.route)).toEqual(mode === 'preflight' ? [] : ['direct']);
      expect(network.relayPosts).toBe(0);
      expect(network.forwards).toBe(0);
      expect(result.retries).toBe(0);
      if (mode === 'ok') expect(result).toMatchObject({ text: '合成回复' });
      else expect(result).toMatchObject({ failure: { code: 'network' } });
    });
  }
}
