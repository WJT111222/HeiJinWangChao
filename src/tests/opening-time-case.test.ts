import { IDBFactory } from 'fake-indexeddb';
import { expect, it, onTestFinished } from 'vitest';
import { confirmManualCity } from '../domain/cities/international';
import { officialCityIds } from '../domain/openingCity';
import { pendingOpeningClock } from '../domain/openingTime';
import { AiClient } from '../services/ai/client';
import type { AiStage } from '../services/ai/configuration';
import { readFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { SaveRepository } from '../services/storage/saveRepository';
import { createProfileSave, newCreation, type Creation } from '../ui/creation/model';
import { StoryStage } from '../workflows/storyStage';
import { TurnCoordinator } from '../workflows/turnCoordinator';
import { sentContext } from './fixtures/contextAssertions';
import { sfOpening as sf, sfReroll } from './fixtures/openingSanFrancisco';
import { talentAi, talentJson } from './fixtures/talentAi';
import { submission } from './fixtures/turn';

const stages = ['story', 'entities', 'variables', 'world'];
const noStoryClock = sf.story.replace(/<变量规划>.*<\/变量规划>/, '<变量规划>[]</变量规划>');

function sfForm({ explicit = false, zone = sf.timeZone, preference = sf.form.openingPreference } = {}): Creation {
  const form = { ...newCreation(), ...structuredClone(sf.form) };
  form.customCity.geography.timeZone = zone;
  form.openingPreference = preference;
  if (explicit) {
    delete form.openingTimePending;
    form.worldClock = sf.startAt;
  }
  return form;
}

// Drive the actual DeepSeek request builder, parser, candidate storage and commit.
// Only HTTP responses and IndexedDB are synthetic.
async function setup(form = sfForm()) {
  const factory = new IDBFactory(), options = talentAi('deepseek');
  const open = () => SaveRepository.open('opening-sf', factory);
  const repo = await open();
  onTestFinished(() => repo.close());
  const state = await createProfileSave(repo, form, options.settings);
  const calls: string[] = [], contexts: Record<string, unknown>[] = [];
  const outputs: Record<AiStage, string> = { ...sf };
  const client = new AiClient(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    calls.push(body.model);
    contexts.push(sentContext(body.messages));
    const stage: AiStage = body.model === 'replacement' ? 'variables' : body.model;
    return talentJson('deepseek', outputs[stage]);
  });
  const generate = async (db = repo) => {
    const runner = new TurnCoordinator(db, client);
    try { return await runner.generate({ ...options, draft: (await db.loadDraft(state.saveId))! }); }
    finally { runner.dispose(); }
  };
  return { open, repo, options, state, calls, contexts, outputs, client, generate };
}

const openings: [string, { explicit?: boolean; reuse?: boolean; skipped?: number }, Partial<Record<AiStage, string>>][] = [
  ['原双对象', {}, {}],
  ['创角已指定起点', { explicit: true }, {}],
  ['正文未给时间', {}, { story: noStoryClock }],
  ['日期匹配存档，对象的冗余时区不能覆盖存档', {}, { variables: sf.variables.replaceAll(sf.timeZone, 'Asia/Shanghai') }],
  ['时钟对象中的换行', {}, { variables: sf.variables.replaceAll(',"timeZone"', ',\n"timeZone"') }],
  ['正文参考不同，变量优先', {}, { story: sf.story.replace(sf.endAt, sf.endAt.replace('18:20', '18:35')) }],
  ['变量漏写，复用正文', { reuse: true }, { variables: sfReroll.variables }],
  ['Markdown 包裹与 CRLF', {}, { variables: '```\r\n' + sf.variables.replaceAll('\n', '\r\n') + '\r\n```' }],
  ['隔离无关命令', { skipped: 1 }, { variables: sf.variables.replace('</命令>', 'set protagonist.talentId = "unknown"\n</命令>') }],
];
it.each(openings)('1980 年旧金山开局 → 四阶段 → 正式读回：%s', async (_, { explicit, reuse, skipped }, overrides) => {
  const { repo, generate, calls, contexts, state, outputs } = await setup(sfForm({ explicit }));
  Object.assign(outputs, overrides);
  const { saveId, openingCityId } = state;
  expect(state.openingTimePending).toBe(explicit ? undefined : true);
  expect(state.openingInitializationPending).toBe(true);
  expect(state.openingCityProfile).toHaveProperty('geography.timeZone', sf.timeZone);
  expect(state.protagonist.locationId).toBe(sf.form.customCity.id);
  const { status, draft } = await generate();
  expect(status).toBe('complete');
  expect(calls).toEqual(stages);
  expect(JSON.stringify(contexts)).not.toContain(pendingOpeningClock);
  for (const context of contexts) expect(context.SAVE_STATE).toHaveProperty('timeZone', sf.timeZone);
  if (!explicit) expect(contexts[0].OPENING_TIME).toMatchObject({ timeZone: sf.timeZone, playerPreference: sf.form.openingPreference });
  expect(contexts[2].SAVE_STATE).toHaveProperty('locations.sf_taohua_motel.parentId', openingCityId);
  expect(contexts[3].TIME_WINDOW).toEqual({ from: sf.startAt, to: sf.endAt });
  expect(contexts[3].SAVE_STATE).toHaveProperty('worldClock', sf.endAt);
  expect(draft.entities?.result.settlement?.skipped ?? []).toEqual([]);
  expect(draft.variables?.result.settlement?.skipped ?? []).toHaveLength(skipped ?? 0);
  const clocks = draft.variables!.result.commands.filter(c => c.type === 'SetWorldClock');
  expect(clocks.map(c => c.worldClock)).toEqual([sf.startAt, sf.endAt]);
  expect(clocks.every(c => !c.arrival)).toBe(true);
  expect(clocks.every(c => c.commandId.startsWith(reuse ? 'story-opening-' : 'text-v1:'))).toBe(true);
  expect(await repo.load(saveId)).toEqual(state);
  const submit = submission(draft, '');
  await repo.commitTurn(submit);
  expect((await repo.commitTurn(submit)).replayed).toBe(true);
  const saved = await repo.load(saveId);
  expect(saved).toMatchObject({
    turnNumber: 1, revision: 1, worldClock: sf.endAt, timeZone: sf.timeZone,
    journal: [{ scene: { worldClock: sf.startAt, timeZone: sf.timeZone, locationId: openingCityId } }],
    weatherText: '旧金山黄昏', environmentText: '市区汽车旅馆房间',
    locations: { sf_taohua_motel: { name: '汽车旅馆', parentId: openingCityId } },
    economy: { balances: { USD: { cash: 430000 } }, currencies: { USD: { precision: 2 } } },
    protagonist: { locationId: 'sf_taohua_motel', profession: '桃花帮老大', healthText: '身体健康', emotionText: '沉稳' },
    organizations: { taohua_gang: { protagonistRelation: '创建者与老大' } },
    protagonistFaction: { organizationId: 'taohua_gang', position: '老大', joinedAt: sf.endAt },
  });
  expect(saved).not.toHaveProperty('openingTimePending');
  expect(saved).not.toHaveProperty('openingInitializationPending');
  expect(Object.keys(saved.initialCompanionProfiles!)).toHaveLength(3);
  for (const { id, fields } of sf.form.companions)
    expect(saved.npc[id]).toMatchObject({ name: fields.name, onScene: true, locationId: 'sf_taohua_motel', lastInteractionAt: sf.endAt });
  expect(Object.values(saved.items).map(item => item.ownerRef)).toEqual([
    { kind: 'npc', id: 'companion' }, { kind: 'npc', id: 'companion-1' },
  ]);
});

// In 1980 California switched on the last Sundays in April and October, unlike the modern US dates.
it.each([
  ['1980-04-27T01:50:00-08:00', '1980-04-27T03:10:00-07:00'],
  ['1980-10-26T01:50:00-07:00', '1980-10-26T01:10:00-08:00'],
  ['1980-02-29T23:50:00-08:00', '1980-03-01T00:10:00-08:00'],
])('旧金山 %s 跨越本地日历边界，按实际经过 1200 秒结算', async (startAt, endAt) => {
  const { repo, outputs, generate, contexts } = await setup(sfForm({ preference: startAt }));
  outputs.story = '<正文>林舟和同伴在汽车旅馆交谈了二十分钟。</正文><短期记忆>旅馆会面。</短期记忆><变量规划>[]</变量规划>';
  outputs.entities = sf.entities.replaceAll(sf.endAt, endAt);
  outputs.variables = sf.variables.replace(sf.startAt, startAt).replace(sf.endAt, endAt);
  const { draft } = await generate();
  expect(contexts[3].TIME_WINDOW).toEqual({ from: startAt, to: endAt });
  const { state } = await repo.commitTurn(submission(draft, ''));
  expect(state.worldClock).toBe(endAt);
  expect(Date.parse(state.worldClock) - Date.parse(state.journal[0].scene!.worldClock)).toBe(1_200_000);
  expect(state.npc.companion.lastInteractionAt).toBe(endAt);
});

type CityCase = [string, Pick<Creation, 'city' | 'customCity'>, string, string];
const cityCases: CityCase[] = [
  ...officialCityIds.map((city): CityCase => [city, { city }, 'Asia/Shanghai', '+08:00']),
  ...[
    ['cn-320500', '苏州', 'Asia/Shanghai'], ['cn-810000', '香港', 'Asia/Hong_Kong'],
    ['cn-820000', '澳门', 'Asia/Macau'], ['cn-963000', '台北', 'Asia/Taipei'],
  ].map(([id, name, zone]): CityCase =>
    [name, { city: 'custom', customCity: { id, name, region: '中国' } }, zone, '+08:00']),
  ...[
    ['加尔各答', 'IN', '印度', 'Asia/Kolkata', '+05:30'], ['加德满都', 'NP', '尼泊尔', 'Asia/Kathmandu', '+05:45'],
  ].map(([name, code, country, timeZone, offset]): CityCase =>
    [name, { city: 'custom', customCity: confirmManualCity({ name, country: { code, name: country }, timeZone }) }, timeZone, offset]),
];

it.each(cityCases)('%s 确认城市后，单条字符串时钟可零推进结算', async (_, city, timeZone, offset) => {
  const { repo, outputs, generate, contexts } = await setup({
    ...newCreation(), ...city, cityConfirmed: true, person: sf.form.person, customProfession: '司机',
  });
  const at = '2024-02-29T12:00:00' + offset;
  outputs.story = '<正文>林舟站在旅馆门口。</正文><短期记忆>在门口。</短期记忆><变量规划>[]</变量规划>';
  outputs.entities = '<命令></命令>';
  outputs.variables = `<命令>set worldClock = "${at}"</命令>`;
  const { draft } = await generate();
  expect(contexts[0].OPENING_TIME).toHaveProperty('timeZone', timeZone);
  expect(contexts[3].TIME_WINDOW).toEqual({ from: at, to: at });
  const { state } = await repo.commitTurn(submission(draft, ''));
  expect(state).toMatchObject({ timeZone, worldClock: at, openingCityId: city.customCity?.id ?? city.city });
});

it.each([
  ['存档时区不同', 'America/New_York', sf.story, sf.variables,
    { reason: 'opening_offset', expectedOffset: '-04:00', receivedOffset: '-07:00', storyTimeAvailable: false }],
  ['偏移不同', sf.timeZone, sf.story, sf.badVariables,
    { reason: 'opening_offset', expectedOffset: '-07:00', receivedOffset: '-08:00', storyTimeAvailable: true }],
  ['起止倒退', sf.timeZone, sf.story, sf.variables.replace('18:20:00', '17:59:59'),
    { reason: 'opening_reversed', storyTimeAvailable: true }],
  ['双方漏写', sf.timeZone, noStoryClock, sfReroll.variables, { reason: 'opening_missing', storyTimeAvailable: false }],
  ['只在思考和说明中出现', sf.timeZone, noStoryClock,
    sfReroll.variables.replaceAll('记录本幕变化。', `set worldClock = "${sf.endAt}"`),
    { reason: 'opening_missing', storyTimeAvailable: false }],
] as const)('%s：不提交、不请求场外，保留输入、正文和实体', async (_, zone, story, variables, detail) => {
  const { repo, state, outputs, calls, generate, options } = await setup(sfForm({ zone }));
  options.settings.runtime.failureAutoRetry = true;
  Object.assign(outputs, { story, variables });
  const failure = await generate().catch((error: unknown) => error);
  expect(failure).toMatchObject({ code: 'time_data',
    details: { domainRule: 'opening_time_unavailable', variableStep: 'simulation' } });
  const missing = detail.reason === 'opening_missing';
  expect(readFailureDiagnostic(failure)).toMatchObject({
    protocol: 'deepseek', httpStatus: 200,
    openingTime: { ...detail, pending: true, savedTimeZone: zone,
      clockCount: missing ? 0 : 2, clockSource: missing ? 'none' : 'variables' },
  });
  expect(calls).toEqual(['story', 'entities', 'variables']);
  const failed = await repo.loadGame(state.saveId);
  expect(failed.state).toEqual(state);
  expect(failed.draft).toMatchObject({
    stageStatus: { story: 'ready', entities: 'ready', variables: 'failed' }, userInput: sf.form.openingPreference,
    story: { narrative: sf.narrative }, entities: { validation: 'structural' },
  });
  expect(failed.draft?.variables).toBeUndefined();
});

it('偏移失败后刷新并切换模型，只补主角与现场和场外', async () => {
  const { repo, open, state, outputs, calls, generate, options } = await setup();
  outputs.variables = sf.badVariables;
  await expect(generate()).rejects.toMatchObject({ code: 'time_data' });
  const before = await repo.loadDraft(state.saveId);
  repo.close();
  const reopened = await open();
  onTestFinished(() => reopened.close());
  expect(await reopened.loadDraft(state.saveId)).toEqual(before);
  options.config.routes.variables = { mode: 'independent', channelId: options.config.channels[0].id, modelId: 'replacement' };
  outputs.variables = sf.variables;
  const { draft } = await generate(reopened);
  expect(calls).toEqual(['story', 'entities', 'variables', 'replacement', 'world']);
  expect(draft.entities).toEqual(before?.entities);
  expect(draft.story).toEqual(before?.story);
  const saved = await reopened.commitTurn(submission(draft, ''));
  expect(saved.state.worldClock).toBe(sf.endAt);
  expect(saved.state.economy.balances).toEqual({ USD: { cash: 430000 } });
});

it('场外失败后主动重写正文，原时间和实体候选失效，读回新窗口', async () => {
  const { repo, state, outputs, calls, generate, options, client } = await setup();
  outputs.world = '{"worldCommands":"bad"}';
  await expect(generate()).rejects.toThrow();
  const before = (await repo.loadDraft(state.saveId))!;
  expect(before.variables?.validation).toBe('validated');
  Object.assign(outputs, sfReroll, { world: sf.world });
  const stage = new StoryStage(repo, client);
  onTestFinished(() => stage.dispose());
  const fresh = await stage.generate({ ...options, draft: before });
  expect(fresh.storyRevision).toBe(before.storyRevision + 1);
  expect(fresh.entities ?? fresh.variables ?? fresh.world ?? fresh.inactiveCandidates).toBeUndefined();
  const { draft } = await generate();
  expect(calls).toEqual([...stages, ...stages]);
  const saved = await repo.commitTurn(submission(draft, ''));
  expect(saved.state.worldClock).toBe(sfReroll.endAt);
  expect(saved.state.npc.companion.lastInteractionAt).toBe(sfReroll.endAt);
});

it('开局后的普通回合推进、撤回与重新生成保留原开局，仅提交新分支一次', async () => {
  const { repo, generate, outputs } = await setup();
  const first = await repo.commitTurn(submission((await generate()).draft, ''));
  const action = '等候朋友出门';
  outputs.story = '<正文>林舟在门口等候朋友。</正文><短期记忆>等待朋友。</短期记忆><变量规划>[]</变量规划>';
  outputs.entities = '<命令></命令>';
  const advance = async (draft: typeof first.draft, minutes: number) => {
    await repo.bindTurnAction(draft, action, true, true);
    outputs.variables = `<命令>set worldClock = "1980-09-15T18:${minutes}:00-07:00"</命令>`;
    return repo.commitTurn(submission((await generate()).draft, ''));
  };
  const second = await advance(first.draft, 30);
  expect(second.state.worldClock).toContain('18:30:00');
  const undo = await repo.undoTurn({ saveId: first.state.saveId, expectedRevision: second.state.revision,
    expectedDraft: second.draft, operationId: 'sf-undo' });
  expect(undo.state.worldClock).toBe(sf.endAt);
  expect(undo.state.journal).toEqual(first.state.journal);
  expect(undo.input).toBe(action);
  const replacement = await advance(undo.draft, 25);
  expect(replacement.state.worldClock).toContain('18:25:00');
  expect(replacement.state.journal).toHaveLength(2);
  expect(replacement.state.economy.balances).toEqual(first.state.economy.balances);
});

it.each(['字符串', '对象'])('实体地点建档失败，隔离实际移动，保留%s开局时钟', async shape => {
  const { repo, outputs, generate, state } = await setup();
  outputs.story = noStoryClock;
  outputs.entities = '<命令>set locations[sf_taohua_motel] = {"name":"汽车旅馆","parentId":"missing"}</命令>';
  const clock = (at: string) => JSON.stringify(shape === '对象'
    ? { at, timeZone: sf.timeZone, locationId: 'sf_taohua_motel', elapsedSeconds: at === sf.endAt ? 1200 : undefined }
    : at);
  outputs.variables = `<命令>
set worldClock = ${clock(sf.startAt)}
set worldClock = ${clock(sf.endAt)}
set protagonist.locationId = "sf_taohua_motel"
</命令>`;
  const { draft } = await generate();
  expect(draft.entities?.result.rejectedSuggestions).toMatchObject([{ reference: 'sf_taohua_motel' }]);
  expect(draft.variables?.result.settlement?.skipped).toMatchObject([{ commandIndex: 2, reason: 'dependency' }]);
  const { state: saved } = await repo.commitTurn(submission(draft, ''));
  expect(saved).toMatchObject({ journal: [{ scene: { worldClock: sf.startAt } }], worldClock: sf.endAt, timeZone: sf.timeZone });
  expect(saved.protagonist.locationId).toBe(state.protagonist.locationId);
  expect(saved.locations).not.toHaveProperty('sf_taohua_motel');
});

it('联合开局中旅馆建档被隔离时，时间、美元、职业、组织与同伴物品仍各结算一次', async () => {
  const { state, repo, outputs, generate, calls } = await setup();
  outputs.entities = sf.entities.replace(sf.form.customCity.id, 'missing');
  const { draft } = await generate();
  expect(calls).toEqual(stages);
  expect(draft.entities?.result.rejectedSuggestions).toContainEqual(expect.objectContaining({ reference: 'sf_taohua_motel' }));
  expect(draft.variables?.result.settlement?.skipped).toMatchObject([{ reason: 'dependency' }]);
  const submit = submission(draft, '');
  const first = await repo.commitTurn(submit);
  expect((await repo.commitTurn(submit)).replayed).toBe(true);
  const saved = await repo.load(state.saveId);
  expect(saved).toEqual(first.state);
  expect(saved.locations).not.toHaveProperty('sf_taohua_motel');
  expect(saved).toMatchObject({
    turnNumber: 1, revision: 1, journal: [{ scene: { worldClock: sf.startAt } }], worldClock: sf.endAt, timeZone: sf.timeZone,
    economy: { balances: { USD: { cash: 430000 } } },
    protagonist: { profession: '桃花帮老大', locationId: state.protagonist.locationId },
    organizations: { taohua_gang: { protagonistRelation: '创建者与老大' } },
    protagonistFaction: { organizationId: 'taohua_gang', position: '老大', joinedAt: sf.endAt },
  });
  for (const { id, fields } of sf.form.companions) {
    expect(saved.npc[id]).toMatchObject({ name: fields.name, lastInteractionAt: sf.endAt });
    expect(saved.npc[id].locationId).toBe(state.npc[id].locationId);
    expect(saved.npc[id]).not.toHaveProperty('locationId');
  }
  expect(Object.values(saved.items).map(item => item.ownerRef)).toEqual([
    { kind: 'npc', id: 'companion' }, { kind: 'npc', id: 'companion-1' },
  ]);
});
