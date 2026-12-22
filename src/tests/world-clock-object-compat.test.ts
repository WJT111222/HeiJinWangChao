import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { SaveRepository } from '../services/storage/saveRepository';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { settleTurn } from '../domain/turnCommit';
import { compileVariableCommands } from '../executors/variableText';
import { parseVariableText } from '../parsers/variableText';
import { buildCreationState } from '../ui/creation/model';
import { defaultSettings } from '../ui/settings/model';
import { commitCommands } from '../domain/commands';
import { parsePartialVariables } from '../services/validation/partialOutputs';
import { travelReply } from './fixtures/globalTravel';
import { completeDraft, submission } from './fixtures/turn';
import { worldDraft } from './fixtures/world';

import { initialCompanionCreation } from './fixtures/initialCompanions';
import { installHistoricalDatabase, storageHistory } from './fixtures/storageHistory';
import { variableTextEnvelope } from './fixtures/variableReply';
import { home, later, legacyClockGame, localClockGame, reportedClock, samples, start, zone } from './fixtures/localClockObject';

const update = 'set protagonist.emotionText = "放松"';

it.each(samples)('玩家样本 $locationId $at $elapsedSeconds 与字符串命令等效', async sample => {
  const state = localClockGame(), draft = worldDraft(false);
  const ordinary = await parsePartialVariables(travelReply(sample.at, undefined, update), state, draft);
  const object = await parsePartialVariables(travelReply(sample, undefined, update), state, draft);
  expect(object.commands).toEqual(ordinary.commands);
  expect(object.settlement?.skipped ?? []).toEqual([]);
  const saved = commitCommands(state, draft.turnId, state.revision, object.commands, state.updatedAt);
  expect(saved).toEqual(commitCommands(state, draft.turnId, state.revision, ordinary.commands, state.updatedAt));
  expect(saved).toMatchObject({ worldClock: sample.at, timeZone: zone, protagonist: { locationId: home, emotionText: '放松' } });
  expect(saved.locations).toEqual(state.locations);
  expect(state.worldClock).toBe(start);
});

it.each(['room', 'suzhou'])('同时区移动到 %s 独立于时钟对象里的原地点', async destination => {
  const state = localClockGame(), draft = worldDraft(false);
  const object = await parsePartialVariables(travelReply(samples[2], destination, update), state, draft);
  const ordinary = await parsePartialVariables(travelReply(later, destination, update), state, draft);
  expect(object.commands).toEqual(ordinary.commands);
  const saved = commitCommands(state, draft.turnId, state.revision, object.commands, state.updatedAt);
  expect(saved).toMatchObject({ worldClock: later, timeZone: zone, protagonist: { locationId: destination, emotionText: '放松' } });
  expect(saved.locations).toEqual(state.locations);
});

it('对象的 UTC 时刻按字符串规则投影，冗余地点引用不会建档', async () => {
  const state = localClockGame(), draft = worldDraft(false);
  const at = '2026-10-18T01:54:00Z';
  const result = await parsePartialVariables(travelReply({ at, timeZone: zone, locationId: 'absent' }), state, draft);
  const next = commitCommands(state, draft.turnId, state.revision, result.commands);
  expect(next).toMatchObject({ worldClock: later, timeZone: zone, protagonist: { locationId: home } });
  expect(next.locations).toEqual(state.locations);
});

it.each(['room', 'unknown'])('合规的同时区抵达 %s 保留原有地点锚定和耗时', async destination => {
  const state = localClockGame(), draft = worldDraft(false);
  const input = { at: later, timeZone: zone, locationId: destination, elapsedSeconds: 240 };
  const result = await parsePartialVariables(travelReply(input, destination), state, draft);
  const { at, ...arrival } = input;
  expect(result.commands[0]).toMatchObject({ worldClock: at, arrival });
  const next = commitCommands(state, draft.turnId, state.revision, result.commands);
  expect(next.protagonist.locationId).toBe(destination);
  expect(next.locations[destination].timeZone).toBe(zone);
});

it('同城移动中的冗余耗时与字符串一样处理，并保留地点层级', async () => {
  const state = localClockGame(), draft = worldDraft(false);
  const input = { ...samples[2], locationId: 'room' };
  const result = await parsePartialVariables(travelReply(input, 'room', update), state, draft);
  const next = commitCommands(state, draft.turnId, state.revision, result.commands);
  expect(next).toMatchObject({ worldClock: later, timeZone: zone, protagonist: { locationId: 'room', emotionText: '放松' } });
  expect(next.locations).toEqual(state.locations);
});

it.each([
  ['2026-03-08T03:05:00-04:00', undefined],
  ['2026-03-08T02:05:00-05:00', 'clock_offset'],
] as const)('纽约夏令时切换日保留抵达规则 %s', async (at, rule) => {
  const state = localClockGame(), draft = worldDraft(false);
  state.worldClock = '2026-03-08T07:00:00+08:00';
  const clock = { at, timeZone: 'America/New_York', locationId: 'terminal' };
  const result = parsePartialVariables(travelReply(clock, 'terminal', update), state, draft);
  if (rule) await expect(result).rejects.toMatchObject({ code: 'time_data', details: { domainRule: rule } });
  else {
    const next = commitCommands(state, draft.turnId, state.revision, (await result).commands);
    expect(next).toMatchObject({ worldClock: at, timeZone: clock.timeZone, protagonist: { locationId: 'terminal', emotionText: '放松' } });
    expect(next.locations.terminal.timeZone).toBe(clock.timeZone);
  }
});

it.each(['terminal', 'unknown'])('已确认异区目的地 %s 拒绝沿用旧时区声明', async destination => {
  const state = localClockGame(), draft = worldDraft(false);
  const extra = destination === 'unknown' ? 'set locations[unknown].state = {"parentId":"ny"}' : update;
  await expect(parsePartialVariables(travelReply(samples[2], destination, extra), state, draft))
    .rejects.toMatchObject({ code: 'time_data', details: { domainRule: 'travel_location', variableStep: 'simulation' } });
  expect(state.protagonist.locationId).toBe(home);
  expect(state.worldClock).toBe(start);
});

it.each([
  ['2026-10-18T09:49:00+08:00', 'clock_reversed'],
  ['2026-10-18T09:54:00+07:00', 'clock_offset'],
] as const)('普通对象继续拒绝 %s', async (at, rule) => {
  await expect(parsePartialVariables(travelReply({ ...samples[2], at }), localClockGame(), worldDraft(false)))
    .rejects.toMatchObject({ code: 'time_data', details: { domainRule: rule } });
});

it('对象日期不合法时沿用原错误', async () => {
  await expect(parsePartialVariables(travelReply({ ...samples[2], at: '2026-02-30T09:54:00+08:00' }), localClockGame(), worldDraft(false)))
    .rejects.toMatchObject({ code: 'time_data' });
});

it('冗余时钟地点不把同名地点指令绑为普通时钟的必需项', async () => {
  const state = localClockGame(), draft = worldDraft(false);
  const extra = 'set locations[shanghai] = {"name":"重复建档"}\n' + update;
  const ordinary = await parsePartialVariables(travelReply(later, undefined, extra), state, draft);
  const object = await parsePartialVariables(travelReply(samples[0], undefined, extra), state, draft);
  expect(ordinary.settlement?.skipped).toHaveLength(1);
  expect(object).toEqual(ordinary);
});

it('重开持久化的普通时钟候选后可以正式提交，重放保持一条正文及同一时钟', async () => {
  const state = localClockGame(), factory = new IDBFactory();
  const first = await SaveRepository.open('ordinary-clock', factory);
  try {
    const entry = { state };
    await first.importBackup(entry, (await first.compareBackup(entry)).confirmation);
    const variables = await parsePartialVariables(travelReply(samples[2], undefined, update), state, worldDraft(false));
    await completeDraft(first, { variables, narrative: '在石库门住宅里阅读。' });
  } finally { first.close(); }

  const reopened = await SaveRepository.open('ordinary-clock', factory);
  try {
    const { draft } = await reopened.loadGame(state.saveId);
    expect(draft?.variables?.result.commands[0]).toMatchObject({ type: 'SetWorldClock', worldClock: later });
    expect(draft?.variables?.result.commands[0]).not.toHaveProperty('arrival');
    const input = submission(draft!, '');
    const firstCommit = await reopened.commitTurn(input);
    expect(firstCommit.replayed).toBe(false);
    expect(firstCommit.state).toMatchObject({ worldClock: later, timeZone: zone, revision: state.revision + 1,
      protagonist: { locationId: home, emotionText: '放松' } });
    expect(firstCommit.state.journal.at(-1)?.story.narrative).toBe('在石库门住宅里阅读。');
    expect(firstCommit.state.journal).toHaveLength(2);
    expect(firstCommit.state.locations).toEqual(state.locations);
    const replay = await reopened.commitTurn(input);
    expect(replay.replayed).toBe(true);
    expect(replay.state).toEqual(firstCommit.state);
  } finally { reopened.close(); }
});

it.each([reportedClock, ...samples])('旧存档原地时钟 $at $locationId $elapsedSeconds 与字符串等效', async sample => {
  const state = legacyClockGame(), draft = worldDraft(false);
  const result = await parsePartialVariables(travelReply(sample, undefined, update), state, draft);
  const string = await parsePartialVariables(travelReply(sample.at, undefined, update), state, draft);
  expect(result).toEqual(string);
  const settled = commitCommands(state, draft.turnId, state.revision, result.commands);
  expect(settled.worldClock).toBe(sample.at);
  expect(settled.protagonist.locationId).toBe(home);
  expect(settled).not.toHaveProperty('timeZone');
  expect(settled.locations).toEqual(state.locations);
});

it.each([localClockGame, legacyClockGame])('原地的不同声明时区及冗余地点不影响既有时钟规则', async fixture => {
  const state = fixture(), draft = worldDraft(false);
  const plain = await parsePartialVariables(travelReply(later, undefined, update), state, draft);
  const object = await parsePartialVariables(travelReply({
    at: later, timeZone: 'America/New_York', locationId: 'absent', elapsedSeconds: 0,
  }, undefined, update), state, draft);
  expect(object).toEqual(plain);
  const withoutMetadata = await parsePartialVariables(variableTextEnvelope(
    '<命令>\nset worldClock = {"at":"' + later + '","timeZone":"CST","locationId":null,"elapsedSeconds":"无关"}\n' + update + '\n</命令>',
  ), state, draft);
  expect(withoutMetadata).toEqual(plain);
});

it.each(['room', 'suzhou', 'cn-320500'])('无时区旧档同时区移动到 %s 后仅由地点指令改变位置', async destination => {
  const state = legacyClockGame(), draft = worldDraft(false);
  state.locations['cn-320500'] = { id: 'cn-320500', name: '旧版自选城市' };
  const object = await parsePartialVariables(travelReply(reportedClock, destination), state, draft);
  const string = await parsePartialVariables(travelReply(reportedClock.at, destination), state, draft);
  expect(object).toEqual(string);
  expect(object.settlement?.skipped ?? []).toEqual([]);
  const next = commitCommands(state, draft.turnId, state.revision, object.commands);
  expect(next.protagonist.locationId).toBe(destination);
  if (state.locations[destination].timeZone) expect(next.timeZone).toBe(zone);
  else expect(next).not.toHaveProperty('timeZone');
  expect(next.locations).toEqual(state.locations);
});

it('旧档地点未挂城市层级时沿用已经保存的开局城市身份', async () => {
  const state = legacyClockGame(), draft = worldDraft(false);
  delete state.locations[home].parentId;
  const object = await parsePartialVariables(travelReply(reportedClock, 'room'), state, draft);
  expect(object).toEqual(await parsePartialVariables(travelReply(reportedClock.at, 'room'), state, draft));
  const next = commitCommands(state, draft.turnId, state.revision, object.commands);
  expect(next).toMatchObject({ worldClock: reportedClock.at, protagonist: { locationId: 'room' }, locations: state.locations });
  expect(next).not.toHaveProperty('timeZone');
});

it('已有海外时区的存档原地按存档时区推进，即使对象还写着上海', async () => {
  const state = localClockGame(), draft = worldDraft(false);
  state.timeZone = 'Europe/London';
  state.locations.london = { id: 'london', name: '伦敦', timeZone: state.timeZone };
  state.protagonist.locationId = 'london';
  state.worldClock = '2026-10-18T09:42:00+01:00';
  const at = '2026-10-18T09:55:00+01:00';
  const object = await parsePartialVariables(travelReply({ ...reportedClock, at }), state, draft);
  expect(object).toEqual(await parsePartialVariables(travelReply(at), state, draft));
  expect(commitCommands(state, draft.turnId, state.revision, object.commands)).toMatchObject({
    worldClock: at, timeZone: 'Europe/London', protagonist: { locationId: 'london' }, locations: state.locations,
  });
});

it('无时区旧档前往同一 UTC 偏移、不同已确认时区的地点仍须提供正确抵达信息', async () => {
  const state = legacyClockGame(), draft = worldDraft(false);
  state.locations.taipei = { id: 'taipei', name: '台北', timeZone: 'Asia/Taipei' };
  const clock = { ...reportedClock, locationId: 'taipei' };
  await expect(parsePartialVariables(travelReply(clock, 'taipei'), state, draft))
    .rejects.toMatchObject({ code: 'time_data', details: { domainRule: 'travel_location' } });
  const result = await parsePartialVariables(travelReply({ ...clock, timeZone: 'Asia/Taipei' }, 'taipei'), state, draft);
  expect(commitCommands(state, draft.turnId, state.revision, result.commands)).toMatchObject({
    worldClock: clock.at, timeZone: 'Asia/Taipei', protagonist: { locationId: 'taipei' },
  });
});

it('未写时区的旧档真实抵达纽约，抵达后原地忽略模型沿用的出发时区', async () => {
  const state = legacyClockGame(), travelDraft = worldDraft(false);
  state.worldClock = '2026-03-08T07:00:00+08:00';
  const at = '2026-03-08T03:05:00-04:00';
  const travel = await parsePartialVariables(travelReply({
    at, timeZone: 'America/New_York', locationId: 'terminal',
  }, 'terminal'), state, travelDraft);
  expect(travel.commands[0]).toMatchObject({ type: 'SetWorldClock', arrival: { timeZone: 'America/New_York', locationId: 'terminal' } });
  const next = commitCommands(state, travelDraft.turnId, state.revision, travel.commands);
  expect(next).toMatchObject({ timeZone: 'America/New_York', worldClock: at, protagonist: { locationId: 'terminal' } });
  expect(next.locations.terminal.timeZone).toBe('America/New_York');
  const stationary = { ...travelDraft, turnId: 'after-arrival', baseSaveRevision: next.revision };
  const later = '2026-03-08T03:12:00-04:00';
  const reply = await parsePartialVariables(travelReply({ ...reportedClock, at: later }), next, stationary);
  expect(reply).toEqual(await parsePartialVariables(travelReply(later), next, stationary));
  const settled = commitCommands(next, stationary.turnId, next.revision, reply.commands);
  expect(settled).toMatchObject({ timeZone: 'America/New_York', worldClock: later, protagonist: { locationId: 'terminal' } });
  expect(settled.locations).toEqual(next.locations);
});

it('保留此前已经结算的抵达命令回执和精确重编译', async () => {
  const state = legacyClockGame(), draft = worldDraft(false);
  const line = travelReply({ ...reportedClock, locationId: 'room' }, 'room');
  const ast = parseVariableText('<命令>' + line.split('<命令>')[1]);
  if (!ast.ok) throw Error('无法解析测试输入');
  const context = { draft, expectedRevision: state.revision };
  const first = await compileVariableCommands(ast.value, state, context);
  if (!first.ok) throw Error('无法编译原始抵达');
  expect(first.value.commands[0]).toHaveProperty('arrival.locationId', 'room');
  const settled = commitCommands(state, draft.turnId, state.revision, first.value.commands);
  expect(settled.locations.room.timeZone).toBe(zone);
  const replay = await compileVariableCommands(ast.value, settled, context);
  expect(replay).toMatchObject({ ok: true, value: { commands: first.value.commands } });
  expect(commitCommands(settled, draft.turnId, state.revision, first.value.commands)).toEqual(settled);
});

it('V1.5.0 新建国内开局后保留确立时区，普通对象与字符串一致', async () => {
  const state = buildCreationState({ ...initialCompanionCreation(0), city: 'shanghai', cityConfirmed: true, clockMode: 'local' }, defaultSettings());
  const opening = rerollStory(createTurnDraft(state.saveId, 0, 'new-opening', 'opening', '', false, false, false), {
    turnKind: 'opening', narrative: '林舟翻开书。', summary: '开始读书。', variableGuide: [],
  });
  const opened = settleTurn(state, opening, state.updatedAt);
  expect(opened.timeZone).toBe(zone);
  const draft = { ...worldDraft(false), baseSaveRevision: opened.revision };
  const object = await parsePartialVariables(travelReply(reportedClock), opened, draft);
  expect(object).toEqual(await parsePartialVariables(travelReply(reportedClock.at), opened, draft));
  expect(commitCommands(opened, draft.turnId, opened.revision, object.commands)).toMatchObject({
    worldClock: reportedClock.at, timeZone: zone, protagonist: { locationId: opened.protagonist.locationId },
  });
});

it('打开 V1.4.5 冻结数据库后，无时区档仍按原东八区时钟提交并可重开', async () => {
  const factory = new IDBFactory(), fixture = storageHistory.find(item => item.label === 'saves-v1.4.5')!;
  await installHistoricalDatabase(fixture, factory);
  const repo = await SaveRepository.open(fixture.name, factory);
  let settled;
  try {
    const state = await repo.load('save-a');
    expect(state).not.toHaveProperty('timeZone');
    const draft = { ...worldDraft(false), baseSaveRevision: state.revision, turnId: 'legacy-clock' };
    const result = await parsePartialVariables(travelReply(reportedClock, undefined, update), state, draft);
    expect(result).toEqual(await parsePartialVariables(travelReply(reportedClock.at, undefined, update), state, draft));
    settled = await repo.save(state.saveId, state.revision, draft.turnId, result.commands);
    expect(settled).toMatchObject({ worldClock: reportedClock.at,
      protagonist: { locationId: state.protagonist.locationId, emotionText: '放松' } });
    expect(settled).not.toHaveProperty('timeZone');
    expect(settled.locations).toEqual(state.locations);
  } finally { repo.close(); }
  const reopened = await SaveRepository.open(fixture.name, factory);
  try { expect(await reopened.load('save-a')).toEqual(settled); }
  finally { reopened.close(); }
});
