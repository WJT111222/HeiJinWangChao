import type { Plugin, TransformResult } from 'vite';

// Vite 8 serves the module graph's source maps at *.map, but also inlines
// them into every module. Keep the original graph for HMR and stack traces.
export function externalDevMaps(): Plugin {
  return {
    name: 'external-dev-maps',
    apply: 'serve',
    configureServer(server) {
      const client = server.environments.client;
      const transform = client.transformRequest.bind(client);
      client.transformRequest = async (...args): Promise<TransformResult | null> => {
        const result = await transform(...args);
        if (!result || result.ssr) return result;
        const [url] = args;
        const path = url.split('?')[0];
        const file = path.split('/').pop()!;
        if (!/^[\w.-]+\.(?:tsx?|jsx?|json)$/.test(file)) return result;
        const mapped = result.map?.mappings && !url.includes('?');
        const dependency = client.depsOptimizer?.isOptimizedDepUrl(url);
        if (!dependency && !path.startsWith('/src/') && !path.startsWith('/prompts/')) return result;
        if (result.map?.mappings && !mapped && !dependency) return result;
        const code = mapped || dependency ? `${result.code}\n//# sourceMappingURL=${file}.map` : result.code;
        return { ...result, code, map: { mappings: '' } };
      };
    },
  };
}
