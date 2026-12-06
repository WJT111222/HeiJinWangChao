import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

function sourceAssets() {
  return {
    'Meowssiah-2.1.9-3.json': readFileSync(new URL('../../src/presets/meowssiah219/v2.1.9-3.json', import.meta.url), 'utf8'),
    'SOURCES.json': readFileSync(new URL('SOURCES.json', import.meta.url), 'utf8'),
    'AUTHOR.txt': readFileSync(new URL('../../docs/tavernhelper-compat/meowssiah219/AUTHOR.txt', import.meta.url), 'utf8'),
  };
}

export function oracle219Sources(): Plugin {
  const prefix = '/literature/meowssiah-219/source/';
  return {
    name: 'meowssiah-219-sources',
    configureServer(server) {
      const assets = sourceAssets();
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split('?')[0];
        if (!path?.startsWith(prefix)) return next();
        const data = assets[path.slice(prefix.length) as keyof typeof assets];
        if (data === undefined) return next();
        response.setHeader('Content-Type', path.endsWith('.json') ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8');
        response.end(data);
      });
    },
    generateBundle() {
      for (const [file, source] of Object.entries(sourceAssets()))
        this.emitFile({ type: 'asset', fileName: prefix.slice(1) + file, source });
    },
  };
}
