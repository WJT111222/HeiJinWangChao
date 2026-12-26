import { presentFeedback } from './fixtures/delegatedFeedback';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { runLocalFeedback } from '../assistant/feedback';
import { inspectFault } from '../assistant/faultRepair';
import type { WorkflowView } from '../assistant/readContext';
import { AiError } from '../services/ai/errors';
import { updateDiagnosticSettings } from '../services/feedback/automatic';
import { incidentFromLog } from '../services/feedback/incidents';
import { SaveRepository } from '../services/storage/saveRepository';
import { createInbox } from '../ui/assistant/faultInbox';
import { runtimeLogEvent } from '../ui/game/runtimeLog';
import { defaultSettings } from '../ui/settings/model';
import { worldState } from './fixtures/world';
import { completeDraft } from './fixtures/turn';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('提醒在本页按指纹冷却，忽略不清除故障，切换助手不串用自身故障，离开后拒绝迟到回调', () => {
  vi.useFakeTimers();
  const inbox = createInbox();
  const leave = inbox.attach(() => defaultSettings().runtime);
  const failure = new AiError('network');
  inbox.log(runtimeLogEvent(1, 'story', 'failed', failure));
  expect(inbox.snapshot().visible?.incident.code).toBe('network');
  inbox.dismiss();
  vi.advanceTimersByTime(30_000);
  inbox.log(runtimeLogEvent(2, 'story', 'failed', failure));
  expect(inbox.snapshot().visible).toBeUndefined();
  expect(inbox.incidents()).toHaveLength(2);
  vi.advanceTimersByTime(120_000);
  inbox.failure('assistant', new AiError('timeout'), 'custom');
  expect(inbox.snapshot().visible?.assistantId).toBe('custom');
  expect(inbox.incidents('custom').map(row => row.stage)).toEqual(['story', 'story', 'assistant']);
  expect(inbox.incidents().map(row => row.stage)).toEqual(['story', 'story']);
  inbox.activateAssistant(undefined);
  expect(inbox.snapshot().visible).toBeUndefined();
  vi.advanceTimersByTime(16_000);
  inbox.failure('assistant', new AiError('timeout'));
  expect(inbox.snapshot().visible?.incident.stage).toBe('assistant');
  expect(inbox.snapshot().visible?.assistantId).toBeUndefined();
  expect(inbox.incidents('custom')).toHaveLength(3);
  inbox.clear();
  leave();
  inbox.failure('storage', failure);
  expect(inbox.incidents('custom')).toHaveLength(0);
  expect(inbox.snapshot().latest).toBeUndefined();
});

it('已取消、正在自动重试的请求不会提前触发提醒，恢复后不选作当前故障', () => {
  const inbox = createInbox();
  const leave = inbox.attach(() => defaultSettings().runtime);
  inbox.log(runtimeLogEvent(1, 'entities', 'cancelled'));
  const entry = runtimeLogEvent(2, 'entities', 'failed', new AiError('server'));
  entry.diagnostic = { version: 'V1.5.0', retry: { scheduled: true, eligible: true, attempt: 1, max: 3, extended: false } };
  inbox.log(entry);
  expect(inbox.snapshot().visible).toBeUndefined();
  entry.diagnostic.retry!.recovered = true;
  expect(inbox.incidents()).toEqual([]);
  leave();
});

it('只在本机定位关联人物和地点，检查后草稿或工作流有变化不允许过期恢复', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null });
  const repository = await SaveRepository.open('fault-repair', new IDBFactory());
  onTestFinished(() => repository.close());
  const state = worldState();
  await repository.create(state);
  const draft = await completeDraft(repository);
  const game = await repository.loadGame(state.saveId);
  const diagnosticScope = { saveRef: 'local', turnRef: 'transient' };
  const entry = runtimeLogEvent(1, 'variables', 'failed', new AiError('data_integrity'), diagnosticScope);
  entry.domainRule = 'scene_location';
  entry.relatedNpcId = 'scene';
  entry.commandIndex = 3;
  const incident = incidentFromLog(entry)!;
  expect(JSON.stringify(incident)).not.toContain('relatedNpcId');
  const start = vi.fn();
  const workflow: WorkflowView = {
    entries: [entry], diagnosticScope, workflowLabel: '候选冲突', diagnosticRecovery: '检查候选', busy: false,
    actions: { ...game, stages: {}, resume: { start, cancel: vi.fn() } },
  };
  const host = {
    scope: { saveId: state.saveId, createdAt: state.createdAt, instance: game.instance },
    actions: { onVariablesSaved: vi.fn(), saveSettings: vi.fn() }, workflow, repository, settings: defaultSettings,
  };
  const task = new AbortController();
  const plan = await inspectFault(host, { incident, entry, turnId: draft.turnId }, task.signal);
  expect(plan.lines.join('')).toMatch(/第 3 条命令.*现场人物.*主角/);
  expect(plan.resume).toBeDefined();
  expect(start).not.toHaveBeenCalled();
  workflow.busy = true;
  expect(await plan.resume!()).toContain('未重新发起');
  workflow.busy = false;
  task.abort();
  await expect(plan.resume!()).rejects.toMatchObject({ name: 'AbortError' });
  expect(start).not.toHaveBeenCalled();
  expect(await repository.loadGame(state.saveId)).toEqual(game);
});

it('其他标签页同内容覆盖后，旧页面的委托不能继续向外发送', async () => {
  const post = vi.fn(async () => Response.json({ id: crypto.randomUUID() }));
  vi.stubGlobal('fetch', post);
  const db = new IDBFactory();
  const repository = await SaveRepository.open('feedback-tabs', db);
  const other = await SaveRepository.open('feedback-tabs', db);
  onTestFinished(() => { repository.close(); other.close(); });
  const state = await repository.create(worldState());
  const game = await repository.loadGame(state.saveId);
  const scope = { saveId: state.saveId, createdAt: state.createdAt, instance: game.instance };
  const workflow: WorkflowView = {
    entries: [], diagnosticScope: { saveRef: 'local', turnRef: 'transient' }, workflowLabel: '失败',
    diagnosticRecovery: '检查', busy: false, actions: { ...game, stages: {} },
  };
  const host = { workflow, repository };
  const check = vi.spyOn(repository, 'readOfficialEdition');
  const inbox = createInbox();
  onTestFinished(inbox.attach(() => defaultSettings().runtime));
  inbox.log(runtimeLogEvent(1, 'story', 'failed', new AiError('network')));
  const incidents = inbox.incidents();
  expect(game.instance).toBeUndefined();
  expect(await inbox.canSubmit(scope, host, incidents)).toBe(true);
  expect(check).toHaveBeenCalledWith(state.saveId, null);
  expect(await repository.loadGame(state.saveId)).toEqual(game);

  const entry = { state };
  await other.importBackup(entry, (await other.compareBackup(entry)).confirmation, { overwrite: true });
  expect((await repository.loadGame(state.saveId)).instance).not.toBe(game.instance);
  const update = vi.fn();
  await runLocalFeedback({ presentFeedback, question: '帮我把刚刚的报错反馈给作者', incidents, signal: new AbortController().signal,
    isCurrent: rows => inbox.canSubmit(scope, host, rows), update });
  expect(post).not.toHaveBeenCalled();
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ answer: expect.stringContaining('未发送反馈') }));

  check.mockClear();
  inbox.failure('storage', new Error('storage unavailable'));
  const all = inbox.incidents();
  await runLocalFeedback({ presentFeedback, question: '帮我把刚刚的报错反馈给作者', incidents: all, signal: new AbortController().signal,
    isCurrent: rows => inbox.canSubmit(scope, host, rows), update });
  expect(post).toHaveBeenCalledTimes(1);
  expect(check).not.toHaveBeenCalled();
  expect(await inbox.canSubmit(scope, host, all)).toBe(false);
});

it('首页故障不读档，离开当前页面或清除故障后不能再发送旧记录', async () => {
  const inbox = createInbox();
  const leave = inbox.attach(() => defaultSettings().runtime);
  inbox.failure('assistant', new AiError('network'));
  const incidents = inbox.incidents();
  expect(await inbox.canSubmit(null, {}, incidents)).toBe(true);
  expect(await inbox.canSubmit(null, {}, incidents, 'custom')).toBe(false);
  inbox.clear();
  expect(await inbox.canSubmit(null, {}, incidents)).toBe(false);
  inbox.failure('storage', new Error('failed'));
  const storage = inbox.incidents();
  expect(await inbox.canSubmit(null, {}, storage)).toBe(true);
  leave();
  expect(await inbox.canSubmit(null, {}, storage)).toBe(false);
});

it('深度分析仅对已开启的游戏故障生效，助手故障不递归，关闭时取消请求并忽略迟到结果', async () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key),
    setItem: (key: string, value: string) => values.set(key, value) });
  const analyze = vi.spyOn(await import('../assistant/faultAnalysis'), 'analyzeFault');
  let resolve!: (text: string) => void;
  analyze.mockImplementation(() => new Promise(done => { resolve = done; }));
  function log(stage: 'story' | 'assistant') {
    const inbox = createInbox();
    onTestFinished(inbox.attach(() => defaultSettings().runtime));
    if (stage === 'story') inbox.log(runtimeLogEvent(1, stage, 'failed', new AiError('network')));
    else inbox.failure(stage, new AiError('timeout'));
    return inbox;
  }
  log('story');
  await vi.dynamicImportSettled();
  expect(updateDiagnosticSettings({ deepAnalysis: true })).toBe(true);
  log('assistant');
  await vi.dynamicImportSettled();
  log('story');
  expect(updateDiagnosticSettings({ deepAnalysis: false })).toBe(true);
  await vi.dynamicImportSettled();
  expect(analyze).not.toHaveBeenCalled();

  expect(updateDiagnosticSettings({ deepAnalysis: true })).toBe(true);
  analyze.mockRejectedValueOnce(new Error('model unavailable'));
  const failed = log('story');
  await vi.dynamicImportSettled();
  expect(failed.snapshot().analysis).toContain('深度分析暂不可用');
  expect(failed.incidents().map(item => item.stage)).toEqual(['story']);
  expect(analyze).toHaveBeenCalledTimes(1);

  const active = log('story');
  await vi.dynamicImportSettled();
  expect(analyze).toHaveBeenCalledTimes(2);
  expect(updateDiagnosticSettings({ deepAnalysis: false })).toBe(true);
  expect(analyze.mock.calls[1][2].aborted).toBe(true);
  resolve('迟到结果');
  await vi.dynamicImportSettled();
  expect(active.snapshot().analysis).toBeUndefined();
  expect(active.incidents()).toHaveLength(1);
});
