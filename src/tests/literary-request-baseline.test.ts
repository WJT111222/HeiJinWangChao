import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { builtInPresets } from '../presets/library';
import { ProtocolSchema } from '../services/ai/configuration';
import { verifyLiteraryOptions } from './fixtures/literaryOptions';
import { extensions, matrix, protocols, writers } from './fixtures/literaryRequestScenarios';
import { readArchive, type RecordCase } from './fixtures/literaryRequestBytes';
import { wireStats } from './fixtures/nativeBytes';

const source = '1f13381319db8a97a2e0e89ca9eb1fb7d9254a80';
const docs = 'docs/refactor-round2/';
const index = readFileSync(docs + 'phase2/literary-index.tsv', 'utf8').trimEnd().split('\n').slice(1).map(line => line.split('\t'));
const keyed = new Map(index.map(cols => [[cols[0], cols[2], cols[9]].join('#'), cols]));
const packages = readFileSync(docs + 'phase1/evidence/literary-packages.csv', 'utf8').trim().split(/\r?\n/).slice(1)
  .map(line => line.split(','));

function checkWire(file: string, name: string, number: number, call: ReturnType<typeof wireStats> & { body: string }) {
  const { bytes, characters, sha256 } = wireStats(call.body);
  const cols = keyed.get([file, name, number].join('#'));
  expect(cols?.[1]).toBe(source);
  expect(cols?.slice(11, 14)).toEqual([String(bytes), String(characters), sha256]);
  expect([call.bytes, call.characters, call.sha256]).toEqual([bytes, characters, sha256]);
  expect(JSON.parse(call.body)).toBeTypeOf('object');
}

function checkSample(shard: string, row: RecordCase) {
  const { sample, registration, generations, calls, probes } = row;
  expect(sample.preset).toBe(registration.id);
  const audit = packages.find(p => p[0] === registration.id);
  if (audit) expect([registration.version, registration.resource]).toEqual([audit[1], audit[6]]);
  expect(generations.length).toBeGreaterThan(0);
  const stages = sample.name === 'reply-city-handoff' ? ['story', 'entities', 'variables', 'world'] : generations.map(() => 'story');
  expect(generations.map(item => item.stage)).toEqual(stages);
  for (const generation of generations) {
    expect(generation.modules?.length).toBeGreaterThan(0);
    expect(generation.messages.length).toBeGreaterThan(0);
  }
  for (const probe of probes) {
    expect(probe.method).toBe('GET');
    expect(probe.beforeCall).toBeLessThan(calls.length);
  }
  for (const [i, call] of calls.entries()) {
    const columns = keyed.get(['literary-requests/' + shard + '.json.br', sample.name, i + 1].join('#'));
    expect(columns?.slice(3, 11)).toEqual([registration.id, registration.version, sample.kind, sample.mode,
      sample.edition, sample.protocol, String(i + 1), generations[call.generation].model]);
    expect(call.method).toBe('POST');
    expect(generations[call.generation].model).toBe(stages[call.generation]);
    checkWire('literary-requests/' + shard + '.json.br', sample.name, i + 1, call);
  }
  if (sample.name.startsWith('reply-')) {
    expect(calls.every(call => call.status === 200 && call.reply.length > 0)).toBe(true);
    expect(row.result).toHaveProperty('deliveries');
  } else {
    expect(row.result).toBe('authorization');
    expect(calls).toHaveLength(1);
    expect(calls[0].status).toBe(401);
  }
}

it('注册表包含第一阶段的七套正式预设与后续独立版本，历史请求基线保持原样', () => {
  expect(builtInPresets.map(p => p.id).sort()).toEqual([...writers.slice(0, 7), 'peinture-1228', 'huluhulu-125', 'creation-corridor-091-3', 'xia-jin-liang-yuan-41-beta'].sort());
  expect([...ProtocolSchema.options].sort()).toEqual([...protocols].sort());
  expect(packages).toHaveLength(7);
  for (const [id, version, path, , , hash] of packages) {
    expect(builtInPresets.find(p => p.id === id)?.version).toBe(version);
    expect(createHash('sha256').update(readFileSync(path)).digest('hex')).toBe(hash);
  }
  expect(matrix).toHaveLength(360);
  expect(keyed.size).toBe(index.length);
});

for (const run of ['', 'natural-1/', 'natural-2/']) {
  it.each(writers)(run + '%s 静态档案完整，所有组合各有原始 POST 和两份官书', writer => {
    const shard = run + writer;
    const archive = readArchive(shard);
    expect(archive.source).toBe(source);
    expect(archive.natural).toBe(Boolean(run));
    expect(archive.samples.map(row => row.sample)).toEqual(matrix.filter(s => s.preset === writer));
    for (const row of archive.samples) {
      checkSample(shard, row);
      expect(row.calls[0].books.map(b => [b.paths.length, b.offsets.length])).toEqual([[1, 1], [1, 1]]);
    }
  });
}

it.each(Object.keys(extensions))('%s 专项的全部请求按顺序入档', shard => {
  const archive = readArchive(shard);
  expect(archive.source).toBe(source);
  expect(archive.natural).toBe(false);
  expect(archive.samples.map(row => row.sample)).toEqual(extensions[shard]);
  for (const row of archive.samples) checkSample(shard, row);
});

it('玩家编辑、旧版恢复、启用选项和恢复默认都以实际出站内容复核', () => {
  const bodies = new Map(['meowssiah', 'menus', 'edits'].flatMap(shard =>
    readArchive(shard).samples.map(row => [row.sample.name, row.calls[0].body] as const)));
  verifyLiteraryOptions(name => bodies.get(name)!);
});

it('上下文多轮、取消后重启、跨回合复用和原生 EOF 均保留逐次回复与最终交付', () => {
  const replies = readArchive('replies').samples;
  for (const protocol of protocols) {
    const row = replies.find(row => row.sample.name === 'reply-219-context-' + protocol)!;
    expect(row.calls).toHaveLength(3);
    expect(row.result).toMatchObject({ sequence: ['context', 'context', 'soliumbra_reply'] });
    for (const i of [1, 2]) expect(row.calls[i].body).toContain('fixture-' + (i - 1));
  }
  const reply = (name: string) => replies.find(row => row.sample.name === 'reply-' + name)!;
  expect(reply('219-cancel-restart').result).toMatchObject({ sequence: ['context', 'cancelled', 'context', 'soliumbra_reply'] });
  for (const name of ['219-next-turn', '1203-next-turn']) {
    expect(reply(name).calls).toHaveLength(2);
    expect(reply(name).calls[1].body).toContain('主角记下物流公司的地址');
  }
  expect(reply('219-next-turn').result).toHaveProperty('cacheKeys');
  expect(reply('native-eof').calls[0].reply).not.toContain('[DONE]');
});

it('官方第一槽局部覆盖、第二槽主书与普通书在七条路径上真实落位', () => {
  for (const { calls: [call] } of readArchive('books').samples) {
    expect(call.body).toContain('合成局部覆盖');
    expect(call.books.map(b => b.offsets.length)).toEqual([1, 0, 1, 1, 0, 1, 1, 0]);
    expect(call.books.map(b => b.paths.length)).toEqual([1, 0, 1, 1, 0, 1, 1, 0]);
    expect(call.body).not.toContain('已停用资料');
  }
});

it.each(['continue', 'regenerate', 'stream-switch', 'hulu-heal'])('独立 UI 档案 %s 包含往返，核对每份原始字节', name => {
  const file = 'literary-ui/' + name + '.json.br';
  const archive = JSON.parse(brotliDecompressSync(readFileSync('src/tests/fixtures/' + file)).toString());
  expect(archive.source).toBe(source);
  expect(archive.scenario).toBe(name);
  expect(archive.requests).toHaveLength(name === 'hulu-heal' ? 3 : name === 'stream-switch' ? 8 : 5);
  for (const [i, request] of archive.requests.entries()) {
    checkWire(file, name, i + 1, request);
    expect(request.reply.length).toBeGreaterThan(0);
  }
});

it('长历史保留动作和分层记忆，回廊仅在出站副本中替换较早的正文', () => {
  for (const { sample, calls: [{ body }] } of readArchive('history').samples) {
    const corridor = sample.preset === 'creation-corridor-086';
    const first = corridor ? 19 : 8;
    expect(Array.from(body.matchAll(/合成旧文第(\d+)页/g), match => Number(match[1])))
      .toEqual(Array.from({ length: 24 - first }, (_, i) => first + i));
    expect(body.match(/核对运单/g)).toHaveLength(16);
    expect(body.match(/合成摘要/g)).toHaveLength(corridor ? 35 : 24);
    for (const layer of ['long', 'medium', 'short']) expect(body).toContain(layer + '合成摘要');
    if (sample.preset === 'meowssiah-219') {
      expect(body).toContain('call_init_context_00');
      expect(body).toContain('call_sync_final');
    }
  }
});

it('四阶段实发区分城市原稿、规划与生效依据，旧档续写仍使用冻结版本', () => {
  const [row] = readArchive('handoff').samples;
  expect(row.calls.map(c => c.body.includes('南岸为船厂'))).toEqual([false, true, true, true]);
  expect(row.calls.map(c => c.body.includes('南北两岸以轮渡相连'))).toEqual([false, false, true, true]);
  expect(row.calls[2].body).toContain('structural');
  expect(row.calls[3].body).toContain('effective');
  const all = readArchive('contexts').samples;
  const body = (name: string) => all.find(r => r.sample.name === name)!.calls[0].body;
  expect(body('city-blueprint')).not.toContain('南岸为船厂');
  expect(body('legacy-frozen')).toContain('旧档冻结的码头档案');
  expect(body('legacy-frozen')).not.toContain('未冻结的覆盖');
  expect(body('legacy-frozen')).toContain('蓝色钥匙');
  expect(body('after-arrival')).toContain('洛杉矶');
  expect(body('after-arrival')).toContain('10:00');
  expect(body('system-custom')).toContain('江岸笔记');
  expect(body('household')).toContain('合成成员1');
  expect(new Set([0, 1, 4294967295].map(seed => body('shield-' + seed))).size).toBe(3);
});
