import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { cnCitiesIn, cnCityRegion, cnProvinces, findCnCity, searchCnCities } from '../domain/cities/catalog';
import { cnCitySource } from '../domain/cities/cnCitySource';
import { CurrencyRegistrySchema, formatAmount, parseAmount, taiwanDollar } from '../domain/economy/money';
import { playerValuationEntries, valueHoldings } from '../domain/economy/exchange';
import { OpeningCityProfileSchema, cityIntroLength, officialCityForCode, officialCityIds, openingCities, openingCityContext, openingCityIdentity } from '../domain/openingCity';
import { backupSummary, parseBackup, serializeBackup } from '../services/storage/backup';
import { GameStateSchema } from '../domain/state';
import { CreationSchema, buildCreationState, creationCityChoice, creationCityName, creationStep, newCreation, validateStep } from '../ui/creation/model';
import type { Creation } from '../ui/creation/model';
import { applyOpeningPack, openingSettings } from '../ui/creation/openingPacks';
import { defaultSettings } from '../ui/settings/model';
import { sharedContext } from '../prompts/sharedContext';
import { SaveRepository } from '../services/storage/saveRepository';
import { cityVisual } from '../ui/home/cityVisual';
import { CITY, CITY_TICKET_META, ORDER, customSkyline, skyline } from '../ui/home/skyline';
import { deriveAtmosphere, locationText } from '../ui/game/atmosphere';
import { AiClient } from '../services/ai/client';
import { completeCreation } from '../services/ai/creationCompletion';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { readPromptResource } from '../prompts/loader';
import { promptManifest } from '../prompts/manifest';

const person = { name: '林舟', age: '30', gender: '男性', appearance: '', personality: '' };
function form(patch: Partial<Creation> = {}): Creation {
  return { ...newCreation(), person, customProfession: '记者', ...patch };
}
const suzhou = { id: 'cn-320500', name: '苏州', region: '江苏' };

describe('行政区划城市目录', () => {
  it('目录保留大陆 31 个地区及港澳，台湾独立列出；代码唯一', () => {
    const all = cnProvinces().flatMap(cnCitiesIn);
    expect(all.length).toBeGreaterThan(650);
    expect(new Set(all.map(city => city.id)).size).toBe(all.length);
    expect(all.every(city => /^cn-\d{6}$/u.test(city.id) && !/自治|盟$|地区$/u.test(city.name))).toBe(true);
    expect(cnProvinces().slice(0, -3)).toEqual(cnCitySource.map(([province]) => province));
    expect(cnCitySource).toHaveLength(31);
    expect(cnProvinces().slice(-3)).toEqual(['香港', '澳门', '台湾']);
    expect(all.filter(city => city.level === 3).map(city => city.id)).toEqual(['cn-810000', 'cn-820000']);
    expect(cnCitySource.some(([province]) => /香港|澳门|台湾/u.test(province))).toBe(false);
  });
  it('完整收录台湾 22 县市，简繁可查，并区分同名的县和市', () => {
    const cities = cnCitiesIn('台湾');
    expect(cities.map(city => city.name)).toEqual([
      '臺北市', '新北市', '桃園市', '臺中市', '臺南市', '高雄市', '基隆市', '新竹市', '嘉義市',
      '宜蘭縣', '新竹縣', '苗栗縣', '彰化縣', '南投縣', '雲林縣', '嘉義縣', '屏東縣',
      '臺東縣', '花蓮縣', '澎湖縣', '金門縣', '連江縣',
    ]);
    expect(cities.map(city => city.id)).toEqual([
      'cn-963000', 'cn-965000', 'cn-968000', 'cn-966000', 'cn-967000', 'cn-964000',
      'cn-910017', 'cn-910018', 'cn-910020', 'cn-910002', 'cn-910004', 'cn-910005',
      'cn-910007', 'cn-910008', 'cn-910009', 'cn-910010', 'cn-910013', 'cn-910014',
      'cn-910015', 'cn-910016', 'cn-909020', 'cn-909007',
    ]);
    expect(cities.map(cnCityRegion)).toEqual([
      ...Array(6).fill('台湾 · 直辖市'), ...Array(3).fill('台湾 · 市'), ...Array(13).fill('台湾 · 县'),
    ]);
    for (const city of cities) {
      const region = cnCityRegion(city);
      expect(searchCnCities(city.name)).toContain(city);
      expect(creationCityChoice(form({ city: 'custom', customCity: { id: city.id, name: city.name, region } })))
        .toEqual({ id: city.id, name: city.name, profile: { name: city.name, region } });
    }
    expect(searchCnCities('臺灣地區')).toEqual(cities);
    expect(searchCnCities('台北')).toEqual([findCnCity('cn-963000')]);
    expect(searchCnCities('连江县')).toContain(findCnCity('cn-909007'));
    expect(searchCnCities('嘉义市')).toEqual([findCnCity('cn-910020')]);
    expect(searchCnCities('嘉义县')).toEqual([findCnCity('cn-910010')]);
    expect(searchCnCities('新竹')).toEqual([findCnCity('cn-910018'), findCnCity('cn-910004')]);
  });
  it('地区文字：直辖市、地级市写省份、县级市带上级', () => {
    expect(cnCityRegion(findCnCity('cn-110000')!)).toBe('直辖市');
    expect(cnCityRegion(findCnCity('cn-320500')!)).toBe('江苏');
    const kunshan = searchCnCities('昆山')[0];
    expect(kunshan).toMatchObject({ level: 2, province: '江苏', parent: '苏州' });
    expect(cnCityRegion(kunshan)).toBe('江苏 · 苏州');
  });
  it('搜索：名字开头优先，其次包含；输入省份名列出该省城市', () => {
    expect(searchCnCities('苏')[0].name).toBe('苏州');
    expect(searchCnCities('江苏').map(city => city.name)).toContain('无锡');
    expect(searchCnCities('江苏省').map(city => city.name)).toContain('无锡');
    expect(searchCnCities('  ')).toEqual([]);
    expect(searchCnCities('不存在的城市')).toEqual([]);
  });
  it('官方八城的代码都在目录里，并能映射回官方身份', () => {
    for (const id of officialCityIds) {
      const city = findCnCity(`cn-${openingCities[id].code}`);
      expect(city?.name, id).toBe(openingCities[id].name);
      expect(officialCityForCode(openingCities[id].code)).toBe(id);
    }
    expect(officialCityForCode('320500')).toBeUndefined();
  });
});

describe('创角写入城市身份', () => {
  it.each(officialCityIds)('官方城市 %s：身份、标题、地点根节点，不写自定义快照', id => {
    const state = buildCreationState(form({ city: id, customCity: suzhou, cityIntro: '不会被写入' }), defaultSettings());
    expect(state.openingCityId).toBe(id);
    expect(state.openingCityProfile).toBeUndefined();
    expect(state.title).toBe(`林舟 · ${openingCities[id].name}`);
    expect(state.locations[id]).toEqual({ id, name: openingCities[id].name, parentId: 'china' });
    expect(state.protagonist.locationId).toBe(id);
  });
  it('自定义城市：身份是区划代码，快照名称、地区与可选介绍，程序建好城市地点', () => {
    const state = buildCreationState(form({ city: 'custom', customCity: suzhou, cityIntro: '  古城水巷与园区并存。  ' }), defaultSettings());
    expect(state.openingCityId).toBe('cn-320500');
    expect(state.openingCityProfile).toEqual({ name: '苏州', region: '江苏', intro: '古城水巷与园区并存。' });
    expect(state.title).toBe('林舟 · 苏州');
    expect(state.locations['cn-320500']).toEqual({ id: 'cn-320500', name: '苏州', parentId: 'china' });
    expect(buildCreationState(form({ city: 'custom', customCity: suzhou, cityIntro: ' ' }), defaultSettings()).openingCityProfile)
      .toEqual({ name: '苏州', region: '江苏' });
  });
  it.each([
    ['香港', 'cn-810000', 'HKD', '特别行政区', '香港特别行政区'],
    ['澳门', 'cn-820000', 'MOP', '特别行政区', '澳门特别行政区'],
    ['連江縣', 'cn-909007', 'TWD', '台湾 · 县', '連江縣'],
  ])('%s 从自选目录到开局包与备份，仅推荐本地货币', async (name, id, currencyId, region, query) => {
    const customCity = { id, name, region };
    const original = form({ step: creationStep.confirm, city: 'custom', customCity, cityIntro: '玩家自己的城市资料。',
      openingPreference: '请保留已实际持有的美元，不要兑换。' });
    expect(searchCnCities(query)).toEqual([findCnCity(id)]);
    const pack = JSON.parse(JSON.stringify({ version: 1, id: crypto.randomUUID(), name, settings: openingSettings(original) }));
    const applied = applyOpeningPack(pack);
    expect(applied).toMatchObject({ customCity, cityIntro: original.cityIntro, openingPreference: original.openingPreference });
    const state = buildCreationState(applied, defaultSettings());
    expect(state.openingCityId).toBe(id);
    expect(state.economy.balances).toEqual({});
    expect(state.economy.currencies[currencyId]?.id).toBe(currencyId);
    expect(openingCityContext(state)?.currencySuggestion).toContain(currencyId);
    expect(openingCityContext({ ...state, openingInitializationPending: false })).not.toHaveProperty('currencySuggestion');
    const backup = await serializeBackup([{ state, summary: backupSummary(state) }], '城市测试');
    const { entries } = await parseBackup(backup);
    expect(entries[0].ok && entries[0].state.openingCityProfile).toEqual(state.openingCityProfile);
    expect(entries[0].ok && entries[0].state.openingCityId).toBe(id);
    expect(entries[0].ok && entries[0].state.economy).toEqual(state.economy);
  });
  it('台湾新档以两位小数登记新台币，旧档已登记的自定义 TWD 可原样读取', () => {
    const state = buildCreationState(form({ city: 'custom',
      customCity: { id: 'cn-963000', name: '臺北市', region: '台湾 · 直辖市' },
    }), defaultSettings());
    expect(state.economy.currencies.TWD).toEqual({ id: 'TWD', name: '新台币', symbol: 'NT$', precision: 2 });
    const amount = parseAmount('1250.75', taiwanDollar);
    expect(amount).toEqual({ currencyId: 'TWD', minor: 125075 });
    expect(formatAmount(amount, state.economy.currencies)).toBe('1,250.75 TWD');
    const old = { TWD: { id: 'TWD', name: '新台幣', symbol: 'NT$', precision: 0 } };
    const prior = buildCreationState(form(), defaultSettings());
    const legacy = { ...prior.economy, currencies: { ...prior.economy.currencies, ...old }, balances: { TWD: { cash: 1250 } } };
    expect(CurrencyRegistrySchema.parse(old)).toEqual(old);
    expect(GameStateSchema.parse({ ...prior, economy: legacy }).economy).toEqual(legacy);
  });
  it('不同币种支持原币估值及只读折合，改换地点不会重估新台币资产', () => {
    const state = buildCreationState(form({ city: 'custom',
      customCity: { id: 'cn-963000', name: '臺北市', region: '台湾 · 直辖市' },
    }), defaultSettings());
    state.economy.balances = { TWD: { cash: 32000 }, USD: { onlineBalance: 8000 } };
    state.economy.properties.home = {
      id: 'home', name: '臺北市公寓', kind: 'property', ownerRef: { kind: 'protagonist', id: state.protagonist.id },
      locationId: 'cn-963000', estimatedValue: 320000, currencyId: 'TWD',
      source: '自有房产', statusText: '持有', ownershipText: '个人所有',
    };
    const economy = structuredClone(state.economy);
    state.locations['cn-810000'] = { id: 'cn-810000', name: '香港' };
    state.protagonist.locationId = 'cn-810000';
    const entries = playerValuationEntries(state);
    expect(entries.find(entry => entry.id === 'home')).toMatchObject({ currencyId: 'TWD', minor: 320000 });
    expect(valueHoldings(state.economy.currencies, entries, 'USD', [{
      fromCurrencyId: 'TWD', toCurrencyId: 'USD', rate: '0.03125',
      asOf: state.worldClock, source: 'player', note: '玩家提供的报价',
    }])).toMatchObject({ complete: true, totalMinor: '19000' });
    expect(state.economy).toEqual(economy);
    expect(state.openingCityId).toBe('cn-963000');
  });
  it('未选城市、目录外代码、超长介绍都不能通过城市步骤', () => {
    expect(() => validateStep(form({ city: 'custom' }), creationStep.city)).toThrow('请选择一座自定义城市');
    expect(() => validateStep(form({ city: 'custom', customCity: { ...suzhou, id: 'cn-999999' } }), creationStep.city)).toThrow('请选择一座自定义城市');
    expect(() => validateStep(form({ city: 'custom', customCity: suzhou, cityIntro: '字'.repeat(401) }), creationStep.city)).toThrow('400');
    expect(() => validateStep(form({ city: 'custom', customCity: suzhou, cityIntro: '' }), creationStep.city)).not.toThrow();
    expect(creationCityName(form({ city: 'custom' }))).toBe('');
    expect(creationCityName(form({ city: 'sanya' }))).toBe('三亚');
  });
  it('开局包带着自定义城市与介绍往返，套用时不重新生成', () => {
    const settings = openingSettings(form({ step: creationStep.confirm, city: 'custom', customCity: suzhou, cityIntro: '园林与工业园区。' }));
    const applied = applyOpeningPack({ version: 1, id: crypto.randomUUID(), name: '苏州开局', settings });
    expect(applied).toMatchObject({ city: 'custom', customCity: suzhou, cityIntro: '园林与工业园区。' });
    expect(buildCreationState(applied, defaultSettings()).openingCityProfile?.intro).toBe('园林与工业园区。');
  });
});

describe('城市介绍字数口径一致', () => {
  const emoji = '🏙️'.replace('\uFE0F', ''); // 单个码点、两个 UTF-16 单元
  it('统一按去掉首尾空白后的 Unicode 字符计数', () => {
    expect(cityIntroLength(`  ${emoji.repeat(3)}江南  `)).toBe(5);
    expect(emoji.repeat(400).length).toBe(800);
  });
  it('城市步骤、建档与存档字段同一口径：400 个 Emoji 能建档，401 个三处都拒绝', () => {
    const ok = form({ city: 'custom', customCity: suzhou, cityIntro: emoji.repeat(400) });
    expect(() => validateStep(ok, creationStep.city)).not.toThrow();
    expect(buildCreationState(ok, defaultSettings()).openingCityProfile?.intro).toBe(emoji.repeat(400));
    expect(OpeningCityProfileSchema.safeParse({ name: '苏州', region: '江苏', intro: emoji.repeat(400) }).success).toBe(true);
    const long = form({ city: 'custom', customCity: suzhou, cityIntro: emoji.repeat(401) });
    expect(() => validateStep(long, creationStep.city)).toThrow('400');
    expect(() => buildCreationState(long, defaultSettings())).toThrow('400');
    expect(OpeningCityProfileSchema.safeParse({ name: '苏州', region: '江苏', intro: emoji.repeat(401) }).success).toBe(false);
  });
  it('超长粘贴不影响草稿保存与恢复，只在城市步骤提示', () => {
    const pasted = form({ city: 'custom', customCity: suzhou, cityIntro: '长'.repeat(20000) });
    const restored = CreationSchema.parse(JSON.parse(JSON.stringify(pasted)));
    expect(restored.cityIntro).toHaveLength(20000);
    expect(() => validateStep(restored, creationStep.city)).toThrow('400');
    expect(() => validateStep({ ...restored, cityIntro: `  ${'字'.repeat(400)}\n ` }, creationStep.city)).not.toThrow();
  });
});

describe('建档以本地城市目录为准', () => {
  it('草稿或开局包里的名称、地区被改过时，按区划代码从目录取', () => {
    const tampered = form({ city: 'custom', customCity: { id: 'cn-320500', name: '伪造城', region: '火星' }, cityIntro: '介绍' });
    expect(creationCityChoice(tampered)).toMatchObject({ id: 'cn-320500', name: '苏州', profile: { name: '苏州', region: '江苏', intro: '介绍' } });
    const state = buildCreationState(tampered, defaultSettings());
    expect(state.title).toBe('林舟 · 苏州');
    expect(state.locations['cn-320500'].name).toBe('苏州');
    expect(creationCityName(tampered)).toBe('苏州');
    const kunshan = buildCreationState(form({ city: 'custom', customCity: { id: searchCnCities('昆山')[0].id, name: '昆山', region: '错的' } }), defaultSettings());
    expect(kunshan.openingCityProfile).toEqual({ name: '昆山', region: '江苏 · 苏州' });
  });
  it('目录里的官方八城映射回官方身份，不写自定义快照', () => {
    for (const id of officialCityIds) {
      const state = buildCreationState(form({ city: 'custom', customCity: { id: `cn-${openingCities[id].code}`, name: '随便', region: '随便' }, cityIntro: '不会写入' }), defaultSettings());
      expect(state.openingCityId, id).toBe(id);
      expect(state.openingCityProfile).toBeUndefined();
      expect(state.locations[id].name).toBe(openingCities[id].name);
    }
  });
  it('开局包带着被改过的名称套用，建档仍以目录为准', () => {
    const settings = openingSettings(form({ step: creationStep.confirm, city: 'custom', customCity: suzhou }));
    const pack = { version: 1 as const, id: crypto.randomUUID(), name: '改过的包', settings: { ...settings, customCity: { id: 'cn-320500', name: '别名', region: '别处' } } };
    expect(buildCreationState(applyOpeningPack(pack), defaultSettings()).openingCityProfile).toEqual({ name: '苏州', region: '江苏' });
  });
});

describe('存档兼容', () => {
  const custom = () => buildCreationState(form({ city: 'custom', customCity: suzhou }), defaultSettings());
  it('自定义快照必须配自定义身份；官方或空身份带快照会被拒绝', () => {
    expect(GameStateSchema.safeParse(custom()).success).toBe(true);
    expect(GameStateSchema.safeParse({ ...custom(), openingCityId: 'chongqing' }).success).toBe(false);
    expect(GameStateSchema.safeParse({ ...custom(), openingCityId: null }).success).toBe(false);
    expect(GameStateSchema.safeParse({ ...custom(), openingCityProfile: { name: '苏州', region: '江苏', extra: 1 } }).success).toBe(false);
  });
  it('身份解析：官方城市取版本内置介绍，自定义城市取快照；缺快照按未知处理', () => {
    expect(openingCityIdentity({ openingCityId: 'hangzhou' })).toMatchObject({ kind: 'official', key: 'hz', name: '杭州', region: '浙江' });
    expect(openingCityIdentity(custom())).toMatchObject({ kind: 'custom', key: 'custom', name: '苏州', seal: '苏', seed: 320500 });
    expect(openingCityIdentity({ openingCityId: 'cn-320500' })).toBeUndefined();
    expect(openingCityIdentity({ openingCityId: null })).toBeUndefined();
  });
  let repo: SaveRepository;
  beforeEach(async () => { repo = await SaveRepository.open('city-expansion', new IDBFactory()); });
  afterEach(() => { repo.close(); vi.restoreAllMocks(); });
  it('存档列表带出城市身份与快照，首页票面按身份显示城市', async () => {
    const created = await repo.create(custom());
    expect((await repo.load(created.saveId)).openingCityProfile).toEqual({ name: '苏州', region: '江苏' });
    const [summary] = await repo.list();
    expect(summary).toMatchObject({ status: 'readable', openingCityId: 'cn-320500', openingCityProfile: { name: '苏州' } });
    expect(cityVisual(summary as never)).toMatchObject({ key: 'custom', name: '苏州', seal: '苏', tint: '#B59A73' });
  });
  it('旧存档只认标题后缀；新身份优先于标题', () => {
    expect(cityVisual({ title: '人物 · 重庆' })?.key).toBe('cq');
    expect(cityVisual({ title: '人物 · 重庆', openingCityId: 'sanya' })?.key).toBe('sy');
    expect(cityVisual({ title: '人物 · 苏州', openingCityId: 'cn-320500' })).toBeUndefined();
  });
});

describe('生成上下文', () => {
  it('OPENING_CITY 只读注入一次；SAVE_STATE 不重复自定义快照', () => {
    const state = buildCreationState(form({ city: 'custom', customCity: suzhou, cityIntro: '古城水巷。' }), defaultSettings());
    const context = sharedContext(state, 10, '', false);
    expect(context.OPENING_CITY).toEqual({ name: '苏州', region: '江苏', source: '玩家自选城市', intro: '古城水巷。' });
    expect(context.SAVE_STATE).not.toHaveProperty('openingCityProfile');
    expect(context.SAVE_STATE.openingCityId).toBe('cn-320500');
  });
  it('官方城市带版本介绍；无身份的旧档不注入', () => {
    const state = buildCreationState(form({ city: 'beijing' }), defaultSettings());
    expect(sharedContext(state, 10, '', false).OPENING_CITY).toEqual({ name: '北京', region: '直辖市', source: '官方城市', intro: openingCities.beijing.intro });
    expect(openingCityContext({ openingCityId: null })).toBeUndefined();
    expect(sharedContext({ ...state, openingCityId: null }, 10, '', false)).not.toHaveProperty('OPENING_CITY');
  });
  it('公共世界书不再限定四城，并说明 OPENING_CITY 只是起点背景', async () => {
    const worldview = await readPromptResource('worldbooks.heijin.worldview');
    expect(worldview).not.toContain('初始城市限定');
    for (const name of ['北京', '杭州', '长沙', '三亚', 'OPENING_CITY', '不是当前所在地']) expect(worldview).toContain(name);
  });
});

describe('城市介绍 AI 补全', () => {
  function setup(reply: string) {
    const map = new Map<string, string>();
    const store = { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value); }, removeItem: (key: string) => { map.delete(key); } };
    const vault = new CredentialVault(store, store), config = defaultAiConfig();
    const channel = { ...newChannel('openai'), baseUrl: 'https://creation.mock.invalid/v1', defaultModel: 'story-model' };
    config.channels = [channel]; config.routes.story = { channelId: channel.id, modelId: 'story-model' };
    vault.set(channel.id, 'fixture-city-token');
    const transport = vi.fn<typeof fetch>(async () => Response.json({ choices: [{ message: { content: reply }, finish_reason: 'stop' }] }));
    return { config, vault, transport };
  }
  const input = { kind: 'city' as const, person: { name: '林舟', age: '30', gender: '男性' }, cityName: '苏州', cityRegion: '江苏', cityIntro: '' };
  it.each([
    ['苏州', '江苏', '江南水乡与工业园区并存的城市。'],
    ['澎湖縣', '台湾 · 县', '港口、岛间交通与沿海聚落交织。'],
  ])('%s 城市补全只发送一次城市与基础世界观资料，不带人物信息', async (cityName, cityRegion, text) => {
    const { config, vault, transport } = setup(text);
    const result = await completeCreation({ ...input, cityName, cityRegion }, config, vault,
      { signal: new AbortController().signal }, new AiClient(transport));
    expect(result).toEqual({ kind: 'city', text });
    expect(transport).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(transport.mock.calls[0][1]?.body));
    expect(body.messages[0].content).toBe(await readPromptResource('creation.city'));
    expect(JSON.parse(body.messages[1].content)).toEqual({ foundation:{official:[expect.any(String),expect.any(String)],books:[]}, cityName, cityRegion, cityIntro: '' });
    expect(promptManifest.modules.find(module => module.id === 'creation.city')).toMatchObject({ activation: 'creation-action', category: 'creation' });
  });
  it('没有城市名不发请求；带围栏的城市介绍正常回填', async () => {
    const { config, vault, transport } = setup('```\n介绍\n```');
    await expect(completeCreation({ ...input, cityName: ' ' }, config, vault, { signal: new AbortController().signal }, new AiClient(transport))).rejects.toMatchObject({ code: 'configuration' });
    expect(transport).not.toHaveBeenCalled();
    await expect(completeCreation(input, config, vault, { signal: new AbortController().signal }, new AiClient(transport))).resolves.toEqual({ kind: 'city', text: '介绍' });
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

describe('新四城定稿文案', () => {
  const final = {
    beijing: ['BEIJING · 帝都', '权力 · 人脉 · 底蕴', '古老皇城与现代都市交相辉映'],
    hangzhou: ['HANGZHOU · 钱塘', '江南 · 科技 · 新贵', '西湖烟雨与钱塘潮声之间'],
    changsha: ['CHANGSHA · 夜城', '霓虹 · 娱乐 · 烟火', '湘江穿城而过'],
    sanya: ['SANYA · 鹿城', '海风 · 度假 · 奢华', '椰林、碧海与绵延的海岸线'],
  } as const;
  it('英文标识、关键词与介绍在创角、首页和车票上一致；别称不再用京城、星城', () => {
    for (const [id, [english, keywords, intro]] of Object.entries(final) as [keyof typeof final, readonly string[]][]) {
      const city = openingCities[id], alias = english.split(' · ')[1];
      expect(city.english).toBe(english);
      expect(city.label).toBe(`${alias} · ${keywords}`);
      expect(city.intro.startsWith(intro)).toBe(true);
      expect(CITY[city.key][2]).toBe(keywords);
      expect(cityVisual({ openingCityId: id })?.keywords).toBe(keywords);
    }
    expect(CITY_TICKET_META.cs.seal).toBe('夜');
    expect(JSON.stringify(openingCities)).not.toMatch(/京城|星城/);
  });
  it('原四城文案不变', () => {
    expect([openingCities.chongqing.english, openingCities.shanghai.english, openingCities.harbin.english, openingCities.guangzhou.english])
      .toEqual(['CHONGQING · 山城', 'SHANGHAI · 魔都', 'HARBIN · 冰城', 'GUANGZHOU · 羊城']);
    expect([CITY.cq[2], CITY.sh[2], CITY.hrb[2], CITY.gz[2]]).toEqual(['山城 · 江雾 · 轻轨', '外滩 · 霓虹 · 江风', '冰雪 · 圆顶 · 长街', '早茶 · 榕荫 · 珠江']);
  });
  it('官方介绍只经 OPENING_CITY 进入生成，别称和关键词不进上下文', () => {
    const context = openingCityContext({ openingCityId: 'changsha' });
    expect(context).toEqual({ name: '长沙', region: '湖南', source: '官方城市', intro: openingCities.changsha.intro });
    expect(JSON.stringify(context)).not.toMatch(/夜城|霓虹 · 娱乐/);
  });
});

describe('城市美术', () => {
  it('八座官方城市都有剪影、名称、关键词；顺序原四城在前', () => {
    expect(ORDER).toEqual(['cq', 'sh', 'hrb', 'gz', 'bj', 'hz', 'cs', 'sy']);
    for (const key of ORDER) {
      expect(CITY[key]).toHaveLength(3);
      expect(skyline(key)).toMatch(/^<svg viewBox="0 0 1200 160"/u);
      expect(skyline(key)).not.toMatch(/NaN|undefined|Infinity/u);
    }
  });
  it('自定义城市剪影按代码确定：同城相同、异城不同', () => {
    expect(customSkyline(320500)).toBe(customSkyline(320500));
    expect(customSkyline(320500)).not.toBe(customSkyline(330200));
    expect(customSkyline(110000)).not.toMatch(/NaN|undefined|Infinity/u);
  });
  it('氛围与场景文字识别自定义城市节点', () => {
    const state = buildCreationState(form({ city: 'custom', customCity: suzhou }), defaultSettings());
    expect(deriveAtmosphere(state).city).toBe('custom');
    const locations = { ...state.locations, road: { id: 'road', name: '平江路', parentId: 'cn-320500' } };
    expect(locationText(locations, 'road')).toMatchObject({ name: '平江路', city: '苏州' });
  });
});
