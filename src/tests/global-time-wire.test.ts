import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pendingOpeningClock } from '../domain/openingTime';
import { promptTime } from '../prompts/context';
import { readPromptResource } from '../prompts/loader';
import { promptManifest } from '../prompts/manifest';
import { AiClient } from '../services/ai/client';
import { ProtocolSchema, type Protocol } from '../services/ai/configuration';
import { completeCreation } from '../services/ai/creationCompletion';
import { credentialId } from '../services/ai/credentials';
import { payloadMessages, requestInspections } from '../services/ai/inspection';
import { stageResponses } from '../services/ai/stageResponses';
import { SaveRepository } from '../services/storage/saveRepository';
import { createProfileSave, newCreation } from '../ui/creation/model';
import { TurnCoordinator } from '../workflows/turnCoordinator';
import { sentContext } from './fixtures/contextAssertions';
import { talentAi, talentJson } from './fixtures/talentAi';
import { emptyTalentWorld } from './fixtures/talentPrompt';
import { submission } from './fixtures/turn';

const opening = { timeZone: 'Asia/Tokyo', worldClock: '2026-12-21T00:30:00+09:00', worldWeekday: '星期一', utcOffset: '+09:00' };
const arrival = { timeZone: 'America/Los_Angeles', worldClock: '2026-12-20T18:30:00-08:00', worldWeekday: '星期日', utcOffset: '-08:00' };
const waiting = { ...arrival, worldClock: '2026-12-21T00:30:00-08:00', worldWeekday: '星期一' };
const turns = [
  {
    clock: opening, locationId: 'geo-gn-1850147', text: '东京时间零点三十分，林舟已经在候机楼。',
    action: '从东京当地2026年12月21日零点三十分开始。',
    commands: ['set worldClock = "' + opening.worldClock + '"',
      'set opening.initialState = {"balances":[{"account":{"currencyId":"JPY","kind":"cash"},"amount":9700}],"expectedIncomes":[]}'],
  },
  {
    clock: arrival, locationId: 'la', text: '经过十一小时，林舟抵达洛杉矶，当地仍是周日傍晚。',
    action: '前往洛杉矶。', place: 'set locations[la] = {"name":"洛杉矶"}',
    commands: ['set worldClock = ' + JSON.stringify({ at: arrival.worldClock, timeZone: arrival.timeZone, locationId: 'la', elapsedSeconds: 39600 }),
      'set protagonist.locationId = "la"'],
  },
  {
    clock: waiting, locationId: 'la', text: '林舟在洛杉矶等了六小时，时间到了星期一凌晨。',
    action: '等待六小时', commands: ['set worldClock = "' + waiting.worldClock + '"'],
  },
];

const captures: { protocol: Protocol; turn: number; stage: string; body: string }[] = [];
beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); });
afterEach(() => {
  stageResponses.clear();
  requestInspections.clear();
  vi.unstubAllGlobals();
});
afterAll(() => {
  if (process.env.GLOBAL_TIME_CAPTURE) writeFileSync(process.env.GLOBAL_TIME_CAPTURE, gzipSync(JSON.stringify(captures)));
});

function configure(protocol: Protocol) {
  const route = talentAi(protocol);
  const [channel] = route.config.channels;
  if (channel.vertex) channel.vertex.projectId = 'test-project';
  route.vault.set(credentialId(channel), 'synthetic-time-key');
  return route;
}

it('逐项检查运行模块的地域限定，保留国内例子，区分时间规则与静态示例', async () => {
  const shared = promptManifest.modules.filter(module => module.kind === 'prompt'
    && module.activation !== 'main-worldbook' && module.activation !== 'never');
  const texts = new Map(await Promise.all(shared.map(async module => [module.id, await readPromptResource(module.id)] as const)));
  for (const [id, text] of texts)
    expect(text, id).not.toMatch(/当前固定现代中国|确定合法中国标准时间|ISO 8601，\+08:00|现代中国都市人生模拟|强化当代中国/);
  const time = texts.get('shared.03_time_events');
  for (const phrase of ['北京用 Asia/Shanghai', '夏令时重复时刻用偏移区分', '实际时间不可倒退', '半球', '正式抵达'])
    expect(time).toContain(phrase);
  expect(texts.get('shared.06_story_output')).toContain('示例日期和偏移仅说明格式');
  expect(texts.get('shared.07_command_output')).toContain('set protagonist.locationId = "la"');
  expect(texts.get('variableGroups.economy.init')).toContain('currencyWindows');
  expect(texts.get('creation.city')).toContain('辨别同名地点');
});

it.each(ProtocolSchema.options)('%s 待定开局、跨区抵达、当地跨日连续三回合出站与正式结算', async protocol => {
  const route = configure(protocol);
  const repo = await SaveRepository.open('time-wire', indexedDB);
  const form = newCreation();
  form.person = { name: '林舟', age: '30', gender: '男性', appearance: '', personality: '' };
  form.customProfession = '记者';
  form.city = 'custom';
  form.customCity = { id: turns[0].locationId, name: '东京', region: '日本', geography: {
    country: { code: 'JP', name: '日本' }, source: 'geonames', dataVersion: '3.0.2', timeZone: opening.timeZone,
  } };
  form.openingPreference = turns[0].action;
  const calls: { stage: string; body: string }[] = [];
  let turn = 0;
  const client = new AiClient(async (_, init) => {
    const { stage } = requestInspections.getSnapshot()[0];
    const body = String(init?.body);
    calls.push({ stage, body });
    if (process.env.GLOBAL_TIME_CAPTURE) captures.push({ protocol, turn, stage, body });
    const scene = turns[turn];
    const block = (commands: string) => '<thinking>核对事实。</thinking><说明>按现场更新。</说明><命令>\n' + commands + '\n</命令>';
    const response = stage === 'story' ? '<正文>' + scene.text + '</正文><短期记忆>' + scene.text + '</短期记忆><变量规划>[]</变量规划>'
      : stage === 'entities' ? '<接触者>[]</接触者>' + block(scene.place ?? '')
        : stage === 'variables' ? block(scene.commands.join('\n')) : block(JSON.stringify(emptyTalentWorld));
    return talentJson(protocol === 'vertex' ? 'gemini' : protocol, response);
  });
  const runner = new TurnCoordinator(repo, client);
  try {
    const original = await createProfileSave(repo, form, route.settings);
    let draft = (await repo.loadDraft(original.saveId))!;
    for (const [index, scene] of turns.entries()) {
      turn = index;
      calls.length = 0;
      const before = await repo.load(original.saveId);
      const result = await runner.generate({ ...route, draft });
      expect(result.status).toBe('complete');
      expect(await repo.load(original.saveId)).toEqual(before);
      expect(calls.map(call => call.stage)).toEqual(['story', 'entities', 'variables', 'world']);
      for (const { stage, body } of calls) {
        const context = sentContext(payloadMessages(JSON.parse(body), protocol));
        expect(body).not.toContain(pendingOpeningClock);
        expect(body).not.toContain('synthetic-time-key');
        expect(body.match(/｜V3\.0/gu)).toHaveLength(2);
        expect(body).not.toMatch(/｜V2\.0|当前固定现代中国|确定合法中国标准时间|ISO 8601，\+08:00/);
        expect(context.OPENING_CITY).toMatchObject({ name: '东京', region: '日本' });
        if (!index && stage === 'variables') {
          expect(context.OPENING_CITY).toMatchObject({ currencyWindows: expect.arrayContaining([expect.objectContaining({ id: 'JPY', precision: 0 })]) });
          expect(body).toContain('玩家明确的资产和币种优先');
        } else expect(context.OPENING_CITY).not.toHaveProperty('currencyWindows');
        const projected = stage === 'world' ? scene : turns[index - 1];
        if (!projected) {
          expect(context.CURRENT_TIME).toEqual({ worldClock: expect.stringContaining('待确认'),
            worldWeekday: expect.stringContaining('待开局'), timeZone: opening.timeZone });
          expect(context.SAVE_STATE).toMatchObject({ worldClock: null, timeZone: opening.timeZone });
        } else {
          expect(context.CURRENT_TIME).toEqual(projected.clock);
          expect(context.SAVE_STATE).toMatchObject({ worldClock: projected.clock.worldClock, timeZone: projected.clock.timeZone,
            protagonist: { locationId: projected.locationId } });
        }
        if (stage === 'world') {
          expect(context.TIME_WINDOW).toEqual({ from: index ? before.worldClock : opening.worldClock, to: scene.clock.worldClock });
          expect(context.worldClock).toBe(scene.clock.worldClock);
        }
        if (index === 2 && stage === 'story') expect(context.TIME_PREFLIGHT).toMatchObject({
          from: arrival.worldClock, targetAt: waiting.worldClock, calendar: { fromWeekday: '星期日', targetWeekday: '星期一' },
        });
      }
      const committed = await repo.commitTurn(submission(result.draft, turns[index + 1]?.action ?? ''));
      expect(committed.state).toMatchObject({ timeZone: scene.clock.timeZone, worldClock: scene.clock.worldClock,
        protagonist: { locationId: scene.locationId }, openingCityId: turns[0].locationId });
      expect(committed.state.economy.balances).toEqual({ JPY: { cash: 9700 } });
      draft = committed.draft;
    }
  } finally {
    runner.dispose();
    repo.close();
  }
});

it.each(ProtocolSchema.options)('%s 创角城市按所选地区单次补全，不泄露人物或推断时区', async protocol => {
  const { config, vault } = configure(protocol);
  const text = '海港周边有渡轮和通勤列车。';
  const transport = vi.fn<typeof fetch>(async () => talentJson(protocol === 'vertex' ? 'gemini' : protocol, text));
  const input = { kind: 'city' as const, cityName: 'Sydney', cityRegion: 'Australia · New South Wales', cityIntro: '',
    person: { name: '仅供内部人物字段', age: '', gender: '' } };
  await expect(completeCreation(input, config, vault, { officialEdition: 'v3', signal: new AbortController().signal }, new AiClient(transport)))
    .resolves.toEqual({ kind: 'city', text });
  expect(transport).toHaveBeenCalledTimes(1);
  const body = String(transport.mock.calls[0][1]?.body);
  expect(body).toContain(input.cityRegion);
  expect(body).toContain('辨别同名地点');
  expect(body).not.toMatch(/现代中国都市人生模拟|仅供内部人物字段|Sydney\/|Australia\/Sydney/);
  if (process.env.GLOBAL_TIME_CAPTURE) captures.push({ protocol, turn: -1, stage: 'creation.city', body });
});

it('无时区旧 Z 时刻保留兼容日历，明确 UTC 的同一时刻按其本地日期', () => {
  const worldClock = '2026-12-20T16:00:00Z';
  expect(promptTime({ worldClock })).toEqual({ worldClock: '2026-12-21T00:00:00+08:00', worldWeekday: '星期一' });
  expect(promptTime({ worldClock, timeZone: 'UTC' })).toEqual({
    worldClock, worldWeekday: '星期日', timeZone: 'UTC', utcOffset: '+00:00',
  });
});
