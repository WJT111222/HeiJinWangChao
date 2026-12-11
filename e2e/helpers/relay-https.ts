import { createHash } from 'node:crypto';
import { createServer, request, type IncomingMessage } from 'node:http';
import { test as base } from './test';
import { makeModel, modelHost } from './continuation-https';
import { aiRelay } from '../../src/aiRelay';

export const modelBase = `https://${modelHost}/v1`;
type Mode = 'ok' | 'preflight' | 'opaque' | 'disconnect' | 'hold';
type Body = { model: string; stream: boolean; messages: { role: string; content: string }[] };
type Reply = { body: string; contentType: string; status?: number };

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function transportLog() {
  const reply: (body: Body) => Reply = () => ({
    body: JSON.stringify({ choices: [{ message: { content: '合成回复' }, finish_reason: 'stop' }] }),
    contentType: 'application/json',
  });
  return {
    mode: 'ok' as Mode, failModel: undefined as string | undefined, actions: 0,
    modelListStatus: 200, modelListAllowsCors: true,
    modelGets: [] as { status: number; hasAuthorization: boolean; precedingPosts: number }[],
    directAttempts: 0, options: [] as number[], relayStatus: [] as number[], forwards: 0, relayPosts: 0,
    posts: [] as { route: 'direct' | 'relay'; model: string; sha256: string; body: string; status: number | 'disconnected' | 'pending' }[],
    reply,
  };
}

type Provider = Awaited<ReturnType<typeof makeModel>>;
type Network = ReturnType<typeof transportLog> & { origin: string };

export const test = base.extend<{ network: Network }, { provider: Provider }>({
  mockGenerationProbe: false,
  provider: [async ({ browserName }, use) => {
    if (browserName !== 'chromium') throw Error('真实 CORS 验证需要 Chromium 的本地域名映射');
    const provider = await makeModel();
    try { await use(provider); } finally { await provider.close(); }
  }, { scope: 'worker' }],
  launchOptions: [async ({ provider, launchOptions }, use) => {
    await use({ ...launchOptions, args: [...launchOptions.args ?? [], '--no-proxy-server',
      '--ignore-certificate-errors-spki-list=' + provider.pin,
      `--host-resolver-rules=MAP ${modelHost} 127.0.0.1:${provider.port}, EXCLUDE localhost, EXCLUDE 127.0.0.1, MAP * ~NOTFOUND`] });
  }, { scope: 'worker' }],
  network: async ({ provider, page, baseURL }, use) => {
    const log = transportLog();
    const dev = new URL(baseURL!);
    let origin = '';
    // The game and the actual Worker handler share this local origin. Chromium
    // contacts the separate HTTPS supplier directly using real CORS semantics.
    const app = createServer(async (req, res) => {
      const url = new URL(req.url!, origin);
      if (url.pathname !== '/api/ai-relay') {
        const proxy = request({ hostname: dev.hostname, port: dev.port, path: url.pathname + url.search,
          method: req.method, headers: { ...req.headers, host: dev.host } }, incoming => {
          res.writeHead(incoming.statusCode!, incoming.headers); incoming.pipe(res);
        });
        proxy.on('error', error => res.destroy(error));
        res.on('close', () => proxy.destroy());
        req.pipe(proxy); return;
      }
      if (req.method === 'POST') log.relayPosts++;
      try {
        const headers = new Headers();
        for (const [name, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(name, String(value));
        const response = await aiRelay(new Request(url, { method: req.method, headers,
          body: req.method === 'POST' ? new Uint8Array(await readBody(req)) : undefined }), (target, init) => {
          if (req.method === 'POST') log.forwards++;
          return provider.forward(target, init);
        });
        if (req.method === 'POST') log.relayStatus.push(response.status);
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
      } catch (error) { res.destroy(error instanceof Error ? error : undefined); }
    });
    await new Promise<void>((resolve, reject) => {
      app.once('error', reject); app.listen(0, '127.0.0.1', resolve);
    });
    const address = app.address();
    if (!address || typeof address === 'string') throw Error('Mock 游戏端口未就绪');
    origin = `http://127.0.0.1:${address.port}`;
    provider.handle(async (req, res) => {
      if (req.method === 'OPTIONS') {
        // A fresh POST connection makes the disconnected-response case reproducible.
        res.setHeader('Connection', 'close');
        const status = log.mode === 'preflight' ? 403 : 204;
        log.options.push(status);
        if (status === 204) res.writeHead(status, { 'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'POST, GET', 'Access-Control-Allow-Headers': String(req.headers['access-control-request-headers'] ?? '') });
        else res.writeHead(status);
        res.end(); return;
      }
      if (req.method === 'GET' && req.url === '/v1/models') {
        log.modelGets.push({ status: log.modelListStatus, hasAuthorization: Boolean(req.headers.authorization), precedingPosts: log.posts.length });
        if (log.modelListAllowsCors) res.setHeader('Access-Control-Allow-Origin', origin);
        res.writeHead(log.modelListStatus, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'story' }, { id: 'entities' }, { id: 'variables' }, { id: 'world' }] }));
        return;
      }
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404).end(); return; }
      const raw = await readBody(req), body = JSON.parse(raw.toString()) as Body;
      const direct = req.headers.origin === origin;
      const mode = !log.failModel || body.model === log.failModel ? log.mode : 'ok';
      const reply = log.reply(body);
      const status = direct && mode === 'disconnect' ? 'disconnected' : mode === 'hold' ? 'pending' : reply.status ?? 200;
      log.posts.push({ route: direct ? 'direct' : 'relay', model: body.model,
        sha256: createHash('sha256').update(raw).digest('hex'), body: raw.toString(), status });
      if (status === 'disconnected') { req.socket.destroy(); return; }
      if (status === 'pending') return;
      if (direct && mode !== 'opaque') res.setHeader('Access-Control-Allow-Origin', origin);
      res.writeHead(status, { 'Content-Type': reply.contentType }).end(reply.body);
    });
    page.on('request', req => { if (req.method() === 'POST' && req.url() === modelBase + '/chat/completions') log.directAttempts++; });
    try { await use(Object.assign(log, { origin })); }
    finally {
      app.closeAllConnections();
      await new Promise<void>(resolve => app.close(() => resolve()));
    }
  },
});
