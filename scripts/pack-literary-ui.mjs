import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import console from 'node:console';
import { createHash } from 'node:crypto';
import { globSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import process from 'node:process';
import { brotliCompressSync, constants } from 'node:zlib';

// Run from the checkout that served the game. Read unmodified Playwright candidates
// from two fresh result directories. Never write directly to tracked fixtures.
const [, , folder, first, second] = process.argv;
if (!folder || !first || !second || realpathSync(first) === realpathSync(second))
  throw Error('Expected NEW_TMP_DIR RUN_1_DIR RUN_2_DIR');
const root = join(realpathSync(dirname(resolve(folder))), basename(resolve(folder)));
if (!root.startsWith(realpathSync(tmpdir()) + sep) || root.startsWith(realpathSync(process.cwd()) + sep))
  throw Error('Use a new temporary directory outside the checkout');
execFileSync('git', ['diff', '--quiet', 'HEAD', '--']);
const source = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function collect(directory) {
  const run = JSON.parse(readFileSync(join(directory, '.last-run.json')));
  if (run.status !== 'passed' || run.failedTests.length) throw Error('Incomplete Playwright run ' + directory);
  const rows = new Map();
  for (const path of globSync('**/literary-ui.json', { cwd: directory })) {
    const raw = readFileSync(join(directory, path));
    const { scenario } = JSON.parse(raw);
    const device = basename(dirname(path)).split('-').at(-1);
    const key = scenario + '/' + device;
    if (rows.has(key)) throw Error('Duplicate ' + key);
    rows.set(key, raw);
  }
  return rows;
}

const a = collect(first);
const b = collect(second);
const samples = new Map();
for (const scenario of ['stream-switch', 'continue', 'regenerate', 'hulu-heal']) {
  const desktop = a.get(scenario + '/desktop');
  for (const device of ['desktop', 'mobile']) {
    const key = scenario + '/' + device;
    if (!desktop || !a.has(key) || !b.has(key)) throw Error('Missing ' + key);
    for (const raw of [a.get(key), b.get(key)]) {
      if (desktop.equals(raw)) continue;
      const left = JSON.parse(desktop);
      const right = JSON.parse(raw);
      const i = left.requests.findIndex((row, i) => row.body !== right.requests[i]?.body);
      if (i < 0) throw Error(key + ' count, response or evidence changed');
      const x = Buffer.from(left.requests[i].body);
      const y = Buffer.from(right.requests[i]?.body ?? '');
      let offset = 0;
      while (offset < x.length && x[offset] === y[offset]) offset++;
      throw Error(`${key} request #${i + 1} differs at UTF-8 byte ${offset}`);
    }
  }
  samples.set(scenario, JSON.parse(desktop));
}
if (a.size !== samples.size * 2 || b.size !== a.size) throw Error('Unexpected UI samples');
mkdirSync(root);
for (const [scenario, sample] of samples) {
  const raw = Buffer.from(JSON.stringify({ source, ...sample }));
  const bytes = brotliCompressSync(raw, { params: {
    [constants.BROTLI_PARAM_QUALITY]: 5, [constants.BROTLI_PARAM_LGWIN]: 24,
  } });
  writeFileSync(join(root, scenario + '.json.br'), bytes, { flag: 'wx' });
  console.log(source, scenario, sample.requests.length, 'requests', raw.length, 'bytes', bytes.length, 'br', sha(bytes));
}
