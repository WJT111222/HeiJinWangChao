import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { inspectFault } from '../assistant/faultRepair';
import type { WorkflowView } from '../assistant/readContext';
import { AiError } from '../services/ai/errors';
import { incidentFromLog } from '../services/feedback/incidents';
import { SaveRepository } from '../services/storage/saveRepository';
import { createInbox } from '../ui/assistant/faultInbox';
import { runtimeLogEvent } from '../ui/game/runtimeLog';
import { defaultSettings } from '../ui/settings/model';
import { worldState } from './fixtures/world';
import { completeDraft } from './fixtures/turn';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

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
  const plan = await inspectFault(host, { incident, entry, turnId: draft.turnId }, new AbortController().signal);
  expect(plan.lines.join('')).toMatch(/第 3 条命令.*现场人物.*主角/);
  expect(plan.resume).toBeDefined();
  workflow.busy = true;
  expect(await plan.resume!()).toContain('未重新发起');
  expect(start).not.toHaveBeenCalled();
  expect(await repository.loadGame(state.saveId)).toEqual(game);
});
