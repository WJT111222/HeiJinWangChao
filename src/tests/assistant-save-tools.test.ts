import { expect, it } from 'vitest';
import { z } from 'zod';
import declaration from '../assistant/save/assistantKnowledge';
import { saveTools } from '../assistant/saveTools';
import { schemaEntries } from '../assistant/schema';
import { createSearch } from '../assistant/search';
import { registerTools } from '../assistant/tools';
import { builtInCurrencies } from '../domain/economy/money';
import { GameStateSchema, type GameState } from '../domain/state';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { defaultSettings } from '../ui/settings/model';
import { diaryArchive } from './fixtures/diaryArchive';
import { game } from './fixtures/game';
import { npcRemovalGame } from './fixtures/npcRemoval';
import { worldDraft } from './fixtures/world';

function tools(state: GameState, secrets: string[] = []) {
  const registry = registerTools(saveTools({
    scope: { saveId: state.saveId, createdAt: state.createdAt }, settings: defaultSettings,
    game: async () => ({ state, draft: worldDraft() }), question: '', secrets, allowDiary: false, allowRequestContent: false,
  }));
  const signal = new AbortController().signal;
  return {
    registry,
    read: (path = '', paging = {}) => registry.find('save_query')!.run({ path, ...paging }, signal),
    find: (query: string, options = {}) => registry.find('save_find')!.run({ query, ...options }, signal),
  };
}

it('按正式存档最小单位读取多币种、资产与债务，保留零、未定、缺失三种状态，绝不取草稿候选', async () => {
  const state = npcRemovalGame();
  state.economy.currencies.KWD = builtInCurrencies.KWD;
  state.economy.balances.KWD = { cash: 10203, onlineBalance: null };
  state.economy.currencies.JPY = builtInCurrencies.JPY;
  state.economy.balances.JPY = { cash: 0 };
  const before = structuredClone(state);
  const { read, find, registry } = tools(state);
  expect(registry.capabilities).toEqual(declaration.capabilities);
  expect(registry.capabilities.every(item => item.kind === 'read')).toBe(true);
  expect(await read('variable:/economy/balances/KWD/cash')).toMatchObject({
    evidence: { layer: 'save', kind: 'live', references: ['/economy/balances/KWD/cash'] },
    data: { value: 10203, formatted: '10.203 KWD' },
  });
  expect((await read('/economy/balances/KWD/onlineBalance')).data).toMatchObject({ value: null });
  expect((await read('/economy/balances/JPY/cash')).data).toMatchObject({ value: 0, formatted: '0 JPY' });
  expect((await read('/economy/balances/JPY/onlineBalance')).evidence.kind).toBe('missing');
  expect((await read('/economy/debts/mortgage/outstanding')).data).toMatchObject({ value: 41200000, formatted: '412,000.00 元' });
  expect((await read('/economy/incomes/royalty/amount')).data).toMatchObject({ value: 150000, formatted: '1,500.00 元' });
  expect((await find('临江公寓', { domain: '经济' })).evidence.references).toContain('/economy/properties/flat/name');
  expect((await find('mortgage', { referencesOnly: true })).data).toMatchObject({
    rows: [{ path: '/economy/properties/flat/mortgageDebtId', match: 'reference', ownerPath: '/economy/properties/flat' }],
  });
  expect((await find('flat', { referencesOnly: true })).evidence.references).toContain('/economy/debts/mortgage/collateralAssetIds/0');
  expect((await find('SpendFunds')).evidence.kind).toBe('missing');
  expect(state).toEqual(before);
});

it('同名、别名和关联 ID 可按范围定位，不用字符串提及替代引用', async () => {
  const state = npcRemovalGame();
  state.npc.old.name = state.npc.colleague.name;
  state.npc.old.aliases = ['旧友'];
  state.npc.old.relationshipText = 'colleague';
  const { read, find } = tools(state);
  expect((await find('许舟', { domain: 'variable-npc' })).evidence.references)
    .toEqual(expect.arrayContaining(['/npc/old/name', '/npc/colleague/name']));
  expect((await find('旧友', { domain: '人物' })).data).toMatchObject({
    rows: [{ path: '/npc/old/aliases/0', ownerPath: '/npc/old' }],
  });
  const links = await find('colleague', { referencesOnly: true, limit: 24 });
  expect(links.evidence.references).not.toContain('/npc/old/relationshipText');
  expect(links.evidence.references).toEqual(expect.arrayContaining([
    '/items/spare/ownerRef/id', '/tasks/delivery/actorRef/id', '/events/handoff/actorRefs/0/id',
    '/organizations/business/keyNpcIds/0', '/npc/core/relationshipNetwork/0/npcId',
  ]));
  expect((await find('colleague', { domain: '历史', referencesOnly: true })).evidence.references)
    .toContain('/timeline/0/actorRefs/0/id');
  expect((await read('/npc/colleague/memories/0')).data).toMatchObject({
    rows: expect.arrayContaining([expect.objectContaining({ path: '/npc/colleague/memories/0/visibility', value: 'npc_private' })]),
  });
  expect((await read('/harem/children/0/parentNpcId')).data).toMatchObject({ value: 'partner' });
  expect((await read('/locations/chongqing/name')).data).toMatchObject({ value: '重庆' });
});

it('通过同一工具读取联系人、私聊、群聊、朋友圈、小黑书和绑定系统，并逐页查看对象', async () => {
  const state = npcRemovalGame();
  state.phone.topics.push({
    id: 'topic-id', turnId: 'evening', at: state.worldClock, title: '沿江夜跑', summary: '跑团见闻',
    expiresAt: '2026-10-20T08:00:00+08:00', related: false,
  });
  state.system = initializeSystem(createSystemConfig('checkin'));
  const { read, find } = tools(state);
  expect((await read('/contactNpcIds/2')).data).toMatchObject({ value: 'colleague' });
  expect((await find('上衣已送到', { domain: '手机' })).evidence.references).toContain('/phone/threads/colleague/messages/0/text');
  expect((await find('有空再联系', { domain: '/phone/groups' })).evidence.references)
    .toContain('/phone/groups/00000000-0000-4000-8000-000000000701/history/1/action/text');
  expect((await find('历史动态', { domain: 'phone' })).evidence.references).toContain('/phone/moments/0/text');
  expect((await find('colleague', { domain: '/phone/moments', referencesOnly: true })).evidence.references)
    .toContain('/phone/moments/0/author/id');
  expect((await find('沿江夜跑', { domain: '手机' })).evidence.references).toContain('/phone/topics/0/title');
  expect((await read('/system/stats/0/value')).data).toMatchObject({ value: 30 });
  expect((await find('打卡签到系统')).evidence.references).toContain('/system/name');
  const root = await read('', { limit: 2 });
  expect(root.data).toMatchObject({ nextOffset: 2, offset: 0 });
  expect(root.evidence.references).toHaveLength(2);
  expect(JSON.stringify(root)).not.toContain('跑团见闻');
  expect((await read('/system/stats', { limit: 1, offset: 1 })).data).toMatchObject({ rows: [{ id: 'streak' }], total: 2 });
});

it('新增定义经目录模板定位真实字段，未知模块、数组及转义路径均可续读', async () => {
  const schema = z.object({ expedition: z.object({ '路线/甲~乙': z.array(z.object({ destination: z.string() })) }) });
  const entries = schemaEntries({ kind: 'variable', schema, source: 'test-only' });
  const future = schema.parse({ expedition: { '路线/甲~乙': [{ destination: '北站' }, { destination: '码头' }] } });
  const { read, find } = tools({ ...game(), ...future });
  const path = '/expedition/路线~1甲~0乙/1/destination';
  const id = 'variable:/expedition/路线~1甲~0乙/*/destination';
  expect(createSearch(entries)('variable:' + path)[0]?.id).toBe(id);
  expect((await find(id, { limit: 1 })).data).toMatchObject({ total: 2, nextOffset: 1 });
  expect((await find(id, { offset: 1 })).data).toMatchObject({ rows: [{ path, knowledgeQuery: 'variable:' + path }] });
  expect((await find('码头', { domain: 'expedition' })).evidence.references).toContain(path);
  expect((await read(path)).data).toMatchObject({ value: '码头' });
  expect((await find(id.replace('expedition', 'other'), { domain: '/expedition/路线~1甲~0乙' })).evidence.kind).toBe('missing');
  expect((await read('/expedition/constructor')).evidence.kind).toBe('missing');
  expect((await read('/npc/bad~2')).evidence.kind).toBe('missing');
});

it('保留伴侣共同经历，直达、祖先、域和通配查询都不会暴露日记或可还原命令', async () => {
  const { after } = diaryArchive(2);
  after.appliedCommands.push({ commandId: 'settled', turnId: after.journal[0].turnId, fingerprint: '不可还原原文' });
  const { read, find } = tools(GameStateSchema.parse(after));
  expect((await find('PL_ARCHIVE_history', { domain: '伴侣' })).evidence.references)
    .toContain('/pureLove/segments/PL_ARCHIVE_segment/history/0/reason');
  for (const result of await Promise.all([
    read('/pureLove/diaries/0/body'), read('/appliedCommands/0/fingerprint'), find('手写纪念'),
    find('body', { domain: '/pureLove/diaries/0' }), find('variable:/pureLove/diaries/*/body'), find('不可还原原文'),
  ])) expect(result.evidence.kind).toBe('missing');
  for (const result of await Promise.all([read('/pureLove'), read('/appliedCommands/0'), find('PL_ARCHIVE')])) {
    expect(JSON.stringify(result)).not.toMatch(/手写纪念|diaries|不可还原原文|fingerprint/);
  }
});

it('在文本分页和搜索摘录前脱敏，保留 Unicode 字符与后续位置', async () => {
  const state = Object.assign(game(), { mod: { apiKey: '从不返回' } });
  const secret = 'test-private-credential';
  state.protagonist.background = '山🌊' + secret + '海'.repeat(200);
  const { read, find } = tools(state, [secret]);
  const path = '/protagonist/background';
  expect((await read(path, { limit: 2 })).data).toMatchObject({ value: '山🌊', nextOffset: 2 });
  expect(JSON.stringify(await read(path, { offset: 2, limit: 10 }))).not.toContain('test-pri');
  expect(JSON.stringify(await find('海'))).not.toContain(secret);
  expect((await find('test-pri')).evidence.kind).toBe('missing');
  expect((await read('/mod/apiKey')).evidence.kind).toBe('missing');
  expect((await find('从不返回')).evidence.kind).toBe('missing');
});
