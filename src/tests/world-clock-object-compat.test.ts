import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { SaveRepository } from '../services/storage/saveRepository';
import { commitCommands } from '../domain/commands';
import { parsePartialVariables } from '../services/validation/partialOutputs';
import { travelReply } from './fixtures/globalTravel';
import { completeDraft, submission } from './fixtures/turn';
import { worldDraft } from './fixtures/world';

import { home, later, localClockGame, samples, start, zone } from './fixtures/localClockObject';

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
