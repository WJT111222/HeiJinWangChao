import { createHash, randomUUID } from 'node:crypto';
import { createServer, type Plugin, type ViteDevServer } from 'vite';
import { catalogFormat, type Catalog, type Capability, type Knowledge, type Shard } from '../src/assistant/types';

function digest(data: unknown) {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 24);
}

export function knowledgeAssets({ version, knowledge, capabilities }: {
  version: string; knowledge: Knowledge[]; capabilities: Capability[];
}, buildId: string) {
  const assets = new Map<string, string>();
  const groups = new Map<string, Knowledge[]>();
  const entries = knowledge.map(item => {
    const { id, domain, title, aliases, historical } = item;
    if (!groups.has(domain)) groups.set(domain, []);
    groups.get(domain)!.push(item);
    return { id, domain, title, aliases, historical };
  });
  const shards: Record<string, string> = {};
  for (const [domain, rows] of groups) {
    const hash = digest([catalogFormat, version, buildId, domain, rows]);
    shards[domain] = hash;
    const shard: Shard = { version, buildId, domain, digest: hash, knowledge: rows };
    assets.set(`${hash}.json`, JSON.stringify(shard));
  }
  const index = { format: catalogFormat, version, buildId, entries, capabilities, shards };
  const catalog: Catalog = { ...index, revision: digest(index) };
  assets.set('catalog.json', JSON.stringify(catalog));
  return assets;
}

/** HMR invalidates the SSR module graph. The game entry never imports these definitions. */
export function assistantKnowledge(): Plugin {
  // Scope even two builds of the same release (or a source archive without Git) to their own client.
  const buildId = randomUUID();
  const generated = new WeakMap<object, Map<string, string>>();
  async function generate(server: ViteDevServer) {
    const { official } = await server.ssrLoadModule('/src/assistant/official.ts');
    const cached = generated.get(official);
    if (cached) return cached;
    const assets = knowledgeAssets(official, buildId);
    generated.set(official, assets);
    return assets;
  }
  return {
    name: 'assistant-knowledge',
    config() {
      return { define: { 'import.meta.env.VITE_ASSISTANT_BUILD': JSON.stringify(buildId) } };
    },
    configureServer(server) {
      server.middlewares.use('/assistant-knowledge', async (request, response) => {
        try {
          const path = request.url?.split('?')[0].slice(1) ?? '';
          const body = (await generate(server)).get(path);
          response.setHeader('Cache-Control', 'no-store');
          response.setHeader('Content-Type', 'application/json');
          response.statusCode = body ? 200 : 404;
          response.end(body);
        } catch (error) {
          server.config.logger.warn(`Assistant knowledge unavailable: ${error}`);
          response.writeHead(503).end();
        }
      });
    },
    async generateBundle() {
      const server = await createServer({
        configFile: false, appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null },
        optimizeDeps: { noDiscovery: true },
      });
      try {
        for (const [name, source] of await generate(server)) {
          this.emitFile({ type: 'asset', fileName: 'assistant-knowledge/' + name, source });
        }
      } finally {
        await server.close();
      }
    },
  };
}
