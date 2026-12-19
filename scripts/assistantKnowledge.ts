import { createHash } from 'node:crypto';
import { createServer, type Plugin, type ViteDevServer } from 'vite';
import { catalogFormat, type Catalog, type Capability, type Knowledge, type Shard } from '../src/assistant/types';

function digest(data: unknown) {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 24);
}

export function knowledgeAssets({ version, knowledge, capabilities }: {
  version: string; knowledge: Knowledge[]; capabilities: Capability[];
}) {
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
    const hash = digest([catalogFormat, version, domain, rows]);
    shards[domain] = hash;
    const shard: Shard = { version, domain, digest: hash, knowledge: rows };
    assets.set(`${hash}.json`, JSON.stringify(shard));
  }
  const index = { format: catalogFormat, version, entries, capabilities, shards };
  const catalog: Catalog = { ...index, revision: digest(index) };
  assets.set('catalog.json', JSON.stringify(catalog));
  return assets;
}

async function generate(server: ViteDevServer) {
  const { official } = await server.ssrLoadModule('/src/assistant/official.ts');
  return knowledgeAssets(official);
}

/** HMR invalidates the SSR module graph. The game entry never imports these definitions. */
export function assistantKnowledge(): Plugin {
  return {
    name: 'assistant-knowledge',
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
