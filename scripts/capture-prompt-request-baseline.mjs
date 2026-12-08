import { Buffer } from 'node:buffer';
import { log } from 'node:console';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { mock } from 'node:test';
import { brotliCompressSync, constants } from 'node:zlib';
import 'fake-indexeddb/auto';
import { createServer } from 'vite';

const [output, ...extra] = process.argv.slice(2);
if (!output?.endsWith('.json.br') || extra.length) {
  throw new Error('Usage: npm run prompts:baseline:capture -- /path/to/new-candidate.json.br');
}

const root = resolve(import.meta.dirname, '..');
const server = await createServer({
  root, logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});

try {
  const { capturePromptRequestCase, promptRequestCases, promptRequestClock, promptRequestUUID } =
    await server.ssrLoadModule('/src/tests/fixtures/promptRequestScenarios.ts');
  mock.timers.enable({ apis: ['Date'], now: new Date(promptRequestClock) });
  mock.method(globalThis.crypto, 'randomUUID', () => promptRequestUUID);

  const records = {};
  for (const sample of promptRequestCases) Object.assign(records, await capturePromptRequestCase(sample));

  // Create a review candidate without writing over a checked-in baseline.
  const bytes = Buffer.from(JSON.stringify(records));
  const compressed = brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 8 } });
  await writeFile(output, compressed, { flag: 'wx' });
  log(`Captured ${Object.keys(records).length} records (${bytes.length} UTF-8 bytes) to ${output}`);
} finally {
  mock.timers.reset();
  mock.reset();
  await server.close();
}
