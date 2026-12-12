import { expect, it } from 'vitest';
import { GameStateSchema } from '../domain/state';
import { nearbyEvents, nearbySchedule } from '../domain/events/nearby';
import { worldEventSchedule } from '../domain/events/schedule';
import { deleteEvent } from '../domain/events/lifecycle';
import { settleTurn } from '../domain/turnCommit';
import { sharedContext } from '../prompts/sharedContext';
import { parsePartialWorld } from '../services/validation/partialOutputs';
import { nearbyDiagnostics } from '../services/validation/worldOutput';
import { stagedFixture } from './fixtures/stageScope';
import { stageContext, stageCommand, mainStage, subStage, endStage } from './fixtures/eventStages';

it('模型判断层级和文字地点；同一主事件的并行阶段只计一次，离开后仍照常到期', () => {
  const { state } = stageContext();
  state.locations.clinic = { id: 'clinic', name: '诊所', parentId: state.protagonist.locationId };
  state.events['main-stage'].locationText = '街角新开的诊所';
  state.events['stage-one'].locationId = 'clinic';
  state.events['stage-two'] = subStage('stage-two');
  expect(nearbySchedule(state)).toMatchObject({ basis: 'same_location_only', count: 0, ongoingTotal: 1, softLimit: 8, events: [
    { id: 'main-stage', locationText: '街角新开的诊所' }, { id: 'stage-one', locationId: 'clinic' }, { id: 'stage-two' },
  ], locations: { clinic: { parentId: state.protagonist.locationId } } });
  expect(nearbySchedule(state)).not.toHaveProperty('target');
  state.nearbyAssessment = { locationId: state.protagonist.locationId, eventIds: Object.keys(state.events) };
  expect(nearbySchedule(state).count).toBe(1);
  state.protagonist.locationId = 'clinic';
  expect(nearbySchedule(state)).toMatchObject({ count: 1, basis: 'same_location_only', eventIds: ['stage-one'] });
  state.locations.remote = { id: 'remote', name: '外地' };
  state.protagonist.locationId = 'remote';
  state.worldClock = '2027-01-04T00:00:00+08:00';
  expect(nearbyEvents(state)).toMatchObject({ count: 0, ongoingTotal: 1 });
  expect(worldEventSchedule(state, state).due.map(entry => entry.eventId)).toContain('stage-one');
});

it('附近判断的去重与省略不影响结算，全局数量独立于附近数量', async () => {
  const { state, draft, response } = stageContext('2027-01-02T00:00:00+08:00');
  const command = (id: string) => stageCommand({ ...mainStage(), id, title: id, status: 'active', sourceTurnIds: [draft.turnId],
    locationText: '街口', developmentPhase: '酝酿', revealVia: '路过看到' });
  response.eventCommands = [command('first'), command('second')];
  for (const [reported, count] of [[['first', 'first', 'unknown'], 1], [['second', 'first', 'stage-one'], 3], [42, 0]] as const) {
    const result = await parsePartialWorld(JSON.stringify({ ...response, nearbyEventIds: reported }), state, draft);
    expect(result.eventCommands).toHaveLength(2);
    expect(nearbyDiagnostics.get(result)).toMatchObject({ count, ongoingTotal: 3, softLimitExceeded: false });
    const next = settleTurn(state, stagedFixture({ ...draft, world: { storyRevision: draft.storyRevision, candidateRevision: 1,
      requestRevision: 0, basedOnVariableRevision: draft.variables!.candidateRevision, validation: 'validated', result }, stageStatus: { ...draft.stageStatus, world: 'ready' } }), state.updatedAt);
    const saved = GameStateSchema.parse(JSON.parse(JSON.stringify(next)));
    expect(nearbyEvents(saved).count).toBe(count);
    expect(saved.events.first).toMatchObject({ locationText: '街口', developmentPhase: '酝酿', revealVia: '路过看到' });
    const story = sharedContext(saved, 2, '', false).SAVE_STATE;
    expect(story).not.toHaveProperty('nearbyAssessment');
    expect(story.events.first).not.toHaveProperty('revealVia');
  }
});

it.each([8, 9])('全局 %i 件时只记录超限诊断，仍可正式写入全部合法事件', async ongoingTotal => {
  const { state, draft, response } = stageContext('2027-01-02T00:00:00+08:00');
  response.eventCommands = Array.from({ length: ongoingTotal - 1 }, (_, index) => {
    const id = `nearby-${index}`;
    return stageCommand({ ...mainStage(), id, title: id, status: 'active', sourceTurnIds: [draft.turnId] });
  });
  const result = await parsePartialWorld(JSON.stringify({ ...response, nearbyEventIds: [] }), state, draft);
  expect(result.eventCommands).toEqual(response.eventCommands);
  expect(result.settlement).toBeUndefined();
  expect(nearbyDiagnostics.get(result)).toMatchObject({ count: 0, ongoingTotal, softLimitExceeded: ongoingTotal === 9 });
  const next = settleTurn(state, stagedFixture({ ...draft, world: { storyRevision: draft.storyRevision, candidateRevision: 1,
    requestRevision: 0, basedOnVariableRevision: draft.variables!.candidateRevision, validation: 'validated', result }, stageStatus: { ...draft.stageStatus, world: 'ready' } }), state.updatedAt);
  expect(nearbySchedule(GameStateSchema.parse(JSON.parse(JSON.stringify(next))))).toMatchObject({ ongoingTotal, softLimit: 8 });
});

it('旧存档缺地点仍可读；未来与已结束事件排除在进行中事件外', () => {
  const { state } = stageContext();
  const old = GameStateSchema.parse(JSON.parse(JSON.stringify(state)));
  expect(nearbySchedule(old).events).toHaveLength(2);
  old.events['stage-one'].status = 'resolved';
  old.events['main-stage'].startAt = '2030-01-01T00:00:00+08:00';
  expect(nearbyEvents(old, Object.keys(old.events))).toMatchObject({ count: 0, ongoingTotal: 0 });
});

it('已有详情的退役事件保留文字地点', () => {
  const { state } = stageContext();
  state.events['stage-one'] = { ...endStage(state.events['stage-one']), locationText: '河边的旧货摊' };
  deleteEvent(state, 'stage-one', 'resolved', 'stage-current');
  expect(state.retiredEvents['stage-one'].detail?.locationText).toBe('河边的旧货摊');
  const archive = sharedContext(state, 2, '', false).SAVE_STATE.retiredEvents['stage-one'];
  expect(archive).toHaveProperty('detail');
  expect(archive).not.toHaveProperty('detail.locationText');
});
