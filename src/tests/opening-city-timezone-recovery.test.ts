import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { expect, it, onTestFinished, vi } from 'vitest';
import { configureTurnStages } from '../domain/drafts';
import { openingTimeZone } from '../domain/openingTime';
import { canEditOpeningTimeZone, openingTimeZoneEditKind } from '../domain/openingTimeZoneEdit';
import { sameTimeZone } from '../domain/timeZoneLinks';
import { storyGuideRawLimit } from '../domain/state';
import { request, transaction } from '../services/storage/idb';
import { readControl } from '../services/storage/turnUndo';
import { reserveStageSession } from '../workflows/stageGuard';
import { AiClient } from '../services/ai/client';
import type { AiStage } from '../services/ai/configuration';
import { readFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { SaveRepository } from '../services/storage/saveRepository';
import { createProfileSave, newCreation } from '../ui/creation/model';
import { TurnCoordinator } from '../workflows/turnCoordinator';
import { sentContext } from './fixtures/contextAssertions';
import { augustOpening as sf } from './fixtures/openingAugust';
import { talentAi, talentJson } from './fixtures/talentAi';
import { submission } from './fixtures/turn';

async function setup(zone = sf.timeZone) {
  const factory = new IDBFactory(), options = talentAi('deepseek');
  const open = () => SaveRepository.open('timezone-recovery', factory);
  const repo = await open();
  onTestFinished(() => repo.close());
  const form = { ...newCreation(), ...structuredClone(sf.form) };
  form.customCity.geography.timeZone = zone;
  const state = await createProfileSave(repo, form, options.settings);
  const calls: string[] = [], contexts: Record<string, unknown>[] = [];
  const outputs: Record<AiStage, string> = { ...sf };
  const client = new AiClient(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    calls.push(body.model);
    contexts.push(sentContext(body.messages));
    return talentJson('deepseek', outputs[body.model as AiStage]);
  });
  const generate = async (db = repo) => {
    const runner = new TurnCoordinator(db, client);
    try { return await runner.generate({ ...options, draft: (await db.loadDraft(state.saveId))! }); }
    finally { runner.dispose(); }
  };
  return { factory, repo, state, outputs, calls, contexts, options, open, generate };
}

const cases = [sf.timeZone, 'Asia/Shanghai', 'America/New_York'].flatMap(zone =>
  (['variables', 'mixedVariables'] as const).map(key => ({ zone, key })));

it.each(cases)('八月旧金山开局 $zone / $key，沿用正文与实体，不重复发放资金或旅馆', async ({ zone, key }) => {
  const { repo, state, outputs, generate, open, contexts, calls } = await setup(zone);
  const { saveId } = state;
  outputs.variables = sf[key];
  const retry = zone !== sf.timeZone;
  if (retry) {
    const error = await generate().catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'time_data', details: { domainRule: 'opening_time_unavailable', variableStep: 'simulation' } });
    expect(readFailureDiagnostic(error)?.openingTime).toMatchObject({ reason: 'opening_offset', savedTimeZone: zone,
      clockSource: 'variables', receivedOffset: '-07:00', expectedOffset: zone === 'Asia/Shanghai' ? '+08:00' : '-04:00' });
    const old = await repo.loadGame(saveId);
    expect(old.state).toEqual(state);
    expect(old.draft?.stageStatus).toMatchObject({ story: 'ready', entities: 'ready', variables: 'failed' });
    const next = await repo.setOpeningTimeZone(old, sf.timeZone);
    expect(calls).toEqual(['story', 'entities', 'variables']);
    expect(next.draft).toMatchObject({ story: old.draft!.story, userInput: old.draft!.userInput, entities: old.draft!.entities });
    expect(next.state).toMatchObject({ timeZone: sf.timeZone, openingCityProfile: { geography: { timeZone: sf.timeZone } },
      openingInitializationPending: true, openingTimePending: true, economy: state.economy });
  }
  repo.close();
  const db = await open();
  onTestFinished(() => db.close());
  const { draft } = await generate(db);
  expect(calls).toEqual(['story', 'entities', ...(retry ? ['variables'] : []), 'variables', 'world']);
  expect(contexts.at(-2)!.SAVE_STATE).toHaveProperty('timeZone', sf.timeZone);
  expect(contexts[0].OPENING_TIME).toHaveProperty('timeZone', zone);
  expect(contexts.at(-2)!.OPENING_TIME).toEqual({ status: 'pending' });
  expect(contexts.at(-1)!.TIME_WINDOW).toEqual({ from: sf.startAt, to: sf.endAt });
  const clocks = draft.variables!.result.commands.filter(c => c.type === 'SetWorldClock');
  expect(clocks.map(c => c.worldClock)).toEqual([sf.startAt, sf.endAt]);
  expect(clocks.every(c => !c.arrival)).toBe(true);
  const submit = submission(draft, '');
  await db.commitTurn(submit);
  expect((await db.commitTurn(submit)).replayed).toBe(true);
  db.close();
  const reopened = await open();
  onTestFinished(() => reopened.close());
  const saved = await reopened.load(saveId);
  expect(saved).toMatchObject({ turnNumber: 1, revision: 1, worldClock: sf.endAt, timeZone: sf.timeZone,
    journal: [{ scene: { worldClock: sf.startAt, timeZone: sf.timeZone } }],
    locations: { 'motel-taohua-base': { name: '桃花汽车旅馆', parentId: state.openingCityId } },
    economy: { properties: { 'motel-asset': { locationId: 'motel-taohua-base', currencyId: 'USD' } } },
    protagonist: { locationId: 'motel-taohua-base', profession: '桃花帮老大' },
    protagonistFaction: { organizationId: 'taohua_gang', position: '老大', joinedAt: sf.endAt } });
  expect(saved.economy.balances).toEqual({ USD: { cash: 430000 } });
  expect(Object.keys(saved.economy.properties)).toEqual(['motel-asset']);
  expect(Object.keys(saved.organizations)).toEqual(['taohua_gang']);
  expect(Object.keys(saved.items)).toEqual(['coat_0', 'coat_1']);
  for (const { id } of sf.form.companions)
    expect(saved.npc[id]).toMatchObject({ onScene: true, locationId: 'motel-taohua-base', lastInteractionAt: sf.endAt });
});

it.each(['variables', 'mixedVariables'] as const)('旅馆隔离时两组合法开局时钟仍可独立结算 %s', async key => {
  const { state, repo, outputs, generate } = await setup();
  outputs.entities = sf.entities.replace(sf.form.customCity.id, 'missing');
  outputs.variables = sf[key];
  const { draft } = await generate();
  expect(draft.entities?.result.rejectedSuggestions).toContainEqual(expect.objectContaining({ reference: 'motel-taohua-base' }));
  const { state: saved } = await repo.commitTurn(submission(draft, ''));
  expect(saved.worldClock).toBe(sf.endAt);
  expect(saved.protagonist.locationId).toBe(state.protagonist.locationId);
  expect(saved.locations).not.toHaveProperty('motel-taohua-base');
  expect(saved.economy.properties).not.toHaveProperty('motel-asset');
  expect(saved.economy.balances).toEqual({ USD: { cash: 430000 } });
  expect(saved.protagonistFaction?.organizationId).toBe('taohua_gang');
});

it('关闭变量时从被旧偏移拒绝的完整正文对象重建时间，复用原出处与正文，零额外请求', async () => {
  const { repo, state, options, outputs, calls, generate } = await setup('Asia/Shanghai');
  Object.assign(options.settings.runtime, { useEntityStage: false, useVariableStage: false, useWorldStage: false });
  const clock = { startAt: sf.startAt, endAt: sf.endAt };
  outputs.story = sf.story.replace(JSON.stringify(JSON.stringify(clock)), JSON.stringify(clock));
  const error = await generate().catch((e: unknown) => e);
  expect(readFailureDiagnostic(error)?.openingTime).toMatchObject({ reason: 'opening_offset', clockSource: 'story' });
  const before = await repo.loadGame(state.saveId);
  expect(before.draft!.story!.variableGuide).toEqual([]);
  await repo.setOpeningTimeZone(before, sf.timeZone);
  const { draft } = await generate();
  expect(draft.story).toEqual({ ...before.draft!.story, variableGuide: [
    { group: 'time', subjectHint: 'time:opening', observedFact: JSON.stringify(clock) },
  ] });
  expect(calls).toEqual(['story']);
  const { state: saved } = await repo.commitTurn({ draft, nextAction: '', useVariableStage: false, useWorldStage: false });
  expect(saved.worldClock).toBe(sf.endAt);
  expect(canEditOpeningTimeZone(saved)).toBe(false);
  await expect(repo.setOpeningTimeZone(await repo.loadGame(state.saveId), 'UTC')).rejects.toMatchObject({ code: 'OPENING_TIME' });
});

it.each(['场外失败', '就绪', '缓存'])('%s 后失效旧时区的现场与场外，仅保留可复核的实体', async mode => {
  const { state, repo, outputs, generate, calls } = await setup();
  if (mode === '场外失败') {
    outputs.world = '{"worldCommands":"bad"}';
    await expect(generate()).rejects.toThrow();
  } else await generate();
  const ready = (await repo.loadDraft(state.saveId))!;
  expect(ready.variables?.validation).toBe('validated');
  if (mode === '缓存') {
    const cached = configureTurnStages(ready, { useVariableStage: false, useWorldStage: false });
    expect(cached.inactiveCandidates?.world).toBeDefined();
    await repo.saveDraft(cached, ready.draftRevision);
  }
  const next = await repo.setOpeningTimeZone(await repo.loadGame(state.saveId), 'America/Vancouver');
  expect(next.draft?.entities).toEqual(ready.entities);
  expect(next.draft?.variables).toBeUndefined();
  expect(next.draft?.world).toBeUndefined();
  expect(next.draft?.inactiveCandidates).toBeUndefined();
  expect(calls).toEqual(['story', 'entities', 'variables', 'world']);
  await expect(repo.commitTurn(submission(ready, ''))).rejects.toThrow();
  outputs.world = sf.world;
  const { draft } = await generate();
  expect(calls.slice(4)).toEqual(['variables', 'world']);
  expect((await repo.commitTurn(submission(draft, ''))).state.timeZone).toBe('America/Vancouver');
});

it.each(['仅快照', '缺时区', '当前地点和城市快照冲突'])('历史国际档 %s 允许纠正，不补发开局权限或改写无关地点', async mode => {
  const { repo, state } = await setup('Asia/Shanghai');
  const legacy = { ...structuredClone(state), saveId: 'legacy', initialCompanionProfiles: undefined };
  const city = legacy.openingCityId!;
  if (mode === '当前地点和城市快照冲突') {
    legacy.timeZone = 'America/New_York';
    legacy.locations[city].timeZone = legacy.timeZone;
  } else delete legacy.timeZone;
  const profile = legacy.openingCityProfile!;
  if (mode === '缺时区' && 'geography' in profile) delete profile.geography.timeZone;
  legacy.locations.tokyo = { id: 'tokyo', name: '东京', timeZone: 'Asia/Tokyo' };
  delete legacy.openingInitializationPending;
  await repo.create(legacy);
  const before = await repo.loadGame(legacy.saveId);
  if (mode === '仅快照') {
    await repo.setOpeningTimeZone(before, 'Asia/Shanghai');
    expect(await repo.loadGame(legacy.saveId)).toEqual(before);
    await repo.setOpeningTimeZone(before, 'Asia/Chongqing');
    expect(await repo.loadGame(legacy.saveId)).toEqual(before);
  }
  const { state: next } = await repo.setOpeningTimeZone(before, sf.timeZone);
  expect(next).toMatchObject({ timeZone: sf.timeZone, openingCityProfile: { geography: { timeZone: sf.timeZone } } });
  if (mode === '当前地点和城市快照冲突') expect(next.locations[city].timeZone).toBe(sf.timeZone);
  expect(next.locations.tokyo).toEqual(legacy.locations.tokyo);
  expect(next.openingInitializationPending).toBeUndefined();
});

it('既定时刻、旧固定时钟、国内档、已有回执均不可改，重复确认与非法输入不落盘', async () => {
  const { repo, state, factory } = await setup();
  const before = await repo.loadGame(state.saveId);
  const raw = await repo.exportRaw(state.saveId);
  for (const changed of [
    { worldClock: sf.startAt, openingTimePending: undefined }, { worldClock: '1980-08-15T21:00:00Z', openingTimePending: undefined, timeZone: undefined },
    { openingCityId: 'shanghai', openingCityProfile: undefined },
  ]) expect(canEditOpeningTimeZone({ ...state, ...changed })).toBe(false);
  await repo.setOpeningTimeZone(before, sf.timeZone);
  await expect(repo.setOpeningTimeZone(before, 'Unknown/Zone')).rejects.toMatchObject({ code: 'TIME_ZONE' });
  expect(await repo.exportRaw(state.saveId)).toEqual(raw);
  const db = await request(factory.open('timezone-recovery'));
  try {
    await transaction(db, ['turnReceipts'], 'readwrite', tx =>
      request(tx.objectStore('turnReceipts').put({ saveId: state.saveId, turnId: 'already-committed' })));
  } finally { db.close(); }
  await expect(repo.setOpeningTimeZone(before, 'UTC')).rejects.toMatchObject({ code: 'OPENING_TIME' });
  await expect(repo.setOpeningTimeZone(before, 'US/Pacific')).rejects.toMatchObject({ code: 'OPENING_TIME' });
  expect(await repo.loadGame(state.saveId)).toEqual(before);
});

it('生成锁、跨页锁、旧草稿与同名备份替换均挡住过期修改', async () => {
  const { repo, open, state } = await setup();
  const other = await open();
  onTestFinished(() => other.close());
  const before = await other.loadGame(state.saveId);
  const change = () => other.setOpeningTimeZone(before, 'UTC');
  const session = reserveStageSession(state.saveId);
  try { await expect(change()).rejects.toMatchObject({ code: 'STORY_BUSY' }); } finally { session.release(); }
  vi.stubGlobal('navigator', { locks: { request: (_: string, _options: object, work: (lock: null) => unknown) => work(null) } });
  try { await expect(change()).rejects.toMatchObject({ code: 'STORY_BUSY' }); } finally { vi.unstubAllGlobals(); }
  await repo.saveDraft(configureTurnStages(before.draft!, { useWorldStage: false }), before.draft!.draftRevision);
  await expect(change()).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  await expect(other.setOpeningTimeZone(before, 'US/Pacific')).rejects.toMatchObject({ code: 'DRAFT_CONFLICT' });
  const current = await repo.loadGame(state.saveId);
  await repo.setOpeningTimeZone(current, 'Asia/Tokyo');
  await expect(other.setOpeningTimeZone(current, 'UTC')).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  await repo.importBackup(before, (await repo.compareBackup(before)).confirmation, { overwrite: true });
  await expect(change()).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  expect(await repo.load(state.saveId)).toEqual(state);
});

it('草稿之后的控制记录写入失败，城市、地点、时区、候选与世界书来源一起回滚', async () => {
  const { repo, state, generate } = await setup();
  await generate();
  const basis = await repo.loadGame(state.saveId), before = await repo.exportRaw(state.saveId);
  const put = IDBObjectStore.prototype.put;
  const write = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'saveControls') throw new DOMException('模拟写入失败', 'QuotaExceededError');
    return put.apply(this, args);
  });
  try { await expect(repo.setOpeningTimeZone(basis, 'UTC')).rejects.toMatchObject({ name: 'QuotaExceededError' }); }
  finally { write.mockRestore(); }
  expect(await repo.exportRaw(state.saveId)).toEqual(before);
  expect((await generate()).draft).toEqual(basis.draft);
});

it('保留被截断的时间参考，不能将开头的完整对象单独当作正式依据', async () => {
  const { state, repo, generate, outputs, options, calls } = await setup('Asia/Shanghai');
  Object.assign(options.settings.runtime, { useEntityStage: false, useVariableStage: false, useWorldStage: false });
  const guide = [{ group: 'time', subjectHint: 'time:opening', observedFact: { startAt: sf.startAt, endAt: sf.endAt } }];
  const raw = JSON.stringify(guide).padEnd(storyGuideRawLimit, ' ') + '未完整内容';
  outputs.story = sf.story.replace(/<变量规划>.*<\/变量规划>/, '<变量规划>' + raw + '</变量规划>');
  await expect(generate()).rejects.toThrow();
  const old = await repo.loadGame(state.saveId);
  expect(old.draft?.story?.variableGuideRawTruncated).toBe(true);
  const corrected = await repo.setOpeningTimeZone(old, sf.timeZone);
  expect(corrected.draft?.story).toEqual(old.draft?.story);
  await expect(generate()).rejects.toThrow();
  expect(calls).toEqual(['story']);
  expect((await repo.load(state.saveId)).turnNumber).toBe(0);
});

it('生成前修正采用调用当时的草稿，后续上下文和时钟遵循玩家自选的东京时区', async () => {
  const { state, repo, generate, outputs, contexts, calls } = await setup();
  const old = await repo.loadGame(state.saveId);
  const input = old.draft!.userInput;
  vi.stubGlobal('navigator', { locks: { request: async (_: string, _options: object, work: (lock: object) => unknown) => {
    await Promise.resolve();
    return work({});
  } } });
  try {
    const save = repo.setOpeningTimeZone(old, 'Asia/Tokyo');
    old.draft!.userInput = '并发修改';
    expect((await save).draft?.userInput).toBe(input);
  } finally { vi.unstubAllGlobals(); }
  expect(calls).toEqual([]);
  for (const stage of ['story', 'entities', 'variables'] as const)
    outputs[stage] = outputs[stage].replaceAll('-07:00', '+09:00').replaceAll(sf.timeZone, 'Asia/Tokyo');
  const { draft } = await generate();
  expect(contexts[0].OPENING_TIME).toMatchObject({ timeZone: 'Asia/Tokyo', playerPreference: input });
  expect(contexts[2].SAVE_STATE).toHaveProperty('timeZone', 'Asia/Tokyo');
  expect(calls).toEqual(['story', 'entities', 'variables', 'world']);
  const saved = await repo.commitTurn(submission(draft, ''));
  expect(saved.state).toMatchObject({ timeZone: 'Asia/Tokyo', worldClock: sf.endAt.replace('-07:00', '+09:00') });
});

it.each(['就绪', '缓存'])('等价别名保留%s候选、原件及全部版本，重新读取继续开局不重复请求', async mode => {
  const { state, repo, factory, generate, calls } = await setup();
  const { draft } = await generate();
  expect(draft.variables?.validation).toBe('validated');
  expect(draft.world?.validation).toBe('validated');
  if (mode === '缓存') {
    const cached = configureTurnStages(draft, { useVariableStage: false, useWorldStage: false });
    expect(cached.inactiveCandidates).toMatchObject({ variables: draft.variables, world: draft.world });
    await repo.saveDraft(cached, draft.draftRevision);
  }
  const db = await request(factory.open('timezone-recovery'));
  onTestFinished(() => db.close());
  const read = async () => ({
    game: await repo.loadVariableSnapshot(state.saveId),
    control: await transaction(db, ['saveControls'], 'readonly', tx => readControl(tx, state.saveId)),
  });
  const before = await read();
  expect(before.control?.storyOrigin).toBeDefined();
  const write = vi.spyOn(IDBObjectStore.prototype, 'put');
  try {
    const result = await repo.setOpeningTimeZone(before.game, 'US/Pacific');
    const after = await read();
    expect(write.mock.calls).toHaveLength(0);
    expect(result).toStrictEqual(before.game);
    expect(after).toStrictEqual(before);
  } finally { write.mockRestore(); }
  const resumed = await generate();
  expect(calls).toEqual(['story', 'entities', 'variables', 'world']);
  expect((await repo.commitTurn(submission(resumed.draft, ''))).state.worldClock).toBe(sf.endAt);
});

it.each([
  [sf.timeZone, 'US/Pacific'], ['America/New_York', 'US/Eastern'], ['Asia/Kolkata', 'Asia/Calcutta'],
  ['Europe/Kyiv', 'Europe/Kiev'], ['UTC', 'Etc/UTC'], [sf.timeZone, 'america/los_angeles'],
])('国际开局 %s 和 %s 双向确认都保留原值', async (zone, alias) => {
  for (const [from, to] of [[zone, alias], [alias, zone]]) {
    expect(sameTimeZone(from, to)).toBe(true);
    const { repo, state } = await setup(from);
    const before = await repo.loadVariableSnapshot(state.saveId);
    expect(before.state.timeZone).toBe(from);
    expect(openingTimeZoneEditKind(state, to)).toBe('none');
    expect(await repo.setOpeningTimeZone(before, to)).toStrictEqual(before);
    expect(await repo.loadVariableSnapshot(state.saveId)).toStrictEqual(before);
  }
});

it.each([
  [sf.timeZone, 'America/New_York'], [sf.timeZone, 'America/Vancouver'], [sf.timeZone, 'Asia/Shanghai'],
  ['Europe/London', 'UTC'], ['Asia/Shanghai', 'Asia/Singapore'],
])('不同地区 %s 与 %s 不靠即时偏移合并', async (from, to) => {
  expect(sameTimeZone(from, to)).toBe(false);
  const { state, repo } = await setup(from);
  expect(openingTimeZoneEditKind(state, to)).toBe('change');
  const next = await repo.setOpeningTimeZone(await repo.loadVariableSnapshot(state.saveId), to);
  expect(openingTimeZone(next.state)).toBe(to);
});

it('空值、非法标识和浏览器不支持的链接不能借等价比较绕过校验', async () => {
  const { repo, state } = await setup();
  const before = await repo.loadVariableSnapshot(state.saveId);
  const unsupported = new Proxy(Intl.DateTimeFormat, {
    construct(target, args) {
      if (args[1]?.timeZone === 'US/Pacific') throw new RangeError('模拟不支持别名');
      return Reflect.construct(target, args);
    },
  });
  vi.stubGlobal('Intl', Object.create(Intl, { DateTimeFormat: { value: unsupported } }));
  try {
    for (const zone of ['', 'invalid', '-07:00', 'Unknown/Zone', 'US/Pacific']) {
      expect(sameTimeZone(zone, zone)).toBe(false);
      expect(sameTimeZone(sf.timeZone, zone)).toBe(false);
      await expect(repo.setOpeningTimeZone(before, zone)).rejects.toMatchObject({ code: 'TIME_ZONE' });
    }
  } finally { vi.unstubAllGlobals(); }
  expect(await repo.loadVariableSnapshot(state.saveId)).toStrictEqual(before);
});

it.each(['仅正文', '实体完成', '现场完成', '场外失败'])('等价别名不改写%s的草稿与开关，继续时只请求未完成阶段', async mode => {
  const { state, repo, generate, options, outputs, calls } = await setup();
  const runtime = options.settings.runtime;
  runtime.useEntityStage = mode !== '仅正文';
  runtime.useVariableStage = runtime.useEntityStage && mode !== '实体完成';
  runtime.useWorldStage = mode === '场外失败';
  if (runtime.useWorldStage) {
    outputs.world = '{"worldCommands":"bad"}';
    await expect(generate()).rejects.toThrow();
  } else await generate();
  const before = await repo.loadVariableSnapshot(state.saveId);
  expect(before.draft?.stageStatus).toEqual({ story: 'ready', entities: runtime.useEntityStage ? 'ready' : 'skipped',
    variables: runtime.useVariableStage ? 'ready' : 'skipped', world: runtime.useWorldStage ? 'failed' : 'skipped' });
  expect(await repo.setOpeningTimeZone(before, 'US/Pacific')).toStrictEqual(before);
  expect(await repo.loadVariableSnapshot(state.saveId)).toStrictEqual(before);
  Object.assign(runtime, { useEntityStage: true, useVariableStage: true, useWorldStage: true });
  outputs.world = sf.world;
  const resumed = await generate();
  expect(calls).toEqual(['story', 'entities', 'variables', 'world', ...(mode === '场外失败' ? ['world'] : [])]);
  expect((await repo.commitTurn(submission(resumed.draft, ''))).state.worldClock).toBe(sf.endAt);
});

it.each(['US/Pacific', 'America/New_York'])('快照含 %s 时允许以存档主时区修正，等价拼写修正保留候选', async snapshot => {
  const { state, repo, generate, factory, calls } = await setup();
  await generate();
  const profile = state.openingCityProfile!;
  if (!('geography' in profile)) throw new Error('缺少国际快照');
  profile.geography.timeZone = snapshot;
  state.locations[state.protagonist.locationId].timeZone = sf.timeZone;
  const db = await request(factory.open('timezone-recovery'));
  try { await transaction(db, ['saves'], 'readwrite', tx => request(tx.objectStore('saves').put(state))); }
  finally { db.close(); }
  const before = await repo.loadVariableSnapshot(state.saveId);
  expect(() => openingTimeZone(before.state)).toThrow('开局时区与城市快照不符');
  const repairOnly = snapshot === 'US/Pacific';
  expect(openingTimeZoneEditKind(before.state, sf.timeZone)).toBe(repairOnly ? 'repair' : 'change');
  const fixed = await repo.setOpeningTimeZone(before, sf.timeZone);
  expect(openingTimeZone(fixed.state)).toBe(sf.timeZone);
  expect(fixed.state.locations[state.protagonist.locationId].timeZone).toBe(sf.timeZone);
  expect(fixed.epoch).not.toBe(before.epoch);
  expect(await repo.loadVariableSnapshot(state.saveId)).toStrictEqual(fixed);
  if (repairOnly) expect(fixed.draft).toStrictEqual(before.draft);
  else {
    expect(fixed.draft?.variables).toBeUndefined();
    expect(fixed.draft?.world).toBeUndefined();
  }
  const resumed = await generate();
  expect(calls).toEqual(['story', 'entities', 'variables', 'world', ...(repairOnly ? [] : ['variables', 'world'])]);
  expect((await repo.commitTurn(submission(resumed.draft, ''))).state.worldClock).toBe(sf.endAt);
});
