import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { log } from 'node:console';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { mock } from 'node:test';
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import 'fake-indexeddb/auto';
import { createServer } from 'vite';

const [command, file, key, ...extra] = process.argv.slice(2);
const root = resolve(import.meta.dirname, '..');
const read = async path => JSON.parse(brotliDecompressSync(await readFile(path)).toString('utf8'));
if (!file || extra.length) throw Error('capture NEW.json.br | list FILE | body FILE KEY | show FILE KEY | diff FILE FILE');

if (command === 'list' || command === 'body' || command === 'show') {
  const { records, source, prefixes } = await read(file);
  if (command === 'list') {
    log(source);
    for (const [id, r] of Object.entries(records))
      log([id, r.kind, r.mode, r.edition, r.stage, r.protocol, r.bytes, r.characters, r.sha256, prefixes?.[id]?.body.length].join('\t'));
  } else {
    assert.ok(Object.hasOwn(records, key), 'Unknown sample');
    if (command === 'body') process.stdout.write(records[key].body);
    else log(JSON.stringify({ source, ...records[key], prefix: prefixes?.[key] }, null, 2));
  }
} else {
  const server = await createServer({ root, cacheDir: resolve(root, 'node_modules/.vite-native-baseline'), logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  const fixture = name => server.ssrLoadModule('/src/tests/fixtures/' + name + '.ts');
  try {
    if (command === 'capture' && !key && file.endsWith('.json.br')) {
      const source = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
      const { promptRequestClock, promptRequestUUID } = await fixture('promptRequestScenarios');
      const { syntheticStorage, nativeSamples } = await fixture('nativeScenarios');
      const { captureNative, prefixes } = await fixture('nativeCapture');
      mock.timers.enable({ apis: ['Date'], now: new Date(promptRequestClock) });
      mock.method(globalThis.crypto, 'randomUUID', () => promptRequestUUID);
      const localStorage = syntheticStorage();
      Object.defineProperty(globalThis, 'localStorage', { value: localStorage, configurable: true });
      globalThis.window = Object.assign(new globalThis.EventTarget(), { localStorage });
      const archive = { source, records: {}, prefixes: {} };
      for (const sample of await nativeSamples()) {
        const id = sample.name;
        const captured = await captureNative(sample);
        archive.records[id] = captured;
        if (id.startsWith('adjacent/')) archive.prefixes[id] = prefixes(archive.records[id.replace('adjacent/', 'core/')], captured);
      }
      const bytes = Buffer.from(JSON.stringify(archive));
      const compressed = brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 7, [constants.BROTLI_PARAM_LGWIN]: 24 } });
      await writeFile(file, compressed, { flag: 'wx' });
      log(source, Object.keys(archive.records).length, 'records', bytes.length, 'raw bytes', compressed.length, 'compressed bytes');
    } else if (command === 'diff' && key) {
      const { compareNative } = await fixture('nativeBytes');
      const a = await read(file);
      const b = await read(key);
      assert.deepEqual(Object.keys(a.records), Object.keys(b.records));
      for (const [id, entry] of Object.entries(a.records)) compareNative(id, entry, b.records[id]);
      assert.deepEqual(a.prefixes, b.prefixes);
      log(a.source, b.source, Object.keys(a.records).length, 'records and prefixes identical');
    } else throw Error('capture NEW.json.br | diff FILE FILE');
  } finally {
    mock.reset();
    await server.close();
  }
}
