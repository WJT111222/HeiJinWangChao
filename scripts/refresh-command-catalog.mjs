import { argv } from 'node:process';
import { URL } from 'node:url';
import { log } from 'node:console';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';

// Run explicitly after changing catalog schemas. Tests reject stale generated data.
// No provider request, credentials, repository or player save is accessed.
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
try {
  const { inlineCommandCatalog } = await server.ssrLoadModule('/src/services/validation/commandCatalog.ts');
  const { describeTimeFormats, factorRepeatedSchemas, resolveCatalogRefs, useCatalogAnchors } = await server.ssrLoadModule('/src/services/validation/catalogCompaction.ts');
  const schemas = Object.fromEntries(['world', 'variables', 'regularWorld'].map(stage => {
    const channel = stage === 'regularWorld' ? 'world' : stage;
    const historical = stage !== 'regularWorld';
    const catalog = inlineCommandCatalog(channel, historical);
    const compact = factorRepeatedSchemas(describeTimeFormats(catalog.schema), true);
    if (channel === 'world') {
      // Reuse existing definitions without changing their order or the legacy request bytes.
      const { definitions } = compact;
      const expanded = resolveCatalogRefs({ definitions, values: definitions }).values;
      const refs = new Map(Object.entries(expanded).map(([key, value]) => [JSON.stringify(value), '#/definitions/' + key]));
      const all = inlineCommandCatalog(channel, historical, 'all');
      compact.oneOf = all.commandTypes.map((type, index) => {
        const legacy = catalog.commandTypes.indexOf(type);
        if (legacy >= 0) return compact.oneOf[legacy];
        return JSON.parse(JSON.stringify(describeTimeFormats(all.schema.oneOf[index]), (_, value) => {
          const ref = value && typeof value === 'object' && refs.get(JSON.stringify(value));
          return ref ? { $ref: ref } : value;
        }));
      });
    }
    return [stage, channel === 'variables' ? useCatalogAnchors(compact) : compact];
  }));
  const { textVariableCatalog } = await server.ssrLoadModule('/src/executors/variableText/catalog.ts');
  for (const mode of ['opening', 'regular']) {
    for (const relationship of ['pureLove', 'harem']) {
      const catalog = textVariableCatalog(mode, 'scene', relationship);
      const key = (relationship === 'harem' ? 'scene-harem-' : 'scene-') + mode;
      schemas[key] = factorRepeatedSchemas({ oneOf: catalog.entries.map(entry => entry.valueSchema) }, true);
    }
  }
  const output = new URL('../src/services/validation/commandCatalogSchemas.json', import.meta.url);
  const expected = JSON.stringify(schemas) + '\n';
  if (argv.includes('--check')) {
    if (await readFile(output, 'utf8') !== expected) throw new Error('Display schemas are stale; run npm run catalog:refresh.');
    log('World/Variables display schemas match current runtime schemas.');
  } else {
    await writeFile(output, expected);
    log('Refreshed World/Variables display schemas; runtime validators unchanged.');
  }
} finally { await server.close(); }
