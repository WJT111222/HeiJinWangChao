import console from 'node:console';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import process from 'node:process';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const [, , mode, folder, filter] = process.argv;
if (!folder || !['matrix', 'natural', 'extensions'].includes(mode))
  throw Error('Expected matrix|natural|extensions NEW_TMP_DIR [name-filter]');
const root = resolve(folder);
if (!root.startsWith(resolve(tmpdir()) + sep) || root.startsWith(process.cwd() + sep))
  throw Error('Use a new temporary directory outside the checkout');
mkdirSync(root);
const source = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const natural = mode === 'natural';
const server = await createServer({ cacheDir: 'node_modules/.vite-literary-requests', logLevel: 'error',
  server: { host: '127.0.0.1', port: Number(process.env.LITERARY_PORT ?? 5176), strictPort: true } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const started = Date.now();
try {
  const { writers, matrix, extensions, openWriter, replay } = await server.ssrLoadModule('/src/tests/fixtures/literaryRequestScenarios.ts');
  const { record } = await server.ssrLoadModule('/src/tests/fixtures/literaryRequestBytes.ts');
  const groups = mode === 'extensions' ? extensions : Object.fromEntries(writers.map(id =>
    [id, matrix.filter(row => row.preset === id)]));
  for (const [shard, group] of Object.entries(groups)) {
    const samples = [];
    let page, registration;
    for (const sample of group) {
      if (filter && !sample.name.match(filter)) continue;
      if (!page || mode === 'extensions') {
        await page?.close();
        page = await browser.newPage({ baseURL: server.resolvedUrls.local[0], serviceWorkers: 'block',
          locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
        registration = await openWriter(page, sample, natural);
      }
      console.log(sample.name);
      samples.push(record(registration, await replay(page, sample, natural)));
    }
    await page?.close();
    if (!samples.length) continue;
    const raw = JSON.stringify({ source, natural, samples });
    const compressed = brotliCompressSync(raw, { params: {
      [constants.BROTLI_PARAM_QUALITY]: 5, [constants.BROTLI_PARAM_LGWIN]: 24,
    } });
    writeFileSync(join(root, shard + '.json.br'), compressed, { flag: 'wx' });
    console.log(shard, samples.length, compressed.length, 'bytes', process.resourceUsage().maxRSS, 'KiB', Date.now() - started, 'ms');
  }
} finally {
  await browser.close();
  await server.close();
}
