import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DomainCommand } from '../domain/commands';
import type { TurnDraft } from '../domain/drafts';
import { GameStateSchema } from '../domain/state';
import type { GameState } from '../domain/state';
import type { WorldEvent, WorldTask } from '../domain/events/schema';
import { projectTurn } from '../domain/turnProjection';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { AiError } from '../services/ai/errors';
import { stageResponses } from '../services/ai/stageResponses';
import { SaveRepository } from '../services/storage/saveRepository';
import { parseTextVariables, validateWorldCandidate } from '../services/validation/aiOutputs';
import { nearbyDiagnostics } from '../services/validation/worldOutput';
import { worldNormalizationNotes } from '../services/validation/worldSceneWrites';
import { runtimeLogEvent } from '../ui/game/runtimeLog';
import { WorldStage } from '../workflows/worldStage';
import { event, gameTime, task } from './fixtures/game';
import { issue194 } from './fixtures/issue194';
import { sceneWorldSettings } from './fixtures/stageScope';
import { seedFixtureTurn, submission } from './fixtures/turn';
import { variableTextEnvelope } from './fixtures/variableReply';
import { actionTime, npcUpdate, worldDraft, worldResult, worldState } from './fixtures/world';

const actor = { kind: 'npc', id: 'npc-a' } as const;
const later = '2026-10-18T09:00:00+08:00';
const saveTask = (value: WorldTask, commandId = `diagnostic:${value.id}`): Extract<DomainCommand, { type: 'SaveTask' }> =>
  ({ type: 'SaveTask', commandId, task: value, evidence: '合成任务字段' });
const saveEvent = (value: WorldEvent, commandId = `diagnostic:${value.id}`): Extract<DomainCommand, { type: 'SaveEvent' }> =>
  ({ type: 'SaveEvent', commandId, event: value, evidence: '合成事件字段' });
const finishedTask = (id = 'task-fields'): WorldTask => ({
  ...task(id), actorRef: actor, status: 'completed',
  resolution: { at: gameTime, outcome: 'success', result: '任务已经结束', reason: '留下记录', sourceTurnId: 'turn-a' },
});
const finishedEvent = (id = 'event-fields'): WorldEvent => ({
  ...event(id), actorRefs: [actor], status: 'resolved', resolvedAt: gameTime,
  resolutionText: '事件已经结束', outcome: 'success', locationText: '原登记地点',
});
const activeEvent = (id: string): WorldEvent => ({
  ...event(id), title: id, actorRefs: [actor], status: 'active', estimatedEndAt: later, locationId: 'chongqing',
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-18T00:30:00Z'));
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('7a79229c-0628-438b-a9d7-c6ea66ac83d2');
});
afterEach(() => {
  stageResponses.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function diagnostic(error: unknown) {
  if (!(error instanceof AiError) || error.code === 'variable_runtime') throw error;
  return {
    code: error.code, status: error.status, message: error.message, details: error.details,
    log: runtimeLogEvent(1, 'world', 'failed', error),
  };
}

function observe(raw: ReturnType<typeof worldResult>, state: GameState, draft: TurnDraft = worldDraft()) {
  const input = structuredClone({ raw, state, draft });
  try {
    const result = validateWorldCandidate(raw, state, draft, true);
    return { result, notes: worldNormalizationNotes.get(result), nearby: nearbyDiagnostics.get(result) };
  } catch (error) {
    return { error: diagnostic(error) };
  } finally {
    expect({ raw, state, draft }).toStrictEqual(input);
  }
}

function expectField(result: ReturnType<typeof observe>, fieldPath: string, commandIndex = 0) {
  expect(result.error?.details).toMatchObject({ fieldPath, commandIndex });
  expect(result).toMatchSnapshot();
}

it.each([
  { label: '单个任务字段', change: { blockers: ['修改阻碍'] }, field: 'blockers' },
  { label: '多个任务字段按名称排序', change: { status: 'cancelled' as const, blockers: ['修改阻碍'] }, field: 'blockers' },
  { label: '删除任务可选字段', change: { dueAt: undefined }, field: 'dueAt' },
  { label: '新增任务可选字段', change: { locationId: 'chongqing' }, field: 'locationId' },
  { label: '目标身份校验先于按名排序的终态变化', change: { completionCondition: '修改完成条件', goal: '改写目标', blockers: ['修改阻碍'] }, field: 'goal' },
  { label: '原行动者保护先于身份和终态变化', change: { actorRef: { kind: 'npc' as const, id: 'scene' }, goal: '改写目标', blockers: ['修改阻碍'] }, field: 'actorRef' },
])('$label', ({ change, field }) => {
  const state = worldState(), old = finishedTask(), raw = worldResult();
  state.tasks[old.id] = old;
  const candidate = { ...old, ...change };
  if (Object.hasOwn(change, 'dueAt')) delete candidate.dueAt;
  raw.taskCommands = [saveTask(candidate)];
  expectField(observe(raw, state), `taskCommands.0.task.${field}`);
});

it('任务字段缺失与显式 undefined、嵌套字段插入顺序保持原指纹等价', () => {
  const state = worldState(), old = finishedTask(), raw = worldResult();
  state.tasks[old.id] = old;
  const reversed = Object.fromEntries(Object.entries(old.resolution!).reverse()) as WorldTask['resolution'];
  raw.taskCommands = [saveTask({ ...old, locationId: undefined, resolution: reversed })];
  const output = observe(raw, state);
  expect(output.error).toBeUndefined();
  expect(output.result?.taskCommands).toHaveLength(1);
  expect(output).toMatchSnapshot();
});

it.each([
  { label: '单个终态事件字段', change: { title: '改写标题' }, field: 'title' },
  { label: '多个终态事件字段按名称排序', change: { title: '改写标题', backgroundText: '改写背景' }, field: 'backgroundText' },
  { label: '删除事件可选字段', change: { locationText: undefined }, field: 'locationText' },
  { label: '未列入白名单的事件新增字段', change: { developmentPhase: '仅供夹具验证' }, field: 'field' },
  { label: '业务结案时间先于终态字段排序', change: { backgroundText: '改写背景', resolvedAt: later }, field: 'resolvedAt' },
])('$label', ({ change, field }) => {
  const state = worldState(), old = finishedEvent(), raw = worldResult();
  state.events[old.id] = old;
  const candidate = { ...old, ...change };
  if (Object.hasOwn(change, 'locationText')) delete candidate.locationText;
  raw.eventCommands = [saveEvent(candidate)];
  const output = observe(raw, state);
  if (field === 'field') expect(JSON.stringify(output.error)).not.toContain('developmentPhase');
  expectField(output, `eventCommands.0.event.${field}`);
});

it('正式终态事件换字段插入顺序仍按原样复述过滤', () => {
  const state = worldState(), old = finishedEvent(), raw = worldResult();
  state.events[old.id] = old;
  raw.eventCommands = [saveEvent(Object.fromEntries(Object.entries(old).reverse()) as WorldEvent)];
  const output = observe(raw, state);
  expect(output.result?.eventCommands).toEqual([]);
  expect(output).toMatchSnapshot();
});

it('依赖优先处理后置事件，过滤历史复述后仍返回原始组内及全局索引', () => {
  const state = worldState(), old = finishedEvent(), echo = finishedEvent('historical-echo');
  state.events = { [old.id]: old, [echo.id]: echo };
  const raw = worldResult([npcUpdate()]);
  const validTask = { ...task('valid-task'), actorRef: actor, goal: '独立合法任务' };
  state.tasks[validTask.id] = validTask;
  raw.taskCommands = [saveTask(validTask)];
  raw.eventCommands = [
    saveEvent(echo),
    saveEvent({ ...activeEvent('dependent-event'), predecessorEventIds: [old.id], actorRefs: [{ kind: 'npc', id: 'missing' }] }),
    saveEvent({ ...old, title: '改写在后面的先决事件' }),
  ];
  expectField(observe(raw, state), 'eventCommands.2.event.title', 4);
});

it('同时存在任务及事件错误时，保留前一合法任务后的原始任务索引', () => {
  const state = worldState(), oldTask = finishedTask(), oldEvent = finishedEvent();
  state.tasks[oldTask.id] = oldTask;
  state.events[oldEvent.id] = oldEvent;
  const raw = worldResult([npcUpdate()]);
  raw.taskCommands = [saveTask({ ...task('valid-task'), actorRef: actor, goal: '独立合法任务' }), saveTask({ ...oldTask, blockers: ['违规改写'] })];
  raw.eventCommands = [saveEvent({ ...oldEvent, title: '另一处违规' })];
  expectField(observe(raw, state), 'taskCommands.1.task.blockers', 2);
});

it('原始批次重复任务标识先于人物权限及终态错误', () => {
  const state = worldState(), old = finishedTask();
  state.tasks[old.id] = old;
  const raw = worldResult([npcUpdate({ onScene: true })]);
  raw.taskCommands = [saveTask({ ...old, blockers: ['违规改写'] }, 'first'), saveTask(old, 'second')];
  expectField(observe(raw, state), 'taskCommands.1.task.id', 2);
});

it('World 人物越权定位保留原 worldCommands 索引', () => {
  const raw = worldResult([npcUpdate(), { ...npcUpdate({ onScene: true }), commandId: 'later' }]);
  expectField(observe(raw, worldState()), 'worldCommands.1.changes.onScene', 1);
});

it('任务场景冲突沿用字段枚举顺序，重述场景写入并更新其余字段可接受', () => {
  const state = worldState(), draft = worldDraft(), old = { ...task('scene-task'), actorRef: actor, status: 'active' as const };
  state.tasks[old.id] = old;
  const scene = { ...old, status: 'blocked' as const, blockers: ['现场记录'] };
  draft.variables!.result.commands.push(saveTask(scene, 'scene-task-write'));
  const raw = worldResult();
  raw.taskCommands = [saveTask({ ...scene, blockers: ['场外冲突'], status: 'active', goal: '越权改写目标' })];
  expectField(observe(raw, state, draft), 'taskCommands.0.task.status');
  raw.taskCommands = [saveTask({ ...scene, dueAt: later })];
  const accepted = observe(raw, state, draft);
  expect(accepted.error).toBeUndefined();
  expect(accepted.result?.taskCommands).toHaveLength(1);
  expect(accepted).toMatchSnapshot();
});

it('事件场景冲突沿用写入字段顺序，保留场景字段时可推进其余字段', () => {
  const state = worldState(), draft = worldDraft(), old = { ...activeEvent('scene-event'), status: 'blocked' as const };
  state.events[old.id] = old;
  const scene = { ...old, status: 'active' as const, blockers: ['现场记录'] };
  draft.variables!.result.commands.push(saveEvent(scene, 'scene-event-write'));
  const raw = worldResult();
  raw.eventCommands = [saveEvent({ ...scene, blockers: ['场外冲突'], status: 'blocked' })];
  expectField(observe(raw, state, draft), 'eventCommands.0.event.status');
  raw.eventCommands = [saveEvent({ ...scene, goalText: '继续推进另一项工作' })];
  const accepted = observe(raw, state, draft);
  expect(accepted.error).toBeUndefined();
  expect(accepted.result?.eventCommands).toHaveLength(1);
  expect(accepted).toMatchSnapshot();
});

it('本轮现场结案的子阶段无差异时回退 event 路径，冲突时场景权限先于终态保护', async () => {
  const { state, draft, source, response } = issue194();
  const early = '2026-05-17T13:55:00+08:00';
  draft.story!.narrative = '五分钟后，主角接听并实际核对完成了事项，随后结束参与。';
  draft.story!.variableGuide = [{ group: 'event', observedFact: '现场结束事项', textEvidence: draft.story!.narrative,
    eventInteraction: { eventId: source.id, entryId: source.protagonistEntry.id, action: 'left' } }];
  const text = variableTextEnvelope(`<命令>set worldClock = "${early}"
set events[handoff-source].sceneState = {"status":"resolved","resolvedAt":"${early}","outcome":"changed","resolutionText":"主角核对后实际结束现场事项。"}</命令>`);
  draft.variables!.result = await parseTextVariables(text, state, draft);
  const terminal = projectTurn(state, draft).events[source.id];
  expect(terminal.status).toBe('resolved');
  response.eventCommands = [saveEvent(terminal)];
  expectField(observe(response, state, draft), 'eventCommands.0.event');
  response.eventCommands = [saveEvent({ ...terminal, blockers: ['另一变化'] })];
  expectField(observe(response, state, draft), 'eventCommands.0.event.blockers');
  response.eventCommands = [saveEvent({ ...terminal, status: 'cancelled', blockers: ['同批冲突'] })];
  expectField(observe(response, state, draft), 'eventCommands.0.event.status');
});

function workflowFixture() {
  const state = worldState(), raw = worldResult();
  const prior = 'previous-diagnostic-turn';
  state.turnNumber = state.revision = 1;
  state.journal = [{ turnId: prior, revision: 1, relatedActorRefs: [],
    story: { turnKind: 'opening', narrative: '开始整理。', summary: '已开始。', variableGuide: [] } }];
  const draft = { ...worldDraft(), baseSaveRevision: 1 };
  const oldTask = finishedTask();
  const normalTask = { ...task('active-task'), actorRef: actor, status: 'active' as const };
  state.tasks = { [oldTask.id]: oldTask, [normalTask.id]: normalTask };
  const terminal = { ...finishedEvent(), sourceTurnIds: [prior] };
  const echo = { ...finishedEvent('historical-echo'), sourceTurnIds: [prior] };
  const due = { ...activeEvent('deferred-event'), estimatedEndAt: actionTime, sourceTurnIds: [prior] };
  const advance = { ...activeEvent('active-event'), sourceTurnIds: [prior] };
  state.events = { [terminal.id]: terminal, [echo.id]: echo, [due.id]: due, [advance.id]: advance };
  raw.worldCommands = [{ ...npcUpdate(), expectedRevision: 1 }];
  raw.taskCommands = [saveTask({ ...oldTask, blockers: ['拒绝的任务'] }),
    saveTask({ ...normalTask, goal: ` ${normalTask.goal} `, blockers: ['合法推进任务'] })];
  raw.eventCommands = [saveEvent(echo), saveEvent({ ...terminal, title: '拒绝的事件' }),
    saveEvent({ ...advance, blockers: ['合法推进事件'], sourceTurnIds: [prior, draft.turnId] })];
  raw.nearbyEventIds = [advance.id, due.id];
  return { state: GameStateSchema.parse(state), draft, raw };
}

it('真实 World 请求、接受与隔离、延后、正式提交与撤回的完整结果', async () => {
  const { state, draft, raw } = workflowFixture();
  const repo = await SaveRepository.open('world-diagnostic-fields', new IDBFactory());
  const config = defaultAiConfig(), channel = { ...newChannel(), id: 'world-fixture-channel', defaultModel: 'world-fixture-model' };
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: channel.defaultModel };
  const store = { getItem: () => 'synthetic-fixture-key', setItem: () => {}, removeItem: () => {} };
  const vault = new CredentialVault(store, store), settings = sceneWorldSettings();
  const transport = vi.fn<typeof fetch>(async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify(raw) }, finish_reason: 'stop' }] }));
  const stage = new WorldStage(repo, new AiClient(transport));
  try {
    const inputs = structuredClone({ state, draft, raw, config, settings });
    await seedFixtureTurn(repo, { state, draft });
    const before = await repo.loadGame(state.saveId), selected = before.draft!;
    const selectedInput = structuredClone(selected);
    const direct = observe(raw, before.state, selected);
    expect(direct.error?.details).toMatchObject({
      commandIndex: 1, commandType: 'SaveTask', fieldPath: 'taskCommands.0.task.blockers', worldRule: 'task_state',
    });
    const candidate = await stage.generate({ config, vault, settings, draft: selected });
    expect(selected).toStrictEqual(selectedInput);
    expect(await repo.load(state.saveId)).toStrictEqual(before.state);
    expect(candidate.world?.result.settlement?.skipped.map(entry => [entry.group, entry.groupIndex, entry.commandIndex])).toEqual([
      ['taskCommands', 0, 1], ['eventCommands', 1, 4],
    ]);
    expect(candidate.world?.result.deferredEvents).toEqual(['deferred-event']);
    expect(candidate.world?.result.nearbyEventIds).toHaveLength(2);
    const committed = await repo.commitTurn(submission(candidate, ''));
    expect(await repo.load(state.saveId)).toStrictEqual(committed.state);
    expect(committed.state.tasks['task-fields']).toStrictEqual(before.state.tasks['task-fields']);
    expect(committed.state.events['event-fields']).toStrictEqual(before.state.events['event-fields']);
    const reverted = await repo.undoTurn({ saveId: state.saveId, expectedRevision: committed.state.revision,
      expectedDraft: committed.draft, operationId: 'world-diagnostic-undo' });
    expect(reverted.state.tasks).toStrictEqual(before.state.tasks);
    expect(reverted.state.events).toStrictEqual(before.state.events);
    expect({ state, draft, raw, config, settings }).toStrictEqual(inputs);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0][1]?.method).toBe('POST');
    expect({ direct, requestCount: transport.mock.calls.length, candidate: candidate.world,
      formalBefore: before.state, formalAfter: committed.state, formalAfterUndo: reverted.state }).toMatchSnapshot();
  } finally { stage.dispose(); repo.close(); }
});
