import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { rerollStory } from '../domain/drafts';
import { projectTurn } from '../domain/turnProjection';
import { SaveRepository } from '../services/storage/saveRepository';
import { parsePartialVariables } from '../services/validation/partialOutputs';
import { arrival, departure, seedTravel, travelReply } from './fixtures/globalTravel';
import { completeDraft, submission } from './fixtures/turn';
import { variableTextEnvelope } from './fixtures/variableReply';

const id = 'save-a';
let repo: SaveRepository;
beforeEach(async () => {
  repo = await SaveRepository.open('travel', new IDBFactory());
  await seedTravel(repo);
});
afterEach(() => { vi.restoreAllMocks(); repo.close(); });

async function begin(locationId = 'la') {
  const { state, draft: waiting } = await repo.loadGame(id);
  const name = state.locations[locationId].name;
  const bound = await repo.bindTurnAction(waiting!, '前往' + name, true, true, false);
  const narrative = '飞机降落，林舟已抵达' + name + '。';
  const draft = rerollStory(bound, { turnKind: 'regular', narrative, summary: narrative, variableGuide: [] });
  return { state, draft, narrative };
}

async function travel(clock: typeof arrival) {
  const { state, draft, narrative } = await begin(clock.locationId);
  const variables = await parsePartialVariables(travelReply(clock, clock.locationId), state, draft);
  expect(variables.commands.map(c => c.type)).toEqual(['SetWorldClock', 'UpdateProtagonist']);
  return submission(await completeDraft(repo, { variables, narrative, summary: narrative }), '');
}

it.each([
  ['未写入主角位置且普通时钟偏移错误', arrival, undefined, 'clock_offset'],
  ['将主角写入另一地点', arrival, 'cabin', 'travel_location'],
  ['目标地点不存在', { ...arrival, locationId: 'unknown' }, 'unknown', 'travel_location'],
  ['抵达耗时比实际少一秒', { ...arrival, elapsedSeconds: 43199 }, 'la', 'travel_duration'],
  ['时区与同一绝对时刻的偏移矛盾', { ...arrival, at: '2026-12-20T11:00:00-07:00' }, 'la', 'clock_offset'],
  ['时区不受支持', { ...arrival, timeZone: 'Unknown/Zone' }, 'la', 'clock_time_zone'],
] as const)('%s时拒绝整组抵达候选，保留正式账目与待处理签到', async (_, clock, location, domainRule) => {
  const { state, draft } = await begin();
  const before = await repo.exportRaw(id);
  const reply = travelReply(clock, location, 'add economy.balances[USD].cash = -250');
  await expect(parsePartialVariables(reply, state, draft)).rejects.toMatchObject({ code: 'time_data', details: { domainRule } });
  expect(await repo.exportRaw(id)).toEqual(before);
});

it('已知北京的位置不能在未声明到达时钟时单独写入或隔离后只扣款', async () => {
  await repo.commitTurn(await travel(arrival));
  const { state, draft } = await begin('beijing');
  expect(state.locations.beijing.timeZone).toBe('Asia/Shanghai');
  const reply = variableTextEnvelope('<命令>\nset protagonist.locationId = "beijing"\nadd economy.balances[USD].cash = -250\n</命令>');
  await expect(parsePartialVariables(reply, state, draft)).rejects.toMatchObject({
    code: 'time_data', details: { domainRule: 'travel_location' },
  });
  expect(await repo.load(id)).toEqual(state);
});

it('持久化候选即使标注已验证，丢失配套位置后也不能单独提交时区和时钟', async () => {
  const { state, draft, narrative } = await begin();
  const variables = await parsePartialVariables(travelReply(arrival, 'la'), state, draft);
  variables.commands = variables.commands.filter(command => command.type !== 'UpdateProtagonist');
  // Keep receipt counts internally consistent so the commit must check the actual command pair.
  if (variables.settlement) variables.settlement.accepted = variables.commands.length;
  const incomplete = await completeDraft(repo, { variables, narrative });
  const before = await repo.exportRaw(id);
  await expect(repo.commitTurn(submission(incomplete, ''))).rejects.toMatchObject({
    code: 'time_data', details: { domainRule: 'travel_location' },
  });
  expect(await repo.exportRaw(id)).toEqual(before);
});

it('回执写入失败时，抵达、签到、入账及撤回点全部回滚，恢复提交与重复提交只结算一次', async () => {
  const input = await travel(arrival), state = await repo.load(id);
  const projected = projectTurn(state, input.draft);
  expect(projected).toMatchObject({ worldClock: arrival.at, timeZone: arrival.timeZone, protagonist: { locationId: 'la' } });
  expect(projected.system?.tasks[0].status).toBe('completed');
  expect(state.worldClock).toBe(departure);
  const before = await repo.exportRaw(id);
  const original = IDBObjectStore.prototype.add;
  const failure = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'turnReceipts') throw new DOMException('mock receipt write', 'AbortError');
    return original.apply(this, args);
  });
  await expect(repo.commitTurn(input)).rejects.toThrow('mock receipt write');
  failure.mockRestore();
  expect(await repo.exportRaw(id)).toEqual(before);
  const committed = await repo.commitTurn(input);
  expect(committed.replayed).toBe(false);
  expect(committed.state.system).toEqual(projected.system);
  expect(committed.state.economy).toEqual(projected.economy);
  expect(committed.state.economy.balances).toEqual({ CNY: { cash: 10000, onlineBalance: 20500 }, USD: { cash: 4321, onlineBalance: 8765 } });
  const once = await repo.exportRaw(id);
  expect((await repo.commitTurn(input)).replayed).toBe(true);
  expect(await repo.exportRaw(id)).toEqual(once);
});

it('同档连续跨越日期变更线、45 分和半小时时区，旧时刻、签到及 24 小时周期不重复', async () => {
  const route = [
    arrival,
    { at: '2026-12-21T20:00:00+14:00', timeZone: 'Pacific/Kiritimati', locationId: 'kiritimati', elapsedSeconds: 43200 },
    { at: '2026-12-21T21:45:00+05:45', timeZone: 'Asia/Kathmandu', locationId: 'kathmandu', elapsedSeconds: 36000 },
    { at: '2026-12-21T23:30:00+05:30', timeZone: 'Asia/Kolkata', locationId: 'kolkata', elapsedSeconds: 7200 },
  ];
  let prior = await repo.load(id);
  for (const [index, point] of route.entries()) {
    const { state } = await repo.commitTurn(await travel(point));
    expect(state).toMatchObject({ worldClock: point.at, timeZone: point.timeZone, protagonist: { locationId: point.locationId } });
    expect(Date.parse(state.worldClock) - Date.parse(prior.worldClock)).toBe(point.elapsedSeconds * 1000);
    expect(state.journal.at(-1)?.scene).toMatchObject({ worldClock: prior.worldClock, timeZone: prior.timeZone, locationId: prior.protagonist.locationId });
    expect(state.journal.slice(0, -1)).toEqual(prior.journal);
    expect(state.events).toEqual(prior.events);
    expect(state.system?.records.filter(row => row.source === 'periodic')).toHaveLength(index === 0 ? 0 : 1);
    expect(Object.values(state.economy.incomes)).toMatchObject([{ currencyId: 'CNY', amount: 500, receivedAt: arrival.at }]);
    expect(await repo.readOfficialEdition(id)).toBe('v3');
    prior = state;
  }
});
