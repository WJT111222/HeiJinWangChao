import { existsSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { version as gameVersion } from '../../package.json';
import { knowledgeAssets } from '../../scripts/assistantKnowledge';
import { createLibrary } from '../assistant/library';
import { official } from '../assistant/official';
import { registerKnowledge } from '../assistant/registry';
import { createSearch } from '../assistant/search';
import type { Contribution, Knowledge } from '../assistant/types';

const feature: Contribution = {
  knowledge: [{
    id: 'feature:tide', title: '潮汐预报', aliases: ['潮位表'], domain: 'harbor',
    summary: '列出明日潮位', sources: ['harbor.ts#tide'], conditions: ['沿海城市'],
  }],
  capabilities: [
    { id: 'tide_read', kind: 'read', domain: 'harbor', description: '查询潮汐', sources: ['harbor.ts#read'] },
    { id: 'tide_plan', kind: 'action', domain: 'harbor', description: '安排出海', sources: ['harbor.ts#plan'] },
  ],
};

function fixture(summary = '潮汐信息', version = '1.0', build = import.meta.env.VITE_ASSISTANT_BUILD) {
  const registered = registerKnowledge([feature]);
  const knowledge = registered.knowledge.map(row => ({ ...row, summary }));
  return knowledgeAssets({ ...registered, version, knowledge }, build);
}
function parse(assets: Map<string, string>, name: string) {
  return JSON.parse(assets.get(name)!);
}

it('按需发现新业务说明和两类工具，无执行入口，并发读取只取一片', async () => {
  const load = vi.fn(async (name: string) => parse(fixture(), name));
  const library = createLibrary(load);
  expect(load).not.toHaveBeenCalled();
  const [result, actions] = await Promise.all([
    library.search('怎么查潮位表'), library.discover('harbor', 'action'),
  ]);
  expect(result?.hits[0]).toMatchObject({ id: 'feature:tide', title: '潮汐预报' });
  expect(result?.hits[0]).not.toHaveProperty('summary');
  expect(actions).toEqual([feature.capabilities![1]]);
  expect(await library.discover('harbor', 'read')).toEqual([feature.capabilities![0]]);
  expect(library).not.toHaveProperty('execute');
  expect(load.mock.calls).toEqual([['catalog.json']]);
  const reads = await Promise.all([library.read('feature:tide'), library.read('feature:tide')]);
  expect(reads[0]).toMatchObject({ version: '1.0', detail: { summary: '潮汐信息', sources: ['harbor.ts#tide'] } });
  expect(reads[1]).toEqual(reads[0]);
  expect(load).toHaveBeenCalledTimes(2);
  expect(official.knowledge.some(entry => entry.id === 'feature:tide')).toBe(false);
});

it('格式不兼容、缺片、错片和搜索失败均不抛到游戏，不做自动重试', async () => {
  const assets = fixture();
  const load = vi.fn(async (name: string) => parse(assets, name));
  const library = createLibrary(load);
  load.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ format: -1 });
  expect(await library.search('潮汐')).toBeUndefined();
  expect(load).toHaveBeenCalledTimes(1);
  expect(await library.discover()).toBeUndefined();
  expect(await library.search('潮汐')).toBeDefined();
  load.mockRejectedValueOnce(new Error('404')).mockResolvedValueOnce({ version: '1.0', digest: 'old' });
  expect(await library.read('feature:tide')).toBeUndefined();
  expect(load).toHaveBeenCalledTimes(4);
  expect(await library.read('feature:tide')).toBeUndefined();
  expect((await library.read('feature:tide'))?.detail.summary).toBe('潮汐信息');
  expect(await library.read('unknown')).toBeUndefined();
  expect(load).toHaveBeenCalledTimes(6);
  const broken = createLibrary(async () => ({ ...parse(assets, 'catalog.json'), entries: [{}] }));
  expect(await broken.search('潮汐')).toBeUndefined();
});

it('同版本详情变化、版本升级均使旧引用和迟到分片失效', async () => {
  let assets = fixture();
  const load = vi.fn(async (name: string) => parse(assets, name));
  const library = createLibrary(load);
  const before = await library.refresh();
  const cached = await library.read('feature:tide');
  expect(cached?.revision).toBe(before);
  assets = fixture('新说明');
  const after = await library.refresh();
  expect(after).not.toBe(before);
  expect(await library.read('feature:tide', before)).toBeUndefined();
  let finish!: () => void;
  load.mockImplementationOnce(name => new Promise(resolve => {
    const data = parse(assets, name);
    finish = () => resolve(data);
  }));
  const pending = library.read('feature:tide', after);
  await vi.waitFor(() => expect(finish).toBeDefined());
  assets = fixture('新说明', '2.0');
  expect(await library.refresh()).not.toBe(after);
  finish();
  expect(await pending).toBeUndefined();
  expect(await library.read('feature:tide')).toMatchObject({ version: '2.0', detail: { summary: '新说明' } });
});

it('按实际定义定位来源、跨模块引用和历史资料，精确 ID 不误配', () => {
  const ids = new Set(official.knowledge.map(item => item.id));
  const paths = new Set<string>();
  for (const item of [...official.knowledge, ...official.capabilities]) {
    expect(item.sources.length, item.id).toBeGreaterThan(0);
    for (const source of item.sources) paths.add(source.split('#')[0]);
    for (const related of item.related ?? []) expect(ids.has(related), item.id + ' → ' + related).toBe(true);
  }
  for (const path of paths) expect(existsSync(path), path).toBe(true);
  const search = createSearch(official.knowledge);
  expect(search('error:output_limit')[0]?.id).toBe('error:output_limit');
  expect(search('npc_creation_order')[0]?.id).toBe('rule:npc_creation_order');
  expect(search('npc.abc.birthDate')[0]?.id).toBe('variable:/npc/*/birthDate');
  expect(search('variable:/npc/阿宁/birthDate')[0]?.id).toBe('variable:/npc/*/birthDate');
  expect(search('人民币余额').every(row => !row.historical)).toBe(true);
  expect(search('V1.4.2 旧档现金怎么迁移')[0]?.id).toBe('feature:legacyEconomy');
  expect(search('/economy/cash现在在哪')[0]?.id).toBe('feature:legacyEconomy');
  expect(search('/economy/balances/JPY/cash是多少')[0]?.id).toBe('variable:/economy/balances/*/cash');
  expect(search('旧档现金怎么迁移', { includeHistorical: true })[0]?.historical).toBe(true);
  expect(search('/economy/cash')[0]).toMatchObject({ id: 'feature:legacyEconomy', historical: true });
  expect(search('输出上限', { domain: 'errors' })[0]?.id).toBe('error:output_limit');
  expect(search('error:unknown_404')).toEqual([]);
  expect(search('/npc/abc/madeUp')).toEqual([]);
  expect(search('')).toEqual([]);
});

it('同名显示项可以分页，重复标识在研发时可定位', () => {
  const records: Knowledge[] = ['a', 'b'].map(id => ({ id, domain: 'd', title: '风向', summary: id, sources: ['fixture.ts'] }));
  const search = createSearch(records);
  expect(search('风向', { offset: 1, limit: 1 })).toEqual([records[1]]);
  expect(() => registerKnowledge([feature, feature])).toThrow('feature:tide');
});

it('刷新后忽略迟到的目录、查询结果和能力声明', async () => {
  let finish!: (value: unknown) => void;
  const old = new Promise(resolve => { finish = resolve; });
  const load = vi.fn(async () => parse(fixture('新版', '2.0'), 'catalog.json')).mockReturnValueOnce(old);
  const library = createLibrary(load);
  const search = library.search('潮位表');
  const discover = library.discover();
  await library.refresh();
  finish(parse(fixture(), 'catalog.json'));
  expect(await search).toBeUndefined();
  expect(await discover).toBeUndefined();
  expect((await library.search('潮位表'))?.version).toBe('2.0');
});

it('默认读取器区分游戏版本，不把旧站点缓存当作本版官方知识', async () => {
  const assets = fixture('旧缓存', '0.0.1');
  const fetchAsset = vi.fn(async () => ({ ok: true, json: async () => parse(assets, 'catalog.json') }));
  vi.stubGlobal('fetch', fetchAsset);
  try {
    expect(await createLibrary().search('潮汐')).toBeUndefined();
    expect(fetchAsset).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('正式版本号相同也区分不同构建的目录和分片', async () => {
  const local = fixture('潮汐信息', gameVersion);
  const other = fixture('潮汐信息', gameVersion, 'other-build');
  const index = parse(local, 'catalog.json');
  const stale = parse(other, 'catalog.json');
  expect(index.version).toBe(stale.version);
  expect(index.revision).not.toBe(stale.revision);
  expect(index.shards.harbor).not.toBe(stale.shards.harbor);
  const foreign = createLibrary(async name => parse(other, name));
  expect(await foreign.search('潮汐')).toBeUndefined();
  const library = createLibrary(async name => name === 'catalog.json' ? index : { ...parse(local, name), buildId: stale.buildId });
  expect((await library.search('潮汐'))?.buildId).toBe(index.buildId);
  expect(await library.read('feature:tide')).toBeUndefined();
});
