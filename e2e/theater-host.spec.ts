import { expect, test } from './helpers/test';

for (const mode of ['cancel', 'reject'] as const) {
  test('小剧场 · 请求' + (mode === 'cancel' ? '中止' : '遭上游拒绝') + '时释放脚本宿主，保留错误且仅发送一次', { tag: '@ui-webkit' }, async ({ page }) => {
    await page.goto('/');
    await page.locator('#root > *').first().waitFor({ state: 'attached' });
    const result = await page.evaluate(async mode => {
      const [{ AiClient }, { AiError }, { newChannel }, { channelSnapshot },
        { captureTheaterPreset, generateTheaterLiterature }] = await Promise.all([
        '/src/services/ai/client.ts', '/src/services/ai/errors.ts', '/src/services/ai/configuration.ts',
        '/src/services/ai/snapshot.ts', '/src/presets/theater.ts',
      ].map(path => import(path)));
      const before = window.fetch;
      const snapshot = channelSnapshot({ ...newChannel('openai'), baseUrl: 'https://theater.invalid' },
        { get: () => 'synthetic-theater-key' }, 'synthetic-model', 'theater');
      const abort = new AbortController();
      const calls: string[] = [];
      const sentinel = 'theater-isolation';
      localStorage.setItem(sentinel, 'game');
      sessionStorage.setItem(sentinel, 'game');
      let isolated = false;
      let observed: AbortSignal | null | undefined;
      const transport: typeof fetch = async (_url, init) => {
        calls.push(init?.method ?? '');
        observed = init?.signal;
        const host = document.querySelector<HTMLIFrameElement>('iframe[title="小剧场独立文学预设"]')!.contentWindow!;
        const scripts = host.document.querySelectorAll<HTMLIFrameElement>('iframe[data-tavern-script]');
        isolated = scripts.length > 0 && [...scripts].every(({ contentWindow: frame }) =>
          frame?.localStorage === host.localStorage && frame.sessionStorage === host.sessionStorage
          && frame.localStorage.getItem(sentinel) === null && frame.sessionStorage.getItem(sentinel) === null);
        host.localStorage.setItem(sentinel, 'ephemeral');
        host.sessionStorage.setItem(sentinel, 'ephemeral');
        if (mode === 'cancel') {
          abort.abort();
          throw new DOMException('Cancelled', 'AbortError');
        }
        return Response.json({ error: { code: 'context_length_exceeded' } }, { status: 400 });
      };
      const record = { id: 'solo', theme: '山林', background: { protagonist: '旅人' },
        config: { preset: captureTheaterPreset('peinture-1118') } };
      const deltas: string[] = [];
      let failure;
      try {
        await generateTheaterLiterature(new AiClient(transport), snapshot, record,
          [{ role: 'user', content: record.theme }], { stream: true, signal: abort.signal,
            onDelta: (delta: string) => deltas.push(delta) });
      } catch (error) {
        if (!(error instanceof AiError && error instanceof Error)) throw error;
        const failureError = error as import('../src/services/ai/errors').AiError;
        failure = { code: failureError.code, status: failureError.status };
      }
      return { failure, deltas, calls, aborted: observed?.aborted, isolated,
        unchanged: window.fetch === before && localStorage.getItem(sentinel) === 'game' && sessionStorage.getItem(sentinel) === 'game',
        closed: !document.querySelector('iframe[title="小剧场独立文学预设"]') };
    }, mode);
    expect(result).toMatchObject({ calls: ['POST'], deltas: [], isolated: true, unchanged: true, closed: true,
      failure: mode === 'cancel' ? { code: 'cancelled' } : { code: 'rejected', status: 400 } });
    if (mode === 'cancel') expect(result.aborted).toBe(true);
  });
}
