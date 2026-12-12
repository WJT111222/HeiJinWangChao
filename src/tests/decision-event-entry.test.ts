import { expect, it } from 'vitest';
import { decisionEntrySchedule, decisionEntryWaitTurns } from '../domain/events/decisionEntries';
import { presentPendingDecisions } from '../domain/events/interactions';
import { validateSceneEventUpdate } from '../domain/events/scenePermission';
import { worldEventSchedule } from '../domain/events/schedule';
import { projectTurn } from '../domain/turnProjection';
import { settleTurn } from '../domain/turnCommit';
import type { GameState } from '../domain/state';
import type { TurnDraft } from '../domain/drafts';
import { validateWorldOutput, decisionEntryDiagnostics } from '../services/validation/worldOutput';
import { composePrompt } from '../prompts/composer';
import { defaultSettings } from '../ui/settings/model';
import { issue194, handoffDeadline } from './fixtures/issue194';
import { stageCommand } from './fixtures/eventStages';
import { worldResult } from './fixtures/world';

const eventId = 'handoff-source';
const advancedClock = '2026-05-17T14:10:00+08:00';
const nextClock = '2026-05-17T14:20:00+08:00';
const eventEntry = (state: GameState) => state.events[eventId].protagonistEntry!;

function decision(status: 'pending' | 'presented' = 'pending') {
  const fixture = issue194(status);
  fixture.state.events[eventId].entryIntent = 'decision';
  return fixture;
}

function nextDraft(state: GameState, clock = state.worldClock) {
  const draft = issue194().draft;
  draft.baseSaveRevision = state.revision;
  draft.turnId = `decision-${state.turnNumber + 1}`;
  draft.variables!.result.commands = [{
    type: 'SetWorldClock', commandId: 'decision-clock', worldClock: clock, evidence: '本幕时间',
  }];
  return draft;
}

function historicalDraft(state: GameState) {
  const draft = nextDraft(state);
  const npc = state.npc['npc-a'];
  const perspectiveRequest = `切换到${npc.name}的视角`;
  const pastRequest = '仅回顾昨天的安排';
  draft.userInput = `${perspectiveRequest}，${pastRequest}。`;
  draft.story!.narrative = '昨天，他收好了资料。';
  draft.story!.variableGuide = [{ group: 'time', subjectHint: 'time:retrospective',
    observedFact: JSON.stringify({ npcId: npc.id, perspectiveRequest, pastRequest, temporalScope: 'past_only', currentPlotAdvances: false }) }];
  draft.variables!.result.commands = [];
  return draft;
}

function finish(state: GameState, draft: TurnDraft, output = worldResult()) {
  const result = validateWorldOutput(output, state, draft);
  return settleTurn(state, {
    ...draft, stageStatus: { ...draft.stageStatus, world: 'ready' },
    world: { storyRevision: draft.storyRevision, candidateRevision: 1, requestRevision: 0,
      basedOnVariableRevision: draft.variables!.candidateRevision, validation: 'validated', result },
  }, state.updatedAt);
}

const historicalWorld = { ...worldResult(), visibleHooks: [] };

it('在正文明示原渠道和提示；Story 无回执、实体和现场阶段关闭时仍结算呈现', () => {
  const { state, draft } = decision();
  const story = presentPendingDecisions(state, draft.story!);
  expect(story.narrative).toMatch(/^【抉择 · 电话】请核对样本清单/);
  expect(story.variableGuide).toHaveLength(1);
  expect(story.variableGuide[0].eventInteraction).toEqual({
    eventId, entryId: eventEntry(state).id, action: 'presented',
  });
  expect(presentPendingDecisions(state, story)).toBe(story);
  expect(draft.story!.variableGuide).toEqual([]);
  expect(projectTurn(state, { ...draft, variables: undefined, useVariableStage: false }).events[eventId].protagonistEntry?.status).toBe('presented');
  const committed = finish(state, draft);
  expect(eventEntry(committed)).toMatchObject({ status: 'presented', handledTurnId: draft.turnId });
  expect(decisionEntrySchedule(committed)).toEqual({
    waiting: [{ eventId, presentedTurnId: draft.turnId, waitedTurns: 1 }], unanswered: [],
  });
  expect(eventEntry(state).status).toBe('pending');
});

it('到期等待不需要结案或后继，World 只在排程里看到等待状态与计数', async () => {
  const { state, draft } = decision();
  const committed = finish(state, draft);
  const later = nextDraft(committed, advancedClock);
  const projected = projectTurn(committed, later);
  const result = validateWorldOutput(worldResult(), committed, later, true);
  expect(result.deferredEvents ?? []).not.toContain(eventId);
  expect(worldEventSchedule(committed, projected)).toMatchObject({
    due: [], waitingDecisionEntries: [{ eventId, presentedTurnId: draft.turnId, waitedTurns: 1, status: '等待主角回应' }],
  });
  expect(decisionEntryDiagnostics.get(result)).toMatchObject({ waiting: [{ eventId, waitedTurns: 1 }], unanswered: [] });
  const settings = defaultSettings();
  for (const kind of ['exploration', 'adventure'] as const) {
    const modeState = { ...committed, ...(kind === 'adventure' ? { playMode: { kind, cityWorldview: '此处是一座虚构城市。' } } : {}) };
    const prompt = await composePrompt({ stage: 'world', mode: later.turnKind, state: modeState, draft: later, userInput: later.userInput, settings });
    const messages = prompt.messages.map(message => message.content).join('\n');
    const context = JSON.parse(messages.match(/<GAME_CONTEXT>\n([\s\S]*?)\n<\/GAME_CONTEXT>/)![1]);
    expect(context.EVENT_SCHEDULE).toMatchObject({ waitingDecisionEntries: [{ eventId, waitedTurns: 1 }] });
    expect(context.SAVE_STATE.events).not.toHaveProperty(eventId);
    expect(context.OFFSCREEN_STATE.events ?? {}).not.toHaveProperty(eventId);
  }
  const pendingVariables: TurnDraft = { ...draft, variables: undefined, stageStatus: { ...draft.stageStatus, variables: 'pending' } };
  const preview = await composePrompt({ stage: 'world', mode: draft.turnKind, state, draft: pendingVariables, userInput: draft.userInput, settings });
  expect(preview.context.EVENT_SCHEDULE).toMatchObject({ waitingDecisionEntries: [{ eventId, presentedTurnId: draft.turnId, waitedTurns: 0 }] });
  const scene = structuredClone(committed);
  scene.events[eventId].actorRefs = [{ kind: 'protagonist', id: scene.protagonist.id }];
  expect(() => validateSceneEventUpdate(scene, scene, { ...scene.events[eventId], status: 'blocked' }, later.turnId, later.story))
    .toThrow(expect.objectContaining({ code: 'STAGE_ENTRY' }));
  const closeEarly = { ...worldResult(), eventCommands: [
    stageCommand({ ...issue194().terminal, entryIntent: 'decision', sourceTurnIds: [...committed.events[eventId].sourceTurnIds, later.turnId] }),
  ] };
  expect(() => validateWorldOutput(closeEarly, committed, later)).toThrow(expect.objectContaining({
    details: expect.objectContaining({ worldRule: 'event_entry' }),
  }));
});

it.each(['pending', 'presented'] as const)('纯历史回顾保留排程和旧档入场（%s），恢复当前剧情才开始计数', (status) => {
  const { state } = decision(status);
  const historical = historicalDraft(state);
  expect(eventEntry(projectTurn(state, historical))).toEqual(eventEntry(state));
  const recalled = finish(state, historical, historicalWorld);
  const twice = finish(recalled, historicalDraft(recalled), historicalWorld);
  expect(twice.events).toEqual(state.events);
  expect(twice.journal.slice(-2).map(turn => turn.story.narrative)).toEqual(['昨天，他收好了资料。', '昨天，他收好了资料。']);
  expect(decisionEntrySchedule(twice)).toEqual(decisionEntrySchedule(state));
  const resumed = nextDraft(twice, advancedClock);
  expect(decisionEntrySchedule(finish(twice, resumed)).waiting).toEqual([{ eventId, presentedTurnId: resumed.turnId, waitedTurns: 1 }]);
});

it('回顾时忽略当前抉择的拒绝和互动裁定，恢复剧情的第三回合仍可回应', () => {
  const { state, draft } = decision();
  const first = finish(state, draft);
  const second = finish(first, nextDraft(first, advancedClock));
  const historical = historicalDraft(second);
  historical.story!.variableGuide.push({ group: 'event', observedFact: '错误引用当前抉择', textEvidence: '历史描写',
    eventInteraction: { eventId, entryId: eventEntry(second).id, action: 'declined' } });
  expect(eventEntry(projectTurn(second, { ...historical, variables: undefined, useVariableStage: false }))).toEqual(eventEntry(second));
  const recalled = finish(second, historical, historicalWorld);
  const another = historicalDraft(recalled);
  another.story!.variableGuide.push({ group: 'event', observedFact: '错误引用当前互动', textEvidence: '历史描写',
    eventNarration: { eventId, at: recalled.worldClock, mode: 'enter' } });
  const resumed = finish(recalled, another, historicalWorld);
  expect(resumed.journal).toHaveLength(second.journal.length + 2);
  expect(resumed.events).toEqual(second.events);
  expect(decisionEntrySchedule(resumed)).toEqual(decisionEntrySchedule(second));
  const third = nextDraft(resumed);
  expect(decisionEntrySchedule(finish(resumed, third)).unanswered).toEqual([{ eventId, presentedTurnId: draft.turnId, waitedTurns: 3 }]);
  third.story!.variableGuide.push({ group: 'event', observedFact: '拒绝邀请', textEvidence: '本幕拒绝',
    eventInteraction: { eventId, entryId: eventEntry(second).id, action: 'declined' } });
  const terminal = { ...issue194().terminal, entryIntent: 'decision' as const,
    sourceTurnIds: [...resumed.events[eventId].sourceTurnIds, third.turnId] };
  const committed = finish(resumed, third, { ...worldResult(), eventCommands: [stageCommand(terminal)] });
  expect(eventEntry(committed)).toMatchObject({ status: 'declined', handledTurnId: third.turnId });
  expect(decisionEntrySchedule(committed)).toEqual({ waiting: [], unanswered: [] });
});

it('第三个已结算回合内拒绝、离开和实际进入互动均解除等待', () => {
  const { state, draft } = decision();
  const first = finish(state, draft);
  const second = finish(first, nextDraft(first, advancedClock));
  for (const action of ['declined', 'left', 'enter'] as const) {
    const ready = nextDraft(second);
    ready.story!.variableGuide.push({ group: 'event', observedFact: '主角已实际回应邀请', textEvidence: '本幕回应',
      ...(action === 'enter'
        ? { eventNarration: { eventId, mode: 'enter', at: second.worldClock } }
        : { eventInteraction: { eventId, action, entryId: eventEntry(second).id } }),
    });
    const projected = projectTurn(second, ready);
    expect(eventEntry(projected).status).toBe(action === 'enter' ? 'invalidated' : action);
    expect(decisionEntrySchedule(projected)).toEqual({ waiting: [], unanswered: [] });
    const end = { ...issue194().terminal, entryIntent: 'decision' as const,
      sourceTurnIds: [...second.events[eventId].sourceTurnIds, ready.turnId] };
    const committed = finish(second, ready, { ...worldResult(), eventCommands: [stageCommand(end)] });
    expect(committed.events[eventId].status).toBe('resolved');
    expect(decisionEntrySchedule(committed)).toEqual({ waiting: [], unanswered: [] });
  }
});

it('只计已结算回合，第三回合提交后下一轮按未回应结案，不需要后继', () => {
  const { state, draft } = decision();
  const first = finish(state, draft);
  const second = finish(first, nextDraft(first, advancedClock));
  const third = nextDraft(second, nextClock);
  for (let i = 0; i < 3; i++) {
    expect(decisionEntrySchedule(projectTurn(second, third)).waiting[0].waitedTurns).toBe(2);
  }
  const expired = finish(second, third);
  expect(eventEntry(expired)).toMatchObject({ status: 'invalidated', handledTurnId: third.turnId,
    textEvidence: expect.stringContaining('主角未回应') });
  const schedule = decisionEntrySchedule(expired);
  expect(schedule).toEqual({
    waiting: [], unanswered: [{ eventId, presentedTurnId: draft.turnId, waitedTurns: decisionEntryWaitTurns }],
  });
  const after = nextDraft(expired);
  const terminal = { ...expired.events[eventId], status: 'resolved' as const, outcome: 'failure' as const,
    resolvedAt: expired.worldClock, resolutionText: '主角没有回应，对方把核对权限交给了其他人。',
    sourceTurnIds: [...expired.events[eventId].sourceTurnIds, after.turnId] };
  const output = { ...worldResult(), eventCommands: [stageCommand(terminal)] };
  const validated = validateWorldOutput(output, expired, after);
  expect(decisionEntryDiagnostics.get(validated)).toEqual(schedule);
  const concluded = finish(expired, after, output);
  expect(concluded.events[eventId]).toMatchObject({ status: 'resolved', resolvedAt: expired.worldClock, fixedEndAt: handoffDeadline });
  expect(eventEntry(concluded)).toEqual(eventEntry(expired));
  expect(decisionEntrySchedule(concluded)).toEqual({ waiting: [], unanswered: [] });
});

it('旧档已经到期的已呈现抉择从下一个正式回合重计，原始档案保持原样', () => {
  const { state, draft } = decision('presented');
  state.worldClock = advancedClock;
  const snapshot = structuredClone(state);
  const later = nextDraft(state);
  expect(decisionEntrySchedule(projectTurn(state, later)).waiting).toEqual([{ eventId, waitedTurns: 0 }]);
  const committed = finish(state, later);
  expect(decisionEntrySchedule(committed).waiting).toEqual([{ eventId, presentedTurnId: later.turnId, waitedTurns: 1 }]);
  expect(eventEntry(committed).textEvidence).toContain(eventEntry(snapshot).textEvidence!);
  expect(state).toEqual(snapshot);
  expect(later.turnId).not.toBe(draft.turnId);
});

it('纯通知仍按旧规则呈现、收悉和处理到期入场', () => {
  const pending = issue194('pending');
  pending.state.events[eventId].entryIntent = 'notification';
  const story = structuredClone(pending.draft.story!);
  expect(presentPendingDecisions(pending.state, story)).toBe(story);
  expect(story).toEqual(pending.draft.story);
  const presented = issue194();
  presented.state.events[eventId].entryIntent = 'notification';
  expect(decisionEntrySchedule(projectTurn(presented.state, presented.draft))).toEqual({ waiting: [], unanswered: [] });
  expect(() => validateWorldOutput(presented.response, presented.state, presented.draft)).toThrow(expect.objectContaining({
    details: expect.objectContaining({ eventEntryReason: 'missing_successor' }),
  }));
});
