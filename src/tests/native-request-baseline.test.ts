import { readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { adventureTextContracts } from './fixtures/adventureContracts';
import { ProtocolSchema } from '../services/ai/configuration';
import { compareNative, type NativeWire } from './fixtures/nativeBytes';
import { captureNative, prefixes, type Capture } from './fixtures/nativeCapture';
import { boundIds, nativeSamples, syntheticStorage, type Sample } from './fixtures/nativeScenarios';
import { readBaseline } from './fixtures/promptBaselineBytes';
import { promptRequestClock, promptRequestUUID } from './fixtures/promptRequestScenarios';

const source = '5c408da4584f481e4212388a4a92d9baea9d7c30';
const archive = readBaseline(new URL('./fixtures/native-request-baseline.json.br', import.meta.url));
const records = archive.records as Record<string, Capture>;
const pairs = archive.prefixes as Record<string, ReturnType<typeof prefixes>>;
const delivery = readBaseline(new URL('./fixtures/native-delivery-baseline.json.br', import.meta.url));
const names = Object.keys(records);
const regular = 'core/exploration/regular/v2/';
const story = records[regular + 'story/openai'];
let cases: Map<string, Sample>;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(promptRequestClock));
  vi.spyOn(crypto, 'randomUUID').mockReturnValue(promptRequestUUID);
  const localStorage = syntheticStorage();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('localStorage', localStorage);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage }));
  cases = new Map((await nativeSamples()).map(s => [s.name, s]));
});
afterAll(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('两个档案锁定采集来源，基础、扩展与相邻回合索引无增减', () => {
  expect([archive.source, delivery.source]).toEqual([source, source]);
  expect([...cases.keys()]).toEqual(names);
  const core = [];
  for (const kind of ['exploration', 'adventure'])
    for (const mode of ['opening', 'regular'])
      for (const edition of ['v2', 'v3'])
        for (const stage of ['story', 'entities', 'variables', 'world'])
          for (const protocol of ProtocolSchema.options) core.push(['core', kind, mode, edition, stage, protocol].join('/'));
  expect(core).toHaveLength(160);
  expect(names.filter(id => id.startsWith('core/'))).toEqual(core);
  expect(Object.keys(pairs)).toEqual(names.filter(id => id.startsWith('adjacent/')));
  expect(Object.keys(pairs)).toHaveLength(20);
  expect(names).toHaveLength(229);
});

it.each(names)('%s 完整 HTTP 原始字节、模块及上下文不变', async name => {
  const actual = await captureNative(cases.get(name)!);
  compareNative(name, records[name], actual);
  expect(actual.requests).toEqual([actual.stage]);
  expect(actual.books.every(b => b.offsets.length === 1)).toBe(true);
  if (name.startsWith('core/')) {
    expect(actual.books).toHaveLength(2);
    expect(actual.books[0].offsets[0]).toBeLessThan(actual.books[1].offsets[0]);
  }
  if (name.startsWith('adjacent/')) {
    // The earlier request is independently checked above, including every byte of this prefix.
    const shared = prefixes(records[name.replace('adjacent/', 'core/')], actual);
    expect(shared).toEqual(pairs[name]);
    expect(shared.body.length).toBeGreaterThan(0);
    expect(shared.body.length).toBeLessThan(actual.bytes);
  }
});

it('间接选域、关闭的阶段、冻结续写与玩家书注入保留原有结果', () => {
  for (const [name, count] of [['all-organizations', 4], ['candidate-organizations', 2], ['mixed-organizations', 3]] as const)
    expect(records[name].selection?.domains.filter(id => id.startsWith('org_')), name).toHaveLength(count);
  for (const stage of ['entities', 'variables', 'world'] as const) {
    expect(records['only-story'].stageStatus[stage]).toBe('skipped');
    expect(records['skip-' + stage].stageStatus[stage]).toBe('skipped');
  }
  expect(records['only-story'].body === story.body).toBe(true);
  expect(records['skip-world'].body === records[regular + 'entities/openai'].body).toBe(true);
  const player = records['player-worldbooks'];
  expect(player.books).toHaveLength(5);
  for (const text of ['旧档案常驻资料。', 'river-chart 蓝色钥匙触发资料。', 'local-archive 蓝色钥匙触发资料。'])
    expect(player.body.includes(text), text).toBe(true);
  expect(player.body.includes('停用的档案资料。')).toBe(false);
  const frozen = records['legacy-frozen-continue'];
  expect(frozen.edition).toBe('v2');
  expect(frozen.body.includes('旧档冻结的官方世界书覆盖')).toBe(true);
  expect(frozen.messages.at(-2)?.content).toContain('他把那枚蓝色钥匙放到桌上');
  expect(records.regenerate.body === records['short-memory'].body).toBe(false);
});

it('等值覆盖独立保留，恢复默认及方案重载按原有语义发送', () => {
  const player = (id: string) => records['player/' + id];
  expect(story.modules.some(m => m.customized)).toBe(false);
  expect(player('equal').modules.filter(m => m.customized).map(m => m.id)).toEqual(['stages.regular.story']);
  expect(player('equal').body === story.body).toBe(true);
  expect(story.body.includes('<!--native-length-->')).toBe(false);
  expect(player('equalOutput').body.includes('<!--native-length-->')).toBe(true);
  expect(player('restore').body === story.body).toBe(true);
  expect(player('restore').modules.some(m => m.customized)).toBe(false);
  expect(player('changed').body === player('reload').body).toBe(true);
  expect(player('empty').modules.some(m => m.id === 'identity.fusheng')).toBe(false);
  expect(player('reorder').body === story.body).toBe(false);
  expect(player('placeholder').body.includes('{{external}}')).toBe(true);
  expect(player('legacy').body.includes('{{oldVariable}}')).toBe(true);
  expect(player('legacy').body.includes('旧版未识别项')).toBe(false);
  expect(player('love').body.includes('保留玩家附注')).toBe(true);
  expect(player('love').body.includes('PURE_LOVE_CONTEXT')).toBe(true);
  expect(player('template').modules.some(m => m.id === 'system_flow.story')).toBe(true);
  expect(player('template').body.includes('留白「桥」')).toBe(true);
});

it('第一阶段 15 条冒险规则的 20 个模块、25 个绑定逐一对照实际消息', () => {
  const audit = readFileSync(new URL('../../docs/refactor-round2/phase1/evidence/replacement-adventure.csv', import.meta.url), 'utf8')
    .trim().split(/\r?\n/).slice(1).map(line => {
      const [rule, , id, , from, to] = line.split(',');
      return { rule, id, from, to };
    });
  expect(adventureTextContracts).toHaveLength(15);
  expect(boundIds).toHaveLength(20);
  expect(audit).toHaveLength(25);
  expect(adventureTextContracts.flatMap(({ modules, from, to }, index) =>
    modules.map(id => ({ rule: 'A' + String(index + 1).padStart(2, '0'), id, from, to })))).toEqual(audit);

  const equal = names.filter(key => key.startsWith('equal/'));
  expect(equal).toHaveLength(8);
  for (const { id, from, to } of audit) {
    const used = equal.filter(name => records[name].modules.some(m => m.id === id && m.customized));
    expect(used.length, id).toBeGreaterThan(0);
    for (const name of used) {
      for (const [key, phrase] of [[name, from], [name.replace('equal/', 'core/'), to]]) {
        const { modules, body } = records[key];
        const { messages } = JSON.parse(body) as Pick<Capture, 'messages'>;
        // Native OpenAI sends module messages separately, interleaved with dynamic context.
        const position = modules.findIndex(m => m.id === id);
        const message = messages.filter(m => m.role !== 'user')[position];
        expect(message.content.includes(phrase), key + ' ' + id).toBe(true);
      }
    }
  }
});

it('十种反向变化均在副本上报告首个不同字节、路径、长度及片段', () => {
  const tools = (delivery.records as Record<string, NativeWire>)['delivery-exploration-opening-v2'];
  const claude = records[regular + 'story/anthropic'];
  function reject(label: string, base: NativeWire, body: string, path: string) {
    let diagnostic = '';
    try { compareNative(label, base, { ...base, body }); }
    catch (error) { diagnostic = String(error); }
    for (const item of [label, path, 'HTTP body', 'UTF-8 byte ', 'bytes ', 'characters ', '\n- ', '\n+ '])
      expect(diagnostic, label).toContain(item);
  }
  reject('汉字', story, story.body.replace('你是', '他是'), 'identity.fusheng');
  reject('空格', story, '{ ' + story.body.slice(1), 'serialization');
  reject('换行', story, story.body.replace('\\n', '\\r\\n'), '$.messages.0.content');
  const reordered = JSON.parse(story.body);
  [reordered.messages[3], reordered.messages[4]] = [reordered.messages[4], reordered.messages[3]];
  reject('消息顺序', story, JSON.stringify(reordered), '$.messages.3');
  const role = JSON.parse(story.body);
  role.messages[0].role = 'user';
  reject('角色', story, JSON.stringify(role), '$.messages.0.role');
  const param = JSON.parse(story.body);
  param.temperature = 0.71;
  reject('模型参数', story, JSON.stringify(param), '$.temperature');
  const tool = JSON.parse(tools.body);
  delete tool.tools[1].function.parameters.properties.content;
  reject('工具参数', tools, JSON.stringify(tool), '$.tools.1.function.parameters.properties');
  const marked = JSON.parse(claude.body);
  marked.system[0].cache_control.type = 'changed';
  reject('缓存标记', claude, JSON.stringify(marked), '$.system.0.cache_control.type');
  const removed = JSON.parse(story.body);
  removed.messages.shift();
  reject('删除模块', story, JSON.stringify(removed), '$.messages.0');
  const moved = JSON.parse(story.body);
  moved.messages.splice(5, 0, moved.messages.splice(1, 1)[0]);
  reject('世界书位置', story, JSON.stringify(moved), '$.messages.1');
});
