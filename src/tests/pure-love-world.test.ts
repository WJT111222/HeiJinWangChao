import { expect, it } from 'vitest';
import { commitCommands, DomainCommandSchema, type DomainCommand } from '../domain/commands';
import { TurnDraftSchema, type TurnDraft } from '../domain/drafts';
import { freezeChat } from '../domain/phoneChat';
import { changeManualPartner } from '../domain/pureLove/apply';
import { emptyPureLove } from '../domain/pureLove/schema';
import type { GameState } from '../domain/state';
import { settleTurn } from '../domain/turnCommit';
import { projectTurn } from '../domain/turnProjection';
import { parseWorld } from '../services/validation/aiOutputs';
import { actionTime, npcUpdate, projectedTime, worldDraft, worldResult, worldState } from './fixtures/world';

type Observation = Extract<DomainCommand, { type: 'ApplyPureLoveBackground' }>;
const npcId = 'npc-a';
const expected = '2026-10-18T09:00:00+08:00';
const following = '2026-10-18T10:00:00+08:00';

function archive() {
  const state = worldState();
  state.relationshipMode = 'pureLove';
  state.pureLove = emptyPureLove();
  state.haremGenderPreference = 'any';
  state.locations.clinic = { id: 'clinic', name: '社区卫生中心' };
  Object.assign(state.npc[npcId], { gender: 'male', age: 34, phoneContact: { status: 'known' } });
  state.contactNpcIds = [npcId];
  changeManualPartner(state, { npcId, identityKey: state.npc[npcId].identityKey });
  return state;
}
const active = (state: GameState) => state.pureLove!.segments[state.pureLove!.activeSegmentId!];
function observation(state: GameState, changes: Observation['changes']): Observation {
  return { type: 'ApplyPureLoveBackground', commandId: 'observe', evidence: '社区义诊排班',
    npcId, identityKey: state.npc[npcId].identityKey, segmentId: active(state).id, expectedRevision: state.revision, changes };
}
function scene(state: GameState, clock = projectedTime) {
  const draft = worldDraft(true, state.turnNumber ? 'regular' : 'opening');
  draft.turnId = 'shift-' + state.turnNumber;
  draft.baseSaveRevision = state.revision;
  draft.variables!.result.commands = [{ type: 'SetWorldClock', commandId: 'clock', worldClock: clock, evidence: '本幕结束' }];
  return draft;
}
function candidate(state: GameState, draft: TurnDraft, ...commands: DomainCommand[]) {
  const result = parseWorld(JSON.stringify(worldResult(commands)), state, draft);
  return TurnDraftSchema.parse({
    ...draft, stageStatus: { ...draft.stageStatus, world: 'ready' },
    world: { storyRevision: draft.storyRevision, requestRevision: 0, candidateRevision: 1, validation: 'validated',
      basedOnEntityRevision: draft.entities?.candidateRevision, basedOnVariableRevision: draft.variables?.candidateRevision, result },
  });
}
function advance(state: GameState, clock: string, changes?: Observation['changes']) {
  const draft = candidate(state, scene(state, clock), ...(changes ? [observation(state, changes)] : []));
  return settleTurn(state, draft, state.updatedAt);
}

it('先写动态后写合法场外移动，档案仍采样最终 NPC 地点，当前目标与个人长期目标各自保留', () => {
  const state = archive(), before = structuredClone(state);
  const changes = { activity: { text: '义诊接待', startedAt: actionTime, expectedEndAt: expected },
    innerThought: '想把诊室重新布置一下。', longTermGoals: ['攻读公共卫生硕士'] };
  const patch = observation(state, changes);
  const move = npcUpdate({ locationId: 'clinic' });
  const draft = candidate(state, scene(state), patch, move);
  expect(state).toEqual(before);
  const preview = projectTurn(state, draft, draft.world!.result.worldCommands);
  expect(state).toEqual(before);
  const result = settleTurn(state, draft, state.updatedAt);
  expect(result.pureLove).toEqual(preview.pureLove);
  expect(result.protagonist.locationId).toBe('chongqing');
  expect(result.npc[npcId]).toEqual({ ...state.npc[npcId], locationId: 'clinic' });
  const source = { turnId: draft.turnId, at: projectedTime, reason: patch.evidence };
  expect(active(result)).toMatchObject({
    status: 'unconfirmed', activity: { ...changes.activity, ...source, observedLocationId: 'clinic' },
    innerThought: { ...source, text: changes.innerThought }, longTermGoals: { ...source, goals: changes.longTermGoals },
  });
});

it('延续由模型声明，延期与提前保留原开始，过期和时间跳跃不自动结算活动', () => {
  const start = advance(archive(), projectedTime, {
    activity: { text: '值班', startedAt: actionTime, expectedEndAt: expected }, innerThought: '准备交接。',
  });
  const prolonged = advance(start, expected, { activity: { text: '继续接诊', expectedEndAt: following } });
  expect(active(prolonged).activity).toMatchObject({ startedAt: actionTime, expectedEndAt: following });
  const early = advance(prolonged, expected, { activity: { text: '准备下班', expectedEndAt: expected } });
  expect(active(early).activity).toMatchObject({ startedAt: actionTime, expectedEndAt: expected });
  const future = '2027-02-09T10:00:00+08:00';
  const jumped = advance(early, future);
  expect(active(jumped)).toEqual(active(early));
  const interrupted = advance(jumped, future, { activity: { text: '在外地访学', startedAt: null, expectedEndAt: null } });
  expect(active(interrupted).activity).toMatchObject({ text: '在外地访学', startedAt: null, expectedEndAt: null, at: future });
  expect(active(interrupted).innerThought).toEqual(active(start).innerThought);
  expect(active(interrupted).timeline).toEqual([]);
});

it.each(['现场', '接触后离场', '私聊'] as const)('%s时只允许观察伴侣，不授予 World 通用 NPC 写入权', kind => {
  const state = advance(archive(), projectedTime);
  const draft = scene(state, expected);
  if (kind === '现场') state.npc[npcId].onScene = true;
  if (kind === '接触后离场') {
    state.npc[npcId].onScene = true;
    draft.useEntityStage = true;
    draft.stageStatus.entities = 'ready';
    draft.entities = { storyRevision: 1, candidateRevision: 1, requestRevision: 0, validation: 'structural',
      contactedNpcIds: [npcId], result: { commands: [{ ...npcUpdate({ onScene: false, locationId: 'clinic' }),
        commandId: 'leave', expectedRevision: state.revision }], rejectedSuggestions: [], unresolved: [] } };
    draft.variables!.basedOnEntityRevision = 1;
  }
  if (kind === '私聊') {
    draft.userInput = '询问排班';
    draft.phonePending = [{ id: crypto.randomUUID(), text: '今天值班吗？', baseTurnId: state.journal.at(-1)!.turnId,
      at: state.worldClock, reply: { npcId, status: 'replied', text: '刚换班。' } }];
    draft.phoneFreeze = freezeChat(draft.phonePending);
  }
  const watch = observation(state, { activity: { text: '交接排班', startedAt: expected, expectedEndAt: null } });
  const sceneOnly = projectTurn(state, draft);
  const settled = settleTurn(state, candidate(state, draft, watch), state.updatedAt);
  expect(settled.npc[npcId]).toEqual(sceneOnly.npc[npcId]);
  expect(active(settled).activity?.observedLocationId).toBe(sceneOnly.npc[npcId].locationId);
  const forbidden = { ...npcUpdate(), expectedRevision: state.revision };
  expect(() => candidate(state, draft, watch, forbidden)).toThrow();
});

it('越权、错身份、错段落、时间倒置及版本错误不能污染档案，也不能通过独立写入或关闭阶段绕过', () => {
  const state = archive(), draft = scene(state), copy = structuredClone(state);
  const cmd = observation(state, { innerThought: '查阅进修申请表。' });
  for (const changes of [{}, { status: 'married' }, { jointPlan: [] }, { activeGoals: [] }, { diary: '原文' },
    { activity: { text: '整理', startedAt: null, expectedEndAt: null, observedLocationId: 'clinic' } }])
    expect(DomainCommandSchema.safeParse({ ...cmd, changes }).success).toBe(false);
  for (const patch of [
    { identityKey: 'wrong' }, { segmentId: 'wrong' }, { expectedRevision: 4 },
    { changes: { activity: { text: '候诊', startedAt: expected, expectedEndAt: null } } },
    { changes: { activity: { text: '候诊', startedAt: projectedTime, expectedEndAt: actionTime } } },
  ]) expect(() => candidate(state, draft, { ...cmd, ...patch })).toThrow();
  expect(() => candidate(state, draft, cmd, { ...cmd, commandId: 'second', changes: { longTermGoals: ['访学'] } })).toThrow();
  expect(() => candidate(worldState(), draft, cmd)).toThrow();
  expect(() => projectTurn(state, { ...draft, useWorldStage: false }, [cmd])).toThrow();
  expect(() => commitCommands(state, 'standalone', state.revision, [cmd])).toThrow();
  expect(state).toEqual(copy);
});
