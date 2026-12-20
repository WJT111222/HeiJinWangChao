import { describe, expect, it } from 'vitest';
import { commitCommands, DomainCommandSchema, type DomainCommand } from '../domain/commands';
import { GameStateSchema } from '../domain/state';
import { effectiveTurnClock } from '../domain/timePreflight';
import { prepareVariableProjection } from '../domain/turnProjection';
import { editableVariablePath, validateVariableEdit } from '../domain/playerVariables';
import { manualRetryOnly } from '../services/ai/errors';
import { parsePartialVariables } from '../services/validation/partialOutputs';
import { game, story } from './fixtures/game';
import { departure, arrival, travelReply } from './fixtures/globalTravel';
import { worldDraft } from './fixtures/world';

function regular() {
  const state = game();
  state.timeZone = 'Asia/Shanghai';
  state.worldClock = departure;
  state.turnNumber = 1;
  state.journal.push({ turnId: 'old', revision: 0, story, relatedActorRefs: [] });
  return state;
}
const clock = (worldClock: string, commandId = 'clock'): DomainCommand =>
  ({ type: 'SetWorldClock', commandId, worldClock, evidence: '已确认的时刻' });
const set = (state: ReturnType<typeof game>, at: string) =>
  commitCommands(state, 'advance-' + state.revision, state.revision, [clock(at)]);

describe('同一时钟的落地与恢复边界', () => {
  it('春季跳时不能静默纠正；秋季重复小时按偏移先后，向前跨越时钟可回拨', () => {
    const start = { ...regular(), timeZone: 'America/New_York', worldClock: '2026-03-08T01:55:00-05:00' };
    expect(() => set(start, '2026-03-08T02:30:00-05:00')).toThrow(expect.objectContaining({ code: 'TIME_OFFSET' }));
    const spring = set(start, '2026-03-08T03:05:00-04:00');
    expect(Date.parse(spring.worldClock) - Date.parse(start.worldClock)).toBe(600_000);
    const first = set(spring, '2026-11-01T01:50:00-04:00');
    const second = set(first, '2026-11-01T01:10:00-05:00');
    expect(Date.parse(second.worldClock) - Date.parse(first.worldClock)).toBe(1_200_000);
    expect(() => set(second, first.worldClock)).toThrow(expect.objectContaining({ code: 'TIME_REVERSED' }));
    expect(set(second, '2026-11-01T06:10:00Z').worldClock).toBe(second.worldClock);
    expect(effectiveTurnClock(second, worldDraft(false), [clock('2026-11-01T06:10:00Z')]).endAt).toBe(second.worldClock);
  });

  it('旧中国夏时制档案仍按已保存的偏移推进，未支持地区能读，新增矛盾时刻不落档', () => {
    const state = { ...regular(), timeZone: undefined, worldClock: '1988-07-01T00:00:00+08:00' };
    const next = set(state, '1988-07-02T00:00:00+08:00');
    expect(next.worldClock).toBe('1988-07-02T00:00:00+08:00');
    expect(next.timeZone).toBeUndefined();
    next.timeZone = 'Future/Region';
    const saved = GameStateSchema.parse(next);
    expect(saved.worldClock).toBe(next.worldClock);
    expect(() => set(saved, '1988-07-02T01:00:00+08:00')).toThrow(expect.objectContaining({ code: 'TIME_ZONE' }));
    expect(saved).toEqual(next);
  });

  it('玩家可修正时钟，不能用偏移、已确认异区地点或只读时区绕过抵达', () => {
    const state = regular();
    state.locations.la = { id: 'la', name: '洛杉矶', timeZone: arrival.timeZone };
    expect(editableVariablePath(['worldClock'], state)).toBe(true);
    expect(validateVariableEdit(state, { ...state, worldClock: '2026-12-20T15:00:00+08:00' }).worldClock)
      .toBe('2026-12-20T15:00:00+08:00');
    expect(() => validateVariableEdit(state, { ...state, worldClock: arrival.at })).toThrow(/偏移/);
    expect(() => validateVariableEdit(state, { ...state, timeZone: arrival.timeZone })).toThrow(/只读/);
    expect(() => validateVariableEdit(state, { ...state, protagonist: { ...state.protagonist, locationId: 'la' } })).toThrow(/抵达/);
    expect(editableVariablePath(['locations','la','timeZone'], state)).toBe(false);
    expect(editableVariablePath(['journal','0','scene','timeZone'], state)).toBe(false);
    expect(DomainCommandSchema.safeParse({ type: 'CreateLocation', commandId: 'fake', evidence: '目标', location: state.locations.la }).success).toBe(false);
    expect(() => commitCommands(state, 'offscreen', 0, [], undefined, undefined, undefined, [clock(arrival.at)]))
      .toThrow(expect.objectContaining({ code: 'STAGE_PERMISSION' }));
  });

  it('目的地沿用原阶段建档权限，不依赖地名，时间暂停沿用绝对时刻，其他坏字段继续单独隔离', async () => {
    const state = regular(), draft = worldDraft(false);
    draft.story!.variableGuide = [{ group: 'time', subjectHint: 'time:pause', observedFact: '2026-12-21T02:00:00+08:00', textEvidence: '停下' }];
    state.locations.la = { id: 'la', name: '异地机场' };
    const illegal = travelReply(arrival, 'la', 'set locations[la] = {"name":"越权建档"}');
    await expect(parsePartialVariables(illegal, state, draft)).rejects.toMatchObject({ code: 'permission' });
    const text = travelReply(arrival, 'la', 'set weatherText = 12');
    const result = await parsePartialVariables(text, state, draft);
    expect(result.settlement?.skipped).toHaveLength(1);
    const prepared = prepareVariableProjection(state, draft, result.commands);
    const after = commitCommands(state, draft.turnId, 0, prepared.commands);
    expect(after.locations.la).toEqual({ id: 'la', name: '异地机场', timeZone: arrival.timeZone });
    expect(after.worldClock).toBe(arrival.at);
    expect(after.protagonist.locationId).toBe('la');
    expect(state.locations.la.timeZone).toBeUndefined();
  });

  it('旧档首程不靠偏移猜测抵达，原城市按稳定引用核对返程', async () => {
    const state = regular(), draft = worldDraft(false);
    delete state.timeZone;
    state.openingCityId = 'chongqing';
    state.locations.cafe = { id: 'cafe', name: '咖啡馆', parentId: 'chongqing' };
    state.locations.la = { id: 'la', name: '洛杉矶' };
    expect(() => set(state, arrival.at)).toThrow(expect.objectContaining({ code: 'TIME_OFFSET' }));
    const outbound = await parsePartialVariables(travelReply(arrival, 'la'), state, draft);
    const away = commitCommands(state, draft.turnId, 0, outbound.commands);
    expect(away.locations.chongqing.timeZone).toBe('Asia/Shanghai');
    expect(state.locations.chongqing.timeZone).toBeUndefined();
    for (const id of ['chongqing', 'cafe']) await expect(parsePartialVariables(travelReply('2026-12-20T22:00:00-08:00', id),
      away, { ...draft, turnId: 'return', baseSaveRevision: 1 }))
      .rejects.toMatchObject({ code: 'time_data', details: { domainRule: 'travel_location' } });
  });

  it.each(['set worldClock.at = "2026-12-20T10:00:00-08:00"', 'set timeZone = "America/Los_Angeles"'])(
    '不支持的拆分写法 %s 不允许单独结算位置或支出', async statement => {
      const state = regular();
      state.locations.la = { id: 'la', name: '目的地' };
      const reply = travelReply(departure, 'la', statement + '\nadd economy.balances[CNY].cash = -200');
      await expect(parsePartialVariables(reply, state, worldDraft(false)))
        .rejects.toMatchObject({ code: 'time_data', details: { domainRule: 'travel_location' } });
    });

  it('时区缺失或仅给出缩写，反馈 IANA 恢复建议且不能自动补算', async () => {
    const failure = await parsePartialVariables(travelReply({ ...arrival, timeZone: 'CST' }, 'la'), regular(), worldDraft(false))
      .catch(error => error);
    expect(failure).toMatchObject({ code: 'time_data', details: { domainRule: 'clock_time_zone' } });
    expect(manualRetryOnly.has(failure)).toBe(true);
    expect(failure.message).toContain('IANA');
  });

  it('多时钟按整回合比较耗时，错误的末时钟不会取代抵达，且不触发补算', async () => {
    const state = regular(), draft = worldDraft(false);
    state.locations.la = { id: 'la', name: '目的地' };
    const text = travelReply(arrival, 'la');
    const step = 'set worldClock = "2026-12-20T15:00:00+08:00"';
    const result = await parsePartialVariables(text.replace('set worldClock', step + '\nset worldClock'), state, draft);
    expect(commitCommands(state, draft.turnId, 0, result.commands).worldClock).toBe(arrival.at);
    const bad = travelReply(arrival, 'la', 'set worldClock = "2026-12-20T10:15:00-08:00"');
    const failure = await parsePartialVariables(bad, state, draft).catch(error => error);
    expect(failure).toMatchObject({ code: 'time_data', details: { domainRule: 'travel_location' } });
    expect(manualRetryOnly.has(failure)).toBe(true);
  });
});
