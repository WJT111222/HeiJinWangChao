import { sceneWorldSettings as defaultSettings, sceneWorldDraft as createTurnDraft } from './fixtures/stageScope';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { parseStory } from '../services/validation/aiOutputs';
import { configureTurnStages, rerollStory } from '../domain/drafts';
import type { TurnDraft } from '../domain/drafts';
import { completeTurnDraft, settlementDraft } from '../domain/turnCommit';
import { projectTurn } from '../domain/turnProjection';
import { needsOpeningStoryReroll } from '../domain/openingTime';
import { systemShopBasis } from '../domain/systemFlow/shop';
import { createSystemConfig } from '../domain/systemFlow/templates';
import { openingSettlementIssue } from '../services/validation/turnCommit';
import { runtimeLogEvent } from '../ui/game/runtimeLog';
import { prepareErrorPayload } from '../services/feedback/report';
import { feedbackSchema } from '../services/feedback/contract';
import { SaveRepository } from '../services/storage/saveRepository';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { TurnCoordinator } from '../workflows/turnCoordinator';
import { VariableStage } from '../workflows/variableStage';
import { WorldStage } from '../workflows/worldStage';
import { generateAndSettleTurn } from '../workflows/automaticTurn';
import { buildCreationState, newCreation } from '../ui/creation/model';

import { worldState, worldResult } from './fixtures/world';
import { saveFixtureStory, completeDraft } from './fixtures/turn';
import { variableReply } from './fixtures/variableReply';

let repo: SaveRepository;
let factory: IDBFactory;
const runners: TurnCoordinator[] = [];
beforeEach(async () => { factory = new IDBFactory(); repo = await SaveRepository.open('disabled-stages', factory); });
afterEach(() => { runners.splice(0).forEach(r => r.dispose()); repo.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const body = '【旁白】他走过街边，停下来观察行人。';
const openingGuide = [{ group: 'time', subjectHint: 'time:opening', observedFact: JSON.stringify({ startAt: '2015-06-01T08:00:00+08:00', endAt: '2015-06-01T08:03:00+08:00' }) }];
const story = (guides: unknown[] = [], text = body) => `<正文>${text}</正文><短期记忆>观察行人。</短期记忆><变量规划>${JSON.stringify(guides)}</变量规划>`;
const json = (text: string, finish = 'stop') => Response.json({ choices: [{ message: { content: text }, finish_reason: finish }] });
function setup(variable = false, world = false) {
  const settings = defaultSettings(); settings.runtime.useVariableStage = variable; settings.runtime.useWorldStage = world;
  settings.prompts.minNarrativeChars = 5; settings.prompts.actionOptions = false;
  const config = defaultAiConfig(), channel = newChannel(); channel.baseUrl = 'https://disabled-stage.mock.invalid/v1'; config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: 'story' };
  config.routes.variables = { mode: 'independent', channelId: channel.id, modelId: 'variables' };
  config.routes.world = { mode: 'independent', channelId: channel.id, modelId: 'world' };
  const values = new Map<string, string>(), store = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
  const vault = new CredentialVault(store, store); vault.set(channel.id, 'mock-disabled-key');
  return { settings, config, vault };
}
async function seed(realOpening = false) {
  const state = realOpening ? buildCreationState({ ...newCreation(), person: { name: '林舟', age: '30', birthDate: { month: 6, day: 2 }, gender: '女性', appearance: '', personality: '' }, profession: '教师' }, defaultSettings()) : worldState();
  await repo.create(state);
  const draft = createTurnDraft(state.saveId, 0, 'opening', 'opening', '');
  await repo.saveDraft(draft, null); return { state, draft };
}
function runner(fetcher: typeof fetch) { const r = new TurnCoordinator(repo, new AiClient(fetcher)); runners.push(r); return r; }
async function run(r: TurnCoordinator, draft: TurnDraft, input = setup()) {
  return generateAndSettleTurn(r, repo, { ...input, draft }, { check: () => undefined, onSettling: () => undefined });
}
const request = (draft: TurnDraft) => ({ draft, nextAction: '', useVariableStage: draft.useVariableStage, useWorldStage: draft.useWorldStage });

it('真实创角开局只请求Story，初始化唯一开局时钟并保存Journal/短期记忆；刷新、导出及下一回合保持纯小说', async () => {
  const { state, draft } = await seed(true), transport = vi.fn<typeof fetch>(async () => json(story(openingGuide))), commit = vi.spyOn(repo, 'commitTurn');
  const first = (await run(runner(transport), draft)).committed!;
  expect(transport).toHaveBeenCalledTimes(1); expect(commit).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(transport.mock.calls[0][1]!.body)).model).toBe('story');
  expect(first.state).toMatchObject({ revision: 1, turnNumber: 1, worldClock: '2015-06-01T08:03:00+08:00' });
  expect(first.state.openingTimePending).toBeUndefined();
  expect(first.state.journal[0]).toMatchObject({ scene: { worldClock: '2015-06-01T08:00:00+08:00' }, story: { narrative: body } });
  expect(first.state.memories.short[0]).toMatchObject({ text: '观察行人。', sourceTurnIds: ['opening'] });
  expect(state.protagonist.birthDate).toEqual({ month: 6, day: 2 });
  expect(first.state.protagonist).toEqual({ ...state.protagonist, birthDate: { year: 1984, month: 6, day: 2 } });
  expect(first.state.economy).toEqual(state.economy);
  expect(first.draft.variables).toBeUndefined(); expect(first.draft.world).toBeUndefined();
  repo.close(); repo = await SaveRepository.open('disabled-stages', factory);
  expect((await repo.loadGame(state.saveId)).state).toEqual(first.state);
  const backup = await repo.exportBackup([state.saveId]); expect(JSON.stringify(backup)).toContain(body);
  const imported = await SaveRepository.open('pure-import', new IDBFactory());
  try {
    const entry = backup[0]; const comparison = await imported.compareBackup(entry);
    await imported.importBackup(entry, comparison.confirmation);
    expect((await imported.loadGame(state.saveId)).state).toEqual(first.state);
    expect((await imported.loadDraft(state.saveId))?.useVariableStage).toBe(false);
  } finally { imported.close(); }
  expect(transport).toHaveBeenCalledTimes(1);
});

const noGuide = `<正文>${body}</正文><短期记忆>观察行人。</短期记忆>`;
const rawGuide = (guide: string) => `${noGuide}<变量规划>${guide}</变量规划>`;
const startAt = '2015-06-01T08:00:00+08:00', endAt = '2015-06-01T08:03:00+08:00';

it.each([
  [noGuide, 'opening_missing', 'none'],
  [story(), 'opening_missing', 'none'],
  [rawGuide('时间另核。'), 'opening_missing', 'none'],
  [rawGuide('[{"group":"time",'), 'opening_json', 'story'],
  [story([{ ...openingGuide[0], observedFact: '{' }]), 'opening_json', 'story'],
  [story([{ ...openingGuide[0], observedFact: { startAt: '2015-02-30T08:00:00+08:00', endAt } }]), 'opening_calendar', 'story'],
  [story([{ ...openingGuide[0], observedFact: { startAt: '2015-06-01T00:00:00Z', endAt } }]), 'opening_offset', 'story'],
  [story([{ ...openingGuide[0], observedFact: JSON.stringify({ startAt: endAt, endAt: startAt }) }]), 'opening_reversed', 'story'],
  [story([...openingGuide, ...openingGuide]), 'opening_duplicate', 'story'],
])('关闭变量管理，扩展重试开启时仍保存开局正文并诊断时钟 %s / %s', async (reply, reason, clockSource) => {
  const { state, draft } = await seed(true), commit = vi.spyOn(repo, 'commitTurn');
  const input = setup();
  input.settings.runtime.failureAutoRetry = true;
  input.settings.runtime.maxAutoRetries = 3;
  const transport = vi.fn<typeof fetch>(async () => json(reply));
  const failure = await run(runner(transport), draft, input).catch((error: unknown) => error);
  const saved = (await repo.loadDraft(state.saveId))!;
  expect(saved).toMatchObject({ story: { narrative: body, summary: '观察行人。' }, stageStatus: { story: 'ready' } });
  expect(transport.mock.calls.map(([, init]) => JSON.parse(String(init!.body)).model)).toEqual(['story']);
  expect(commit).not.toHaveBeenCalled();
  expect(failure).toMatchObject({ code: 'OPENING_TIME' });
  const expected = { phase: 'commit_validation', openingTime: { pending: true, useVariableStage: false, useWorldStage: false, reason, clockSource } };
  const log = runtimeLogEvent(1, 'commit', 'failed', failure);
  expect(log.diagnostic).toMatchObject(expected);
  const payload = prepareErrorPayload([log], [], { content: false, reasoning: false })('');
  expect(feedbackSchema.safeParse(payload).success).toBe(true);
  expect(payload.errors[0].diagnostic).toMatchObject(expected);
  expect(payload).not.toHaveProperty('attachments');
  expect(JSON.stringify(payload)).not.toContain(state.saveId);
  expect(JSON.stringify(payload)).not.toContain(body);
  expect(JSON.stringify(payload)).not.toContain(endAt);
  const before = await repo.exportRaw(state.saveId);
  expect(before.records).toMatchObject({ turnReceipts: [], turnUndo: [] });
  expect(await repo.load(state.saveId)).toEqual(state);
  repo.close(); repo = await SaveRepository.open('disabled-stages', factory);
  const restored = (await repo.loadDraft(state.saveId))!;
  expect(restored).toEqual(saved);
  const noTransport = vi.fn<typeof fetch>();
  await expect(run(runner(noTransport), restored, input)).rejects.toMatchObject({ code: 'OPENING_TIME' });
  expect(noTransport).not.toHaveBeenCalled();
  const transactionFailure = await repo.commitTurn(request(restored)).catch((error: unknown) => error);
  expect(runtimeLogEvent(2, 'commit', 'failed', transactionFailure).diagnostic).toMatchObject(expected);
  expect(await repo.exportRaw(state.saveId)).toEqual(before);
});

it.each(['entities', 'world'] as const)('开局独立启用 %s，变量关闭且缺时间时保留正文并等待恢复', async stage => {
  const { state, draft } = await seed(true);
  const input = setup(false, stage === 'world');
  input.settings.runtime.useEntityStage = stage === 'entities';
  input.settings.runtime.failureAutoRetry = true;
  input.settings.runtime.maxAutoRetries = 3;
  input.config.routes.entities = { mode: 'independent', channelId: input.config.channels[0].id, modelId: 'entities' };
  const transport = vi.fn<typeof fetch>(async (_url, init) => {
    const model = JSON.parse(String(init!.body)).model;
    if (model === 'story') return json(noGuide);
    return json(model === 'entities' ? '<接触者>[]</接触者><thinking>没有新人物。</thinking><说明></说明><命令></命令>' : JSON.stringify(worldResult()));
  });
  const failure = await run(runner(transport), draft, input).catch((error: unknown) => error);
  const diagnostic = { phase: 'commit_validation', openingTime: { reason: 'opening_missing', clockSource: 'none', useVariableStage: false } };
  expect(runtimeLogEvent(1, stage, 'failed', failure).diagnostic).toMatchObject(diagnostic);
  const saved = (await repo.loadDraft(state.saveId))!;
  expect(saved).toMatchObject({ story: { narrative: body }, stageStatus: { story: 'ready', [stage]: 'pending' } });
  const before = await repo.exportRaw(state.saveId);
  const client = new AiClient(transport);
  const manual = stage === 'entities' ? new VariableStage(repo, client, undefined, stage) : new WorldStage(repo, client);
  try {
    const manualFailure = await manual.generate({ ...input, draft: saved }).catch((error: unknown) => error);
    expect(runtimeLogEvent(2, stage, 'failed', manualFailure).diagnostic).toMatchObject(diagnostic);
  } finally { manual.dispose(); }
  expect(transport.mock.calls.map(([, init]) => JSON.parse(String(init!.body)).model)).toEqual(['story']);
  expect(await repo.exportRaw(state.saveId)).toEqual(before);
  expect(await repo.load(state.saveId)).toEqual(state);
});

it.each(['复用正文时间', '只重试变量', '手动启用变量', '纯小说用正文时间'] as const)('系统流开局已兑换收入：%s，候选预览与正式提交只归正一次', async recovery => {
  const input = setup(recovery === '复用正文时间' || recovery === '只重试变量');
  const hasStoryClock = recovery === '复用正文时间' || recovery === '纯小说用正文时间';
  input.settings.runtime.failureAutoRetry = true;
  input.settings.runtime.maxAutoRetries = 3;
  const state = buildCreationState({ ...newCreation(), systemConfig: createSystemConfig('faction'),
    person: { name: '林舟', age: '30', gender: '女性', appearance: '', personality: '' }, profession: '教师' }, input.settings);
  state.economy.balances.CNY.onlineBalance = 500; // 有已知余额的开局允许商城现金发货。
  await repo.create(state);
  await repo.saveDraft(createTurnDraft(state.saveId, state.revision, 'shop-opening', 'opening', '', input.settings.runtime.useVariableStage, false), null);
  const stocked = await repo.updateSystemShop(systemShopBasis(await repo.loadGame(state.saveId)), {
    kind: 'restock', products: [{ id: 'travel-money', name: '路费', description: '出行补贴', price: 3, delivery: { kind: 'money', amount: 50 } }],
  }, 'stock');
  const bought = await repo.updateSystemShop(systemShopBasis(stocked), { kind: 'redeem', productId: 'travel-money' }, 'buy');
  const [income] = Object.values(bought.state.economy.incomes);
  expect(bought.state.openingTimePending).toBe(true);
  expect(bought.state.economy.balances.CNY.onlineBalance).toBe(550);
  expect(bought.state.system!.records).toMatchObject([
    { operationId: 'stock', at: state.worldClock }, { operationId: 'buy', at: state.worldClock, openingDelivery: { id: income.id } },
  ]);
  expect(income.receivedAt).toBe(state.worldClock);

  let supplyVariableClock = false;
  const calls: string[] = [];
  const engine = runner(async (_url, init) => {
    const model = JSON.parse(String(init!.body)).model;
    calls.push(model);
    return json(model === 'story' ? (hasStoryClock ? story(openingGuide) : noGuide)
      : variableReply({ commands: (supplyVariableClock ? [startAt, endAt] : []).map(worldClock => ({ type: 'SetWorldClock', worldClock })) }));
  });
  let draft = bought.draft!;
  if (!hasStoryClock) {
    await expect(engine.generate({ ...input, draft })).rejects.toMatchObject(recovery === '手动启用变量'
      ? { code: 'OPENING_TIME' } : { code: 'time_data', details: { domainRule: 'opening_time_unavailable' } });
    draft = (await repo.loadDraft(state.saveId))!;
    expect(draft).toMatchObject({ story: { narrative: body }, stageStatus: { story: 'ready' } });
    if (recovery === '只重试变量') expect(needsOpeningStoryReroll(bought.state, draft)).toBe(true);
    expect(await repo.load(state.saveId)).toEqual(bought.state);
    input.settings.runtime.useVariableStage = true;
    supplyVariableClock = true;
  }
  const ready = (await engine.generate({ ...input, draft })).draft;
  expect(ready.story?.narrative).toBe(body);
  if (draft.story) expect(ready.story).toEqual(draft.story);
  const expectedCalls = recovery === '只重试变量' ? ['story', 'variables', 'variables']
    : recovery === '纯小说用正文时间' ? ['story'] : ['story', 'variables'];
  expect(calls).toEqual(expectedCalls);
  const preview = projectTurn(bought.state, ready);
  expect(await repo.load(state.saveId)).toEqual(bought.state);
  const committed = await repo.commitTurn(request(ready));
  expect(committed.state.journal).toMatchObject([{ story: ready.story, scene: { worldClock: startAt } }]);
  expect(committed.state).toMatchObject({ revision: 1, turnNumber: 1, worldClock: endAt, economy: { balances: { CNY: { onlineBalance: 550 } }} });
  expect(committed.state.system).toEqual(preview.system);
  expect(committed.state.economy).toEqual(preview.economy);
  expect(committed.state.system!.records.map(r => [r.operationId, r.at])).toEqual([['stock', startAt], ['buy', startAt]]);
  expect(committed.state.economy.incomes).toEqual({ [income.id]: { ...income, receivedAt: startAt } });
  expect((await repo.commitTurn(request(ready))).replayed).toBe(true);
  expect(await repo.load(state.saveId)).toEqual(committed.state);
});

it('切换为纯小说独立重验时间；重新启用 Variables 时零请求复用未被删除的候选', async () => {
  const { state, draft } = await seed(true);
  const old = await saveFixtureStory(repo, rerollStory(draft, parseStory(noGuide, 'opening', setup().settings)), draft.draftRevision);
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(json(variableReply({
    commands: [startAt, endAt].map(worldClock => ({ type: 'SetWorldClock', worldClock })),
  })));
  const generated = await runner(transport).generate({ ...setup(true), draft: old });
  expect(generated.status).toBe('complete');
  const noTransport = vi.fn<typeof fetch>(), resumed = runner(noTransport);
  await expect(run(resumed, generated.draft)).rejects.toMatchObject({ code: 'OPENING_TIME' });
  const switched = (await repo.loadDraft(state.saveId))!;
  expect(switched).toMatchObject({ useVariableStage: false, useWorldStage: false, inactiveCandidates: {variables: generated.draft.variables} });
  expect(openingSettlementIssue(state, settlementDraft(switched))?.diagnostic).toMatchObject({ reason: 'opening_missing', clockSource: 'none' });
  expect(await repo.load(state.saveId)).toEqual(state);
  const recovery = (await run(resumed, switched, setup(true))).committed!;
  expect(recovery.state).toMatchObject({ turnNumber: 1, revision: 1, worldClock: endAt });
  expect(recovery.state.journal[0].scene?.worldClock).toBe(startAt);
  expect(recovery.state.openingTimePending).toBeUndefined();
  expect(noTransport).not.toHaveBeenCalled();
  expect(transport).toHaveBeenCalledTimes(1);
});

it.each([true, false])('普通回合结构化 time:pause=%s 也不更新纯小说世界；重新开启后恢复三阶段', async pause => {
  const { draft } = await seed();
  const first = (await run(runner(async () => json(story())), draft)).committed!;
  const bound = await repo.bindTurnAction(first.draft, '继续观察', false, false);
  const guides = pause ? [{ group: 'time', subjectHint: 'time:pause', observedFact: '2026-10-18T08:30:00+08:00', textEvidence: '停下观察' }] : [];
  const second = (await run(runner(async () => json(story(guides))), bound)).committed!;
  for (const key of ['worldClock', 'protagonist', 'economy', 'items', 'npc', 'organizations', 'events', 'tasks', 'appliedCommands'] as const) expect(second.state[key]).toEqual(first.state[key]);
  const next = await repo.bindTurnAction(second.draft, '继续观察', true, true), calls: string[] = [];
  const third = (await run(runner(async (_url, init) => {
    const stage = JSON.parse(String(init!.body)).model; calls.push(stage);
    return json(stage === 'story' ? story() : stage === 'variables' ? variableReply({ commands: [], rejectedSuggestions: [], unresolved: [] }) : JSON.stringify(worldResult()));
  }), next, setup(true, true))).committed!;
  expect(calls).toEqual(['story', 'variables', 'world']); expect(third.state.turnNumber).toBe(3);
});

it('已有合法三阶段候选关闭后仍保存以供复用，纯小说结算不应用其现金及世界变化', async () => {
  const { state } = await seed(), original = await completeDraft(repo);
  const transport = vi.fn<typeof fetch>(); const result = await run(runner(transport), original);
  expect(transport).not.toHaveBeenCalled(); expect(result.outcome.draft.inactiveCandidates?.variables).toEqual(original.variables);
  expect(result.outcome.draft.inactiveCandidates?.world).toEqual(original.world);
  expect(result.committed?.state.economy).toEqual(state.economy); expect(result.committed?.state.worldClock).toBe(state.worldClock);
  expect(result.committed?.state.appliedCommands).toEqual(state.appliedCommands);
});

it('已保存正文/失败下游切为纯小说，通过合法CAS完成，无再次Story请求', async () => {
  const { draft } = await seed(), selected = await saveFixtureStory(repo,rerollStory(draft, { turnKind: 'opening', narrative: body, summary: '观察', variableGuide: [] }), 0);
  const failed = await repo.saveDraft({ ...selected, draftRevision: selected.draftRevision + 1, stageStatus: { ...selected.stageStatus, variables: 'failed' } }, selected.draftRevision);
  const transport = vi.fn<typeof fetch>(); const result = await run(runner(transport), failed);
  expect(transport).not.toHaveBeenCalled(); expect(result.committed?.state.turnNumber).toBe(1);
  expect(result.outcome.draft.executionRevision).toBe(1); expect(result.outcome.draft.variables).toBeUndefined();
});

it('设置只冻结一次：运行中启用两个下游不能改变本次已保存的纯小说方案', async () => {
  const { draft } = await seed(), input = setup(), calls: string[] = [];
  const result = await run(runner(async (_url, init) => {
    calls.push(JSON.parse(String(init!.body)).model);
    input.settings.runtime.useVariableStage = true; input.settings.runtime.useWorldStage = true;
    expect(await repo.loadDraft(draft.saveId)).toMatchObject({ useVariableStage: false, useWorldStage: false });
    return json(story());
  }), draft, input);
  expect(calls).toEqual(['story']); expect(result.committed?.draft.useVariableStage).toBe(false);
});

it('单独启用场外只发送正文与场外请求，基于已有时钟结算一次', async () => {
  const {draft,state}=await seed(), calls:string[]=[];
  const r=runner(async (_url,init)=>{
    const stage=JSON.parse(String(init!.body)).model;
    calls.push(stage);
    return json(stage==='story' ? story() : JSON.stringify(worldResult()));
  });
  const result=await run(r,draft,setup(false,true));
  expect(result.outcome.status).toBe('complete');
  expect(result.outcome.draft.variables).toBeUndefined();
  expect(completeTurnDraft(result.outcome.draft)).toBe(true);
  expect(result.committed?.state.turnNumber).toBe(1);
  expect((await repo.load(state.saveId)).economy).toEqual(state.economy);
  expect(calls).toEqual(['story','world']);
});

it.each(['empty', 'short', 'network', 'truncated'] as const)('Story %s 不提前提交，正式世界完全不变', async mode => {
  const { state, draft } = await seed(), commit = vi.spyOn(repo, 'commitTurn');
  const transport = vi.fn<typeof fetch>(async () => {
    if (mode === 'network') throw new TypeError('mock interrupted');
    return json(mode === 'empty' ? '' : mode === 'short' ? story([], '短') : '<正文>他走过街边，停下来', mode === 'truncated' ? 'length' : 'stop');
  });
  await expect(run(runner(transport), draft)).rejects.toThrow();
  expect(commit).not.toHaveBeenCalled(); expect(await repo.load(state.saveId)).toEqual(state); expect(transport).toHaveBeenCalledTimes(1);
});

it('截断刷新恢复→续写完成只保存一次；失败片段、字数与续写规则仍由#177负责', async () => {
  const { state, draft } = await seed(), calls: string[] = [], commit = vi.spyOn(repo, 'commitTurn');
  const r = runner(async (_url, init) => {
    const request = JSON.parse(String(init!.body)); calls.push(request.messages.at(-1).content);
    return calls.length === 1 ? json('<正文>他走过街边，停下来', 'length') : json('观察行人。</正文><短期记忆>观察行人。</短期记忆><变量规划>[]</变量规划>');
  });
  await expect(run(r, draft)).rejects.toThrow(); expect(commit).not.toHaveBeenCalled();
  const restored = (await repo.loadGame(state.saveId)).draft!;
  expect(restored.storyPartial?.continuations).toBe(0);
  const result = await run(r, restored);
  expect(calls).toHaveLength(2); expect(calls[1]).toContain('【续写】'); expect(commit).toHaveBeenCalledTimes(1);
  expect(result.committed?.state.journal).toHaveLength(1); expect(result.committed?.state.journal[0].story.narrative).toBe('他走过街边，停下来观察行人。');
});

it('提交失败后只重新提交，不重发Story', async () => {
  const { draft } = await seed(), transport = vi.fn<typeof fetch>(async () => json(story())), r = runner(transport);
  const original = repo.commitTurn.bind(repo); vi.spyOn(repo, 'commitTurn').mockRejectedValueOnce(Error('mock write failure')).mockImplementation(original);
  await expect(run(r, draft)).rejects.toThrow('mock write failure');
  expect((await repo.load(draft.saveId)).turnNumber).toBe(0);
  const result = await run(r, (await repo.loadDraft(draft.saveId))!);
  expect(result.committed?.state.turnNumber).toBe(1); expect(transport).toHaveBeenCalledTimes(1);
});

it('配置更新CAS拒绝过期快照与偷偷修改正文；旧响应不能覆盖新配置', async () => {
  const { draft } = await seed();
  const configured = configureTurnStages(draft, setup().settings.runtime);
  await repo.saveDraft(configured, draft.draftRevision, undefined, draft);
  await expect(repo.saveDraft(configured, draft.draftRevision, undefined, draft)).rejects.toThrow();
  await expect(repo.saveDraft(rerollStory(draft, { turnKind: 'opening', narrative: body, summary: '观察', variableGuide: [] }), draft.draftRevision, undefined, draft)).rejects.toThrow();
  await expect(repo.saveDraft({ ...configureTurnStages(configured, setup(true, true).settings.runtime), userInput: '偷偷换行动' }, configured.draftRevision, undefined, configured)).rejects.toThrow();
  expect(await repo.loadDraft(draft.saveId)).toEqual(configured);
});

it('纯小说同时提交、幂等回执与撤回保留原有保护', async () => {
  const { draft, state } = await seed(); const prepared = (await runner(async () => json(story())).generate({ ...setup(), draft })).draft;
  const other = await SaveRepository.open('disabled-stages', factory);
  try {
    const results = await Promise.allSettled([repo.commitTurn(request(prepared)), other.commitTurn(request(prepared))]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const replay = await repo.commitTurn(request(prepared)); expect(replay.replayed).toBe(true); expect(replay.state.turnNumber).toBe(1);
    const bound = await repo.bindTurnAction(replay.draft, '再观察', false, false);
    const next = (await run(runner(async () => json(story())), bound)).committed!;
    const status = await repo.undoStatus(state.saveId);
    expect(status.available).toBe(1);
    expect(next.state.turnNumber).toBe(2);
    const undone = await repo.undoTurn({ saveId: state.saveId, expectedRevision: next.state.revision, expectedDraft: next.draft, operationId: 'pure-undo' });
    expect(undone.state.turnNumber).toBe(1); expect(undone.state.journal).toEqual(replay.state.journal);
    expect(undone.state.memories).toEqual(replay.state.memories); expect(undone.input).toBe('再观察');
    await expect(repo.commitTurn(request(prepared))).rejects.toThrow();
  } finally { other.close(); }
});

it('纯小说提交IDB回执故障整批回滚，恢复只提交不重复收费', async () => {
  const { draft, state } = await seed(); const transport = vi.fn<typeof fetch>(async () => json(story())), r = runner(transport);
  const add = IDBObjectStore.prototype.add;
  const fault = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, value, key) {
    if (this.name === 'turnReceipts') throw new DOMException('mock write failure', 'UnknownError');
    return add.call(this, value, key);
  });
  await expect(run(r, draft)).rejects.toThrow(); expect(await repo.load(state.saveId)).toEqual(state);
  fault.mockRestore(); expect((await run(r, (await repo.loadDraft(state.saveId))!)).committed?.state.turnNumber).toBe(1);
  expect(transport).toHaveBeenCalledTimes(1);
});


it('缺失Web Locks在设置CAS和任何收费请求之前拒绝，草稿及正式存档不变', async () => {
  const { state, draft } = await seed(); vi.stubGlobal('navigator', {}); vi.stubGlobal('window', { localStorage: { getItem: () => null } });
  const transport = vi.fn<typeof fetch>();
  await expect(run(runner(transport), draft)).rejects.toMatchObject({ code: 'concurrency_unavailable' });
  expect(transport).not.toHaveBeenCalled(); expect(await repo.loadDraft(state.saveId)).toEqual(draft);
  expect(await repo.load(state.saveId)).toEqual(state);
});

it('纯小说请求中第二标签会话不能发出第二笔请求；取消后迟到正文不能保存，可主动重试', async () => {
  const { state, draft } = await seed(); let release!: (response: Response) => void;
  const hold = new Promise<Response>(resolve => { release = resolve; });
  let started!: () => void; const entered = new Promise<void>(resolve => { started = resolve; });
  const r = runner(async () => { started(); return hold; });
  const pending = run(r, draft); const rejection = expect(pending).rejects.toThrow(); await entered;
  const other = await SaveRepository.open('disabled-stages', factory), transport = vi.fn<typeof fetch>();
  const second = new TurnCoordinator(other, new AiClient(transport)); runners.push(second);
  try {
    await expect(run(second, (await repo.loadDraft(state.saveId))!)).rejects.toMatchObject({ code: 'STORY_BUSY' });
    expect(transport).not.toHaveBeenCalled(); r.cancel(); release(json(story())); await rejection;
    expect(await repo.load(state.saveId)).toEqual(state); expect((await repo.loadDraft(state.saveId))?.story).toBeUndefined();
    const retry = await run(runner(async () => json(story())), (await repo.loadDraft(state.saveId))!);
    expect(retry.committed?.state.turnNumber).toBe(1);
  } finally { other.close(); }
});

it('Variables-only跳过越权命令，正文及安全结果仍可提交', async () => {
  const { state, draft } = await seed(); const commit = vi.spyOn(repo, 'commitTurn');
  const r = runner(async (_url, init) => json(JSON.parse(String(init!.body)).model === 'story' ? story() : variableReply({ commands: [{ type: 'UpdateProtagonist', commandId: 'bad', changes: { talentId: 'cyber_tyrant' } }, { type:'SpendFunds',account:'cash',amount:100 }], rejectedSuggestions: [], unresolved: [] })));
  const saved = (await run(r, draft, setup(true, false))).committed!;
  expect(commit).toHaveBeenCalledTimes(1);
  expect(saved.state.protagonist).toEqual(state.protagonist);
  expect(saved.state.journal.at(-1)?.settlement?.variables?.skipped).toHaveLength(1);
  expect(saved.state.economy.balances.CNY.cash).toBe(state.economy.balances.CNY.cash! - 100);
});

it('已定钟后普通回合继承时钟；历史回溯恢复节点时钟并保留普通草稿身份', async () => {
  const { state, draft } = await seed(true);
  await expect(repo.history.create(state.saveId, '开局前')).rejects.toMatchObject({ code: 'HISTORY_OPENING' });
  const later = '2015-06-01T08:04:00+08:00';
  const transport = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(json(story(openingGuide)))
    .mockResolvedValueOnce(json(noGuide))
    .mockResolvedValueOnce(json(variableReply({ commands: [{ type: 'SetWorldClock', worldClock: later }] })))
    .mockResolvedValueOnce(json(noGuide));
  const r = runner(transport);
  const first = (await run(r, draft)).committed!;
  expect(first.state.worldClock).toBe(endAt);
  const node = await repo.history.create(state.saveId, '开局结算后');
  const bound = await repo.bindTurnAction(first.draft, '继续观察', true, false);
  expect((await run(r, bound, setup(true))).committed?.state.worldClock).toBe(later);
  const view = await repo.history.preview(state.saveId, { kind: 'manual', id: node.id });
  const restored = await repo.history.restore(view.confirmation, '换个方向', false, false);
  expect(transport).toHaveBeenCalledTimes(3);
  expect(restored.state).toMatchObject({ revision: 3, turnNumber: 1, worldClock: endAt });
  expect(restored.state.openingTimePending).toBeUndefined();
  expect(restored.draft.turnKind).toBe('regular');
  const next = (await run(r, restored.draft)).committed!;
  expect(next.state).toMatchObject({ revision: 4, turnNumber: 2, worldClock: endAt });
  expect(transport).toHaveBeenCalledTimes(4);
});
