import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { confirmManualCity, type InternationalCity } from '../domain/cities/international';
import { internationalCurrencySuggestion, internationalCurrencyWindows } from '../domain/cities/currency';
import currencyData from '../domain/cities/currencyData.json';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { officialCityIds, openingCityContext } from '../domain/openingCity';
import { validateVariableEdit } from '../domain/playerVariables';
import { openingTimeBase, openingTimeContext, openingTimeSelection, openingTimeZone, parseOpeningTimeFact, pendingOpeningClock } from '../domain/openingTime';
import { storyGuideRawLimit } from '../domain/state';
import { settleTurn } from '../domain/turnCommit';
import { projectTurn } from '../domain/turnProjection';
import { AiClient } from '../services/ai/client';
import { readFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { SaveRepository } from '../services/storage/saveRepository';
import { parseStoryEnvelope, parseTextVariables } from '../services/validation/aiOutputs';
import { parsePartialVariables } from '../services/validation/partialOutputs';
import { openingSettlementIssue } from '../services/validation/turnCommit';
import { buildCreationState, createProfileSave, newCreation, type Creation } from '../ui/creation/model';
import { defaultSettings } from '../ui/settings/model';
import { TurnCoordinator } from '../workflows/turnCoordinator';
import { sentContext } from './fixtures/contextAssertions';
import { talentAi, talentJson } from './fixtures/talentAi';
import { submission } from './fixtures/turn';

function city(id: string, name: string, code: string, timeZone?: string): InternationalCity {
  return { id: 'geo-gn-' + id, name, region: code, geography: { source: 'geonames', dataVersion: '3.0.2',
    country: { code, name: code }, ...(timeZone ? { timeZone } : {}) } };
}
const tokyo = city('1850147', '東京', 'JP', 'Asia/Tokyo');
const london = city('2643743', 'London', 'GB', 'Europe/London');
const nyc = city('5128581', 'New York', 'US', 'America/New_York');
const sydney = city('2147714', 'Sydney', 'AU', 'Australia/Sydney');
const sofia = city('727011', 'София', 'BG', 'Europe/Sofia');
const panama = city('3703443', 'Panamá', 'PA', 'America/Panama');
function form(customCity: InternationalCity = tokyo): Creation {
  return { ...newCreation(), saveId: 'save-a', customProfession: '摄影师', city: 'custom', cityConfirmed: true, customCity,
    person: { name: '林舟', age: '28', gender: '女性', appearance: '', personality: '' } };
}
const pending = (city: InternationalCity) => buildCreationState(form(city), defaultSettings());
function prose(raw: string) {
  return '<正文>清晨，林舟推开街边的店门。</正文><短期记忆>林舟进了商店。</短期记忆><变量规划>' + raw + '</变量规划>';
}
const guide = (startAt: string, endAt = startAt) => JSON.stringify([{ group: 'time', subjectHint: 'time:opening', observedFact: { startAt, endAt } }]);
function opening(raw: string, timeZone?: string, variables = false) {
  const settings = defaultSettings();
  settings.prompts.actionOptions = false;
  settings.runtime.useVariableStage = variables;
  const envelope = parseStoryEnvelope(prose(raw), 'opening', settings, 1, true, true, true, [], false, timeZone);
  return rerollStory(createTurnDraft('save-a', 0, 'first', 'opening', '', variables, false, false), envelope.story);
}
const commands = (...lines: string[]) => '<thinking>开局</thinking><说明></说明><命令>\n' + lines.join('\n') + '\n</命令>';
const balance = (currencyId: string, amount: number) => 'set opening.initialState = ' +
  JSON.stringify({ balances: [{ account: { currencyId, kind: 'cash' }, amount }] });

describe('开局对象时钟', () => {
  const sample = { at: '2024-07-15T07:20:00+08:00', timeZone: 'Asia/Shanghai', locationId: 'shanghai', elapsedSeconds: 4500 };
  const domestic = () => buildCreationState({ ...form(), city: 'beijing' }, defaultSettings());
  const clock = (value: unknown) => 'set worldClock = ' + JSON.stringify(value);

  it.each([
    ['玩家原始命令', domestic, [sample]],
    ['只有 at', domestic, [{ at: sample.at }]],
    ['纽约夏令时起止双时钟，忽略上海地点与耗时', () => pending(nyc),
      [{ at: '2024-03-10T01:55:00-05:00' }, { ...sample, at: '2024-03-10T03:05:00-04:00' }]],
  ] as const)('%s 与等值字符串产生相同候选、投影和正式存档', async (_, create, values) => {
    const state = create(), draft = opening('[]', state.timeZone, true);
    const reply = (clocks: readonly unknown[]) => commands(balance('CNY', 550), ...clocks.map(clock));
    const strings = reply(values.map(value => value.at));
    const plain = await parsePartialVariables(strings, state, draft);
    const object = await parsePartialVariables(reply(values), state, draft);
    expect(object).toEqual(plain);
    const direct = await parseTextVariables(reply(values), state, draft);
    expect(direct).toEqual(await parseTextVariables(strings, state, draft));
    expect(direct.commands).toEqual(object.commands);
    expect(object.settlement?.skipped ?? []).toEqual([]);
    expect(object.commands.filter(c => c.type === 'SetWorldClock').map(c => c.worldClock)).toEqual(values.map(v => v.at));
    const withResult = (result: typeof object) => ({ ...draft,
      stageStatus: { ...draft.stageStatus, variables: 'ready' as const },
      variables: { storyRevision: 1, requestRevision: 0, candidateRevision: 1, validation: 'validated' as const, result } });
    expect(projectTurn(state, withResult(object))).toEqual(projectTurn(state, withResult(plain)));
    const saved = settleTurn(state, withResult(object), state.updatedAt);
    expect(saved).toEqual(settleTurn(state, withResult(plain), state.updatedAt));
    expect(saved).toMatchObject({ worldClock: values.at(-1)!.at, timeZone: state.timeZone, openingCityId: state.openingCityId,
      protagonist: { locationId: state.protagonist.locationId }, journal: [{ scene: { worldClock: values[0].at } }],
      economy: { balances: { CNY: { cash: 550 } } } });
    // 首回合照常把已确认的本地时区记录在起点，不采纳对象里的地理信息。
    const origin = state.protagonist.locationId;
    expect(saved.locations).toEqual({ ...state.locations, [origin]: { ...state.locations[origin], timeZone: state.timeZone } });
  });

  it('候选先取 at，再沿用字符串的日期分隔符规范化和 Variables 优先级', async () => {
    const state = domestic(), draft = opening(guide('2024-07-15T06:05:00+08:00'), state.timeZone, true);
    const parse = (value: unknown) => parsePartialVariables(commands(clock(value)), state, draft);
    const result = await parse({ at: sample.at.replace('T', ' ') });
    expect(result).toEqual(await parse(sample.at));
    expect(result.commands).toMatchObject([{ type: 'SetWorldClock', worldClock: sample.at }]);
  });

  it('开局不从说明或正文参考补全无效的显式时钟，仍检查日期、偏移及先后顺序', async () => {
    const state = domestic(), draft = opening(guide(sample.at), state.timeZone, true);
    for (const values of [
      [{ locationId: 'shanghai' }], [{ at: null }], [{ ...sample, at: '2024-02-30T07:20:00+08:00' }],
      [{ ...sample, at: '2024-07-15T07:20:00+09:00' }], [sample, { at: '2024-07-15T07:19:59+08:00' }],
    ]) {
      const text = commands(...values.map(clock)).replace('<说明></说明>', '<说明>07:20</说明>');
      await expect(parsePartialVariables(text, state, draft)).rejects.toMatchObject({ code: 'time_data' });
    }
    expect(state.worldClock).toBe(pendingOpeningClock);
  });

  it('旧开局保留正文确定的时钟，等值对象只应用一次，冲突仍拒绝', async () => {
    const state = domestic(), draft = opening(guide(sample.at), state.timeZone);
    const parse = (value: unknown) => parsePartialVariables(commands(clock(value)), state, draft);
    const result = await parse(sample);
    expect(result).toEqual(await parse(sample.at));
    expect(result.commands).toMatchObject([{ type: 'SetWorldClock', commandId: 'opening-clock:1', worldClock: sample.at }]);
    await expect(parse({ ...sample, at: '2024-07-15T07:21:00+08:00' })).rejects.toMatchObject({
      code: 'time_data', details: { domainRule: 'opening_clock_conflict', commandType: 'SetWorldClock' },
    });
  });
});

describe('开局时区由已确认身份提供', () => {
  it('国内八城、自选、港澳台均有时区，旧固定时钟不应用新夏令时', () => {
    for (const city of officialCityIds)
      expect(buildCreationState({ ...form(), city }, defaultSettings()).timeZone).toBe('Asia/Shanghai');
    for (const [id, timeZone] of [
      ['cn-320500', 'Asia/Shanghai'], ['cn-810000', 'Asia/Hong_Kong'],
      ['cn-820000', 'Asia/Macau'], ['cn-963000', 'Asia/Taipei'],
    ]) {
      const state = buildCreationState({ ...form(), customCity: { id, name: '旧名', region: '旧地区' } }, defaultSettings());
      expect(state.timeZone).toBe(timeZone);
    }
    const china = buildCreationState({ ...form(), city: 'beijing' }, defaultSettings());
    const old = '1988-07-02T16:00:00+08:00';
    expect(() => openingTimeSelection(china, opening(guide(old)))).toThrow();
    delete china.timeZone;
    const draft = opening(guide(old));
    expect(openingTimeBase(china, draft)).toMatchObject({ worldClock: old });
    expect(openingTimeBase(china, draft)).not.toHaveProperty('timeZone');
  });

  it.each([
    [tokyo, '2026-12-21T00:05:00+09:00', '星期一', 'JPY', 0],
    [nyc, '2026-12-20T23:40:00-05:00', '星期日', 'USD', 2],
    [london, '2026-12-20T07:10:00+00:00', '星期日', 'GBP', 2],
    [sydney, '2026-12-21T00:00:00+11:00', '星期一', 'AUD', 2],
    [city('98182', 'بغداد', 'IQ', 'Asia/Baghdad'), '2026-12-20T22:20:00+03:00', '星期日', 'IQD', 3],
  ] as const)('$0.name 在关闭 Variables 时仍按 Story 当地起点结算', (city, local, weekday, id, precision) => {
    const state = pending(city), before = structuredClone(state);
    expect(state.timeZone).toBe(city.geography.timeZone);
    expect(state.worldClock).toBe(pendingOpeningClock);
    expect(state.openingCityProfile).not.toHaveProperty('geography.currencySuggestion');
    const draft = opening(guide(local), state.timeZone);
    expect(openingTimeSelection(state, draft)).toMatchObject({ startAt: local, weekday });
    const settled = settleTurn(state, draft, state.updatedAt);
    expect(settled).toMatchObject({ worldClock: local, timeZone: state.timeZone,
      openingCityProfile: { geography: { currencySuggestion: { id, precision } } } });
    expect(settled.economy.currencies[id]).toMatchObject({ id, precision });
    expect(settled.economy.balances).toEqual({});
    expect(settled).not.toHaveProperty('openingTimePending');
    expect(settled).not.toHaveProperty('openingInitializationPending');
    expect(state).toEqual(before);
  });

  it('无时区的已定旧国际草稿保留 +08，未定旧国际档在正式确认时采用原地理快照', () => {
    const old = '2026-12-20T23:50:00+08:00';
    const state = buildCreationState({ ...form(), clockMode: undefined, openingTimePending: undefined, worldClock: old }, defaultSettings());
    expect(state).not.toHaveProperty('timeZone');
    expect(openingTimeBase(state, opening(guide(old)))).toBe(state);
    const initial = pending(tokyo);
    delete initial.timeZone;
    const local = '2026-12-20T23:50:00+09:00';
    const next = openingTimeBase(initial, opening(guide(local), 'Asia/Tokyo'));
    expect(next).toMatchObject({ worldClock: local, timeZone: 'Asia/Tokyo' });
    expect(initial).not.toHaveProperty('timeZone');
    expect(() => openingTimeBase({ ...initial, timeZone: 'Asia/Shanghai' }, opening(guide(old)))).toThrow(/快照/);
  });

  it('已知日期的英国开局依当地日历计算生日，拒绝冲突时刻或误删待定标记', () => {
    const known = { ...form(london), openingTimePending: undefined, worldClock: '2026-12-20T23:55:00Z' };
    known.person.birthDate = { year: 1998, month: 12, day: 21 };
    expect(buildCreationState(known, defaultSettings())).toMatchObject({
      worldClock: '2026-12-20T23:55:00+00:00', timeZone: 'Europe/London', protagonist: { age: 27 },
    });
    expect(() => buildCreationState({ ...known, worldClock: '2026-06-20T23:55:00+00:00' }, defaultSettings())).toThrow(/偏移/);
    expect(() => buildCreationState({ ...known, worldClock: pendingOpeningClock }, defaultSettings())).toThrow(/实际的开局时间/);
  });

  it('手填未知时区可保留表单，确认后使用同一地点，禁止猜测或创建半成品', async () => {
    const choice = confirmManualCity({ name: 'Tokyo', country: { name: '日本', code: 'JP' } });
    const input = form(choice), state = pending(choice);
    expect(state).not.toHaveProperty('timeZone');
    expect(() => openingTimeContext(state, '')).toThrow(/确认开局城市的时区/);
    expect(() => openingTimeSelection(state, opening(guide('2026-12-20T08:00:00+08:00')))).toThrow();
    const repo = await SaveRepository.open('unknown-zone', new IDBFactory());
    try {
      await expect(createProfileSave(repo, input, defaultSettings())).rejects.toThrow(/时区/);
      expect(await repo.list()).toEqual([]);
      choice.geography.timeZone = 'Unknown/Zone';
      expect(() => pending(choice)).toThrow(/不支持/);
      choice.geography.timeZone = 'Asia/Tokyo';
      expect(await createProfileSave(repo, input, defaultSettings())).toMatchObject({ openingCityId: choice.id, timeZone: 'Asia/Tokyo' });
    } finally { repo.close(); }
  });

  it('DST 跳空、回拨顺序、异常偏移、无效日期和占位值通过既有诊断恢复', () => {
    const state = pending(nyc), zone = state.timeZone;
    for (const at of ['2026-03-08T02:15:00-05:00', '2026-03-08T02:15:00-04:00', '2026-07-01T09:00:00-05:00']) {
      const draft = opening(guide(at), zone);
      const issue = openingSettlementIssue(state, draft)?.diagnostic;
      expect(issue?.reason).toBe(at.startsWith('2026-03') ? 'opening_gap' : 'opening_offset');
      expect(issue?.expectedOffset).toBe(at.startsWith('2026-03') ? undefined : '-04:00');
    }
    for (const at of ['2026-02-29T18:00:00-05:00', pendingOpeningClock])
      expect(openingSettlementIssue(state, opening(guide(at), zone))?.diagnostic.reason).toBe(at === pendingOpeningClock ? 'opening_format' : 'opening_calendar');
    const early = '2026-11-01T01:55:00-04:00', late = '2026-11-01T01:05:00-05:00';
    expect(openingTimeSelection(state, opening(guide(early, late), zone))).toMatchObject({ startAt: early, endAt: late });
    expect(openingSettlementIssue(state, opening(guide(late, early), zone))?.diagnostic.reason).toBe('opening_reversed');
    const utc = '2026-12-20T00:00:00Z';
    expect(parseOpeningTimeFact({ startAt: utc, endAt: utc }, 'Europe/London').startAt).toBe('2026-12-20T00:00:00+00:00');
  });

  it('玩家手工确立时间与正式起点遵循同一规则，年龄按当地日历更新', () => {
    const state = pending(sydney);
    state.protagonist.birthDate = { year: 1998, month: 12, day: 21 };
    delete state.timeZone;
    const before = structuredClone(state);
    expect(() => validateVariableEdit(state, { ...state, worldClock: '2026-12-20T23:59:00+08:00' })).toThrow(/当地时间/);
    const corrected = validateVariableEdit(state, { ...state, worldClock: '2026-12-20T23:59:00+11:00' });
    expect(corrected).toMatchObject({ timeZone: 'Australia/Sydney', protagonist: { age: 27 },
      openingCityProfile: { geography: { currencySuggestion: { id: 'AUD' } } }, economy: { currencies: { AUD: { precision: 2 } } } });
    expect(corrected).not.toHaveProperty('openingTimePending');
    expect(corrected.economy.balances).toEqual({});
    const regular = validateVariableEdit(corrected, { ...corrected, worldClock: '2026-12-20T13:01:00Z' });
    expect(regular).toMatchObject({ worldClock: '2026-12-21T00:01:00+11:00', protagonist: { age: 28 } });
    expect(state).toEqual(before);
  });
});

describe('开局日与币种建议', () => {
  it('条件窗口在所有 CLDR 变更日前后与逐日建议一致，不用现实日期或当前默认币种', () => {
    for (const [country, periods] of Object.entries(currencyData.regions)) {
      const windows = internationalCurrencyWindows(country);
      for (const p of periods) for (const date of [p.from, ...('to' in p ? [p.to] : [])]) {
        for (const delta of [-1, 0, 1]) {
          const day = new Date(Date.parse(date + 'T00:00Z') + delta * 86400000).toISOString().slice(0, 10);
          const matches = windows.filter(w => w.from <= day && (!w.to || w.to >= day));
          const expected = internationalCurrencySuggestion(country, day);
          expect(matches.map(({ id, precision }) => ({ id, precision })), country + day)
            .toEqual(expected ? [{ id: expected.id, precision: expected.precision }] : []);
        }
      }
    }
  });

  it.each([
    [sofia, '2026-01-15T10:00:00+02:00'], [panama, '2026-12-20T10:00:00-05:00'],
    [city('2950159', 'Berlin', 'DE', 'Europe/Berlin'), '1998-12-31T10:00:00+01:00'],
  ] as const)('$0.name 无唯一可信币种时不新建账户，保留明确的 EUR', async (city, at) => {
    const state = pending(city), draft = opening('未确定日期', state.timeZone, true);
    const result = await parsePartialVariables(commands('set worldClock = "' + at + '"', balance('EUR', 125)), state, draft);
    expect(result.settlement?.skipped ?? []).toEqual([]);
    const next = projectTurn(state, { ...draft, variables: { storyRevision: 1, requestRevision: 0, candidateRevision: 1, validation: 'validated', result } });
    expect(next.openingCityProfile).not.toHaveProperty('geography.currencySuggestion');
    expect(next.economy.balances).toEqual({ EUR: { cash: 125 } });
  });

  it('同批自定义 AUD 优先，后续重试不污染待定基线，未指定币种的旧写法不进入新文本协议', async () => {
    const state = pending(sydney), before = structuredClone(state);
    const at = '2026-12-20T09:00:00+11:00', draft = opening(guide(at), state.timeZone, true);
    const custom = { name: '玩家货币', symbol: '自', precision: 4 };
    const result = await parsePartialVariables(commands('set economy.currencies[AUD] = ' + JSON.stringify(custom), balance('AUD', 831)), state, draft);
    expect(result.settlement?.skipped ?? []).toEqual([]);
    const next = projectTurn(state, { ...draft, variables: { storyRevision: 1, requestRevision: 0, candidateRevision: 1, validation: 'validated', result } });
    expect(next.economy.currencies.AUD).toEqual({ id: 'AUD', ...custom });
    expect(next.economy.balances).toEqual({ AUD: { cash: 831 } });
    expect(next.openingCityProfile).not.toHaveProperty('geography.currencySuggestion');
    expect(state).toEqual(before);
    const old = await parsePartialVariables(commands('set opening.initialState = {"cash":831}'), state, draft);
    expect(old.settlement?.skipped).toHaveLength(1);
    expect(old.commands.map(c => c.type)).toEqual(['SetWorldClock', 'SetWorldClock']);
    const existing = { ...state, economy: { ...state.economy, currencies: next.economy.currencies } };
    expect(openingCityContext(existing, true)?.currencyWindows).toEqual([]);
    expect(openingTimeBase(existing, draft, result.commands).economy.currencies.AUD).toEqual(next.economy.currencies.AUD);
  });

  it('变量阶段的明确日期优先，错误偏移不进入投影，重新选择日期不沿用前次币种建议', async () => {
    const state = pending(sofia), before = structuredClone(state);
    const draft = opening(guide('2026-02-01T00:10:00+02:00'), state.timeZone, true);
    const parse = (at: string) => parsePartialVariables(commands('set worldClock = "' + at + '"', balance('BGN', 56)), state, draft);
    await expect(parse('2025-12-31T00:00:00+08:00')).rejects.toThrow();
    const result = await parse('2025-12-31T00:00:00+02:00');
    expect(result.settlement?.skipped ?? []).toEqual([]);
    expect(openingTimeBase(state, draft, result.commands).openingCityProfile).toHaveProperty('geography.currencySuggestion.id', 'BGN');
    const retry = await parsePartialVariables(commands(), state, draft);
    expect(openingTimeBase(state, draft, retry.commands).openingCityProfile).toHaveProperty('geography.currencySuggestion.id', 'EUR');
    expect(state).toEqual(before);
  });
});

it.each(['复用正文', '由变量确定', '下游恢复'])('正式 Mock 请求与事务，%s，跨保加利亚货币并行期按当地起点登记', async mode => {
  const useGuide = mode === '复用正文';
  let failWorld = mode === '下游恢复';
  const repo = await SaveRepository.open('opening-wire', new IDBFactory());
  const input = talentAi('openai'), { settings } = input;
  settings.runtime.useEntityStage = false;
  const preference = '2025年12月31日深夜开局，保留欧元存款。';
  const state = await createProfileSave(repo, { ...form(sofia), openingPreference: preference }, settings);
  const startAt = '2025-12-31T23:55:00+02:00', endAt = '2026-01-01T00:05:00+02:00';
  const stages: string[] = [], contexts: Record<string, unknown>[] = [];
  const runner = new TurnCoordinator(repo, new AiClient(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    stages.push(body.model);
    contexts.push(sentContext(body.messages));
    if (body.model === 'story') return talentJson('openai', prose(useGuide ? guide(startAt, endAt) : '日期遵循玩家设定。'));
    if (body.model === 'variables') return talentJson('openai', commands(
      ...(useGuide ? [] : ['set worldClock = "' + startAt + '"', 'set worldClock = "' + endAt + '"']),
      'set opening.initialState = {"balances":[{"account":{"currencyId":"BGN","kind":"cash"},"amount":77},{"account":{"currencyId":"EUR","kind":"onlineBalance"},"amount":890}]}',
      'set economy.otherAssets[watch] = {"kind":"other","ownerRef":{"kind":"protagonist","id":"protagonist"},"name":"怀表","category":"收藏","details":"祖传","currencyId":"JPY","estimatedValue":3000,"statusText":"自有","source":"玩家设定"}',
    ));
    if (failWorld) return talentJson('openai', '{"worldCommands":"bad"}');
    return talentJson('openai', JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] }));
  }));
  try {
    const generate = async () => runner.generate({ ...input, draft: (await repo.loadDraft(state.saveId))! });
    if (failWorld) {
      await expect(generate()).rejects.toThrow();
      expect(await repo.load(state.saveId)).toEqual(state);
      expect((await repo.loadDraft(state.saveId))?.variables?.validation).toBe('validated');
      failWorld = false;
    }
    const result = await generate();
    expect(result.status).toBe('complete');
    expect(stages).toEqual(mode === '下游恢复' ? ['story', 'variables', 'world', 'world'] : ['story', 'variables', 'world']);
    expect(contexts[0].OPENING_TIME).toMatchObject({ playerPreference: preference, timeZone: 'Europe/Sofia' });
    expect(contexts[0].OPENING_CITY).toHaveProperty('name', 'София');
    expect(contexts[0].OPENING_CITY).not.toHaveProperty('currencyWindows');
    expect(contexts[1].OPENING_CITY).toMatchObject({ currencyWindows: [
      { id: 'BGN', precision: 2, to: '2025-12-31' }, { id: 'EUR', precision: 2, from: '2026-02-01' },
    ] });
    expect(JSON.stringify(contexts.slice(0, 2))).not.toContain(pendingOpeningClock);
    expect(result.draft.variables?.result.settlement?.skipped ?? []).toEqual([]);
    expect(contexts[2].SAVE_STATE).toMatchObject({ worldClock: endAt, economy: { currencies: { BGN: { precision: 2 } } } });
    expect(await repo.load(state.saveId)).toEqual(state);
    expect(state.economy.currencies).not.toHaveProperty('BGN');
    const submit = submission(result.draft, '');
    const { state: first } = await repo.commitTurn(submit);
    expect(first.openingCityProfile).toHaveProperty('geography.currencySuggestion.id', 'BGN');
    expect(first.economy.balances).toEqual({ BGN: { cash: 77 }, EUR: { onlineBalance: 890 } });
    expect(first.economy.otherAssets.watch).toMatchObject({ currencyId: 'JPY', estimatedValue: 3000 });
    expect(first.worldClock).toBe(endAt);
    expect(first.journal[0].scene).toEqual({ worldClock: startAt, timeZone: 'Europe/Sofia', locationId: sofia.id });
    expect((await repo.commitTurn(submit)).replayed).toBe(true);
    expect((await repo.load(state.saveId)).economy).toEqual(first.economy);
  } finally { runner.dispose(); repo.close(); }
});

describe('旧档正文原始时间与候选诊断', () => {
  const sf = city('5391959', '旧金山', 'US', 'America/Los_Angeles');
  const start = '1980-09-15T18:00:00-07:00', end = '1980-09-15T18:20:00-07:00';
  const offset = { receivedOffset: '-08:00', expectedOffset: '-07:00' };
  function snapshot(place = sf) {
    const state = pending(place);
    delete state.timeZone;
    return state;
  }

  it.each([
    [end, start, 'opening_reversed'],
    ['0000-09-15T18:00:00-07:00', end, 'opening_year'],
    ['1980-02-30T18:00:00-08:00', end, 'opening_calendar'],
    [pendingOpeningClock, end, 'opening_format'],
    ['', end, 'opening_missing'],
    ['1980-09-15T18:00:00-08:00', '1980-09-15T18:20:00-08:00', 'opening_offset'],
    ['1980-04-27T02:30:00-08:00', end, 'opening_gap'],
    ['1980-10-26T01:10:00-06:00', end, 'opening_offset'],
    ['1800-09-15T18:20:00-08:00', end, 'opening_timezone'],
  ])('对象和 JSON 字符串 %s → %s 同源报错 %s，不采纳被拒时钟', async (startAt, endAt, reason) => {
    const state = snapshot(), zone = openingTimeZone(state);
    const fact = { startAt, endAt };
    for (const observedFact of [fact, JSON.stringify(fact)]) {
      const raw = JSON.stringify([{ group: 'time', subjectHint: 'time:opening', observedFact }]);
      const storyOnly = opening(raw, zone);
      const issue = openingSettlementIssue(state, storyOnly)!;
      expect(() => settleTurn(state, storyOnly, state.updatedAt)).toThrow();
      const draft = opening(raw, zone, true);
      const failure = await parsePartialVariables(commands(), state, draft).catch((error: unknown) => error);
      const variable = readFailureDiagnostic(failure)?.openingTime;
      for (const diagnostic of [issue.diagnostic, variable]) {
        expect(diagnostic).toMatchObject({ reason, clockSource: 'story', savedTimeZone: zone, clockCount: 0,
          storyTimeAvailable: false, ...(startAt.startsWith('1980-09-15') && reason === 'opening_offset' && offset) });
        if (startAt.startsWith('1980-10') || reason === 'opening_gap') expect(diagnostic?.expectedOffset).toBeUndefined();
      }
      expect(variable).toEqual({ ...issue.diagnostic, useVariableStage: true });
      expect(state.worldClock).toBe(pendingOpeningClock);
    }
  });

  it.each([
    ['[]', 'opening_missing', 'none'],
    ['[普通笔记]', 'opening_missing', 'none'],
    ['[{"group":"time","subjectHint":"time:retrospective","observedFact":bad}]', 'opening_missing', 'none'],
    [guide(start, end).slice(0, -1) + ',{"group":"npc","observedFact":bad}]', 'opening_missing', 'none'],
    ['[{"group":"npc","observedFact":bad}]', 'opening_missing', 'none'],
    ['[{"group":"time","observedFact":"' + 'a'.repeat(storyGuideRawLimit), 'opening_missing', 'none'],
    ['[{"group":"time",', 'opening_json', 'story'],
  ])('原始参考 #%# 仅明确的时间条目报告 JSON 错误', async (raw, reason, clockSource) => {
    const state = snapshot(), zone = openingTimeZone(state);
    const issue = openingSettlementIssue(state, opening(raw, zone))!;
    expect(issue.diagnostic).toMatchObject({ reason, clockSource });
    const failure = await parsePartialVariables(commands(), state, opening(raw, zone, true)).catch((error: unknown) => error);
    expect(readFailureDiagnostic(failure)?.openingTime).toMatchObject({ reason, clockSource });
  });

  it.each([
    [sf, start, end],
    [sf, '1980-12-15T18:00:00-08:00', '1980-12-15T18:20:00-08:00'],
    [nyc, '2024-03-10T01:50:00-05:00', '2024-03-10T03:10:00-04:00'],
    [nyc, '2024-11-03T01:50:00-04:00', '2024-11-03T01:10:00-05:00'],
  ] as const)('仅城市快照的合法当地时间 #%# 可正式结算', (place, startAt, endAt) => {
    const state = snapshot(place), zone = openingTimeZone(state);
    const draft = opening(guide(startAt, endAt), zone);
    expect(openingSettlementIssue(state, draft)).toBeUndefined();
    expect(settleTurn(state, draft, state.updatedAt)).toMatchObject({ worldClock: endAt, timeZone: zone, turnNumber: 1 });
  });

  it.each([
    ['无快照', 'opening_zone_missing'], ['城市不符', 'opening_geography'], ['时区冲突', 'opening_geography'],
    ['非法时区', 'opening_zone_invalid'], ['不支持', 'opening_zone_unsupported'],
  ])('%s 时保留首次错误，拒绝的正文不能覆盖地理诊断', (scenario, reason) => {
    const state = snapshot(), draft = opening(guide(end, start), openingTimeZone(state));
    if (scenario === '无快照') delete state.openingCityProfile;
    else if (scenario === '城市不符')
      state.openingCityId = confirmManualCity({ name: '旧金山', country: sf.geography.country, timeZone: sf.geography.timeZone }).id;
    else if (scenario === '时区冲突') state.timeZone = 'America/New_York';
    else if (state.openingCityProfile && 'geography' in state.openingCityProfile)
      state.openingCityProfile.geography.timeZone = scenario === '非法时区' ? 'not a zone' : 'Unknown/Zone';
    const issue = openingSettlementIssue(state, draft)!;
    expect(issue.error).toMatchObject({ diagnostic: { storyRule: reason } });
    expect(issue.diagnostic).toMatchObject({ reason, clockSource: 'none' });
    expect(issue.diagnostic.expectedOffset).toBeUndefined();
  });

  it('正文倒退不掩盖变量错误，也不阻止合法变量正式结算', async () => {
    const state = snapshot(), draft = opening(guide(end, start), openingTimeZone(state), true);
    const parse = (at: string) => parsePartialVariables(commands('set worldClock = ' + JSON.stringify(at)), state, draft);
    const failure = await parse(end.replace('-07:00', '-08:00')).catch((error: unknown) => error);
    expect(readFailureDiagnostic(failure)?.openingTime).toMatchObject({ reason: 'opening_offset', clockSource: 'variables', ...offset });
    const result = await parse(end);
    draft.variables = { storyRevision: 1, requestRevision: 0, candidateRevision: 1, validation: 'validated', result };
    draft.stageStatus.variables = 'ready';
    expect(settleTurn(state, draft, state.updatedAt).worldClock).toBe(end);
  });

  it('旧候选与合法正文冲突时，模拟和提交均定位到变量时钟', async () => {
    const state = snapshot(), draft = opening(guide(start, end), openingTimeZone(state), true);
    delete draft.story!.variableGuideRaw;
    const failure = await parsePartialVariables(commands('set worldClock = "' + start + '"'), state, draft).catch((error: unknown) => error);
    const diagnostic = readFailureDiagnostic(failure)?.openingTime;
    expect(diagnostic).toMatchObject({ reason: 'opening_clock_conflict', clockSource: 'variables', storyTimeAvailable: true });
    const result = await parsePartialVariables(commands('set worldClock = "' + end + '"'), state, draft);
    result.commands[0] = { type: 'SetWorldClock', commandId: 'text-v1:s1:c1', evidence: 'legacy', worldClock: start };
    draft.variables = { storyRevision: 1, requestRevision: 0, candidateRevision: 1, validation: 'validated', result };
    expect(openingSettlementIssue(state, draft)?.diagnostic).toEqual(diagnostic);
  });
});
