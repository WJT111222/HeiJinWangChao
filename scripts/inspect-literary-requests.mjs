import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import process from 'node:process';
import { commonBytes } from '../src/tests/fixtures/nativeBytes.ts';

const [, , command, file, name, number] = process.argv;
const root = 'src/tests/fixtures/';
const path = 'literary-requests/';
const print = (...fields) => process.stdout.write(fields.join('\t') + '\n');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(brotliDecompressSync(readFileSync(file)));
const paths = () => globSync('literary-{ui,requests}/**/*.json.br', { cwd: root }).sort();

function index() {
  print('档案', '来源提交', '场景', '预设', '版本', '模式', '回合', '官书', '协议', '序号', '模型', '字节', '码点', 'body SHA256',
    '此前探测', '世界书路径及 UTF8 偏移');
  for (const file of paths()) {
    const { source, samples, scenario, requests } = read(root + file);
    if (!samples) {
      requests.forEach(({ model, bytes, characters, sha256 }, i) => {
        const hulu = scenario === 'hulu-heal';
        const index = scenario === 'stream-switch' ? 4 : scenario === 'regenerate' ? 1 : Infinity;
        const writer = hulu ? 'huluhulu-120' : i >= index ? 'peinture-1124' : 'peinture-1118';
        print(file, source, scenario, writer, hulu ? '1.2.0-heijin.1' : 'heijin.1', hulu ? 'exploration' : 'adventure',
          hulu ? 'opening' : 'regular', 'v2', 'openai', i + 1, model, bytes, characters, sha256, '-', 'UI');
      });
      continue;
    }
    for (const { sample, registration, probes, calls, generations } of samples) {
      const { name, preset, kind, mode, edition, protocol } = sample;
      calls.forEach(({ bytes, characters, sha256, books, generation }, i) => {
        const positions = books.map(b => b.id + '=' + b.paths.join(',') + '@' + b.offsets.join(',')).join('|');
        print(file, source, name, preset, registration.version, kind, mode, edition, protocol, i + 1, generations[generation].model,
          bytes, characters, sha256, probes.filter(p => p.beforeCall === i).map(p => p.path).join(','), positions);
      });
    }
  }
}

// JSON traversal explains a difference already detected in the unmodified bytes.
function fields(a, b, path = '$') {
  if (a === b) return [];
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return [path];
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap(key => fields(a[key], b[key], path + '.' + key));
}
function natural() {
  print('场景', '相同', '首差异字节', '字段', '第一轮 SHA256', '第二轮 SHA256');
  for (const file of paths().filter(f => f.startsWith(path + 'natural-1/'))) {
    const left = read(root + file);
    const right = read(root + file.replace('/natural-1/', '/natural-2/'));
    if (left.samples.length !== right.samples.length) throw Error(file);
    left.samples.forEach(({ sample, calls }, i) => {
      const next = right.samples[i];
      if (sample.name !== next.sample.name || calls.length !== 1 || next.calls.length !== 1) throw Error(sample.name);
      const a = Buffer.from(calls[0].body), b = Buffer.from(next.calls[0].body);
      const same = a.equals(b);
      print(sample.name, same, same ? '-' : commonBytes(a, b),
        same ? '-' : fields(JSON.parse(a), JSON.parse(b)).join('|') || 'serialization', sha(a), sha(b));
    });
  }
}

if (command === 'index') index();
else if (command === 'natural') natural();
else if (command === 'sizes') {
  print('档案', '来源提交', '场景数', 'POST', 'JSON 字节', 'BR 字节', 'BR SHA256');
  for (const path of paths()) {
    const br = readFileSync(root + path);
    const raw = brotliDecompressSync(br);
    const { source, samples, requests } = JSON.parse(raw);
    print(path, source, samples?.length ?? 1, requests?.length ?? samples.reduce((n, s) => n + s.calls.length, 0),
      raw.length, br.length, sha(br));
  }
} else if (command === 'unpack') process.stdout.write(brotliDecompressSync(readFileSync(file)));
else if (command === 'body') {
  const { samples, scenario, requests } = read(file);
  const calls = scenario === name ? requests : samples?.find(row => row.sample.name === name)?.calls;
  if (!calls?.[Number(number) - 1]) throw Error('Unknown scenario or request');
  process.stdout.write(calls[Number(number) - 1].body);
} else if (command === 'diff') {
  const { createServer } = await import('vite');
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true } });
  try {
    const { compareLiterary } = await server.ssrLoadModule('/src/tests/fixtures/literaryRequestBytes.ts');
    const a = read(file), b = read(name);
    if (!a.samples || !b.samples || a.samples.length !== b.samples.length) throw Error('Expected two equally sized Story shards');
    a.samples.forEach((row, i) => compareLiterary(row, b.samples[i]));
    print(file, name, a.samples.length, 'OK');
  } finally { await server.close(); }
} else throw Error('index | sizes | natural | unpack FILE | body FILE SCENARIO 1 | diff BEFORE AFTER');
