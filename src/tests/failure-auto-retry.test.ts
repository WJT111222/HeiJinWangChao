import { sceneWorldSettings as defaultSettings, sceneWorldDraft as createTurnDraft } from './fixtures/stageScope';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { AiClient } from '../services/ai/client';
import { AiError, manualRetryOnly } from '../services/ai/errors';
import { readFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import type { AiStage } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';

import { SaveRepository } from '../services/storage/saveRepository';
import { DataError } from '../domain/common';
import { SettingsSchema } from '../ui/settings/model';
import { runtimeLogEvent } from '../ui/game/runtimeLog';
import { TurnCoordinator } from '../workflows/turnCoordinator';
import { VariableStage } from '../workflows/variableStage';
import { reserveStageSession, withHeldStageLock } from '../workflows/stageGuard';
import {
  backoffMs, captureRunInputs, executeWithAutoRetry, extendedStageRetryable, planRetry, RETRY_AFTER_MAX_MS, retryDelays,
} from '../workflows/stageRetry';
import { worldDraft, worldNarrative, worldResult, worldState } from './fixtures/world';
import { variableReply } from './fixtures/variableReply';

const stages: AiStage[] = ['story', 'entities', 'variables', 'world'];
function armed(max: 1 | 3 = 3) {
  const settings = defaultSettings();
  settings.runtime.failureAutoRetry = true;
  settings.runtime.maxAutoRetries = max;
  settings.prompts.minNarrativeChars = 5;
  settings.prompts.actionOptions = false;
  return settings;
}
function setup() {
  const config = defaultAiConfig(), channel = newChannel();
  channel.baseUrl = 'https://retry.mock.invalid/v1';
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: 'story' };
  config.routes.variables = { mode: 'independent', channelId: channel.id, modelId: 'variables' };
  config.routes.world = { mode: 'independent', channelId: channel.id, modelId: 'world' };
  const values = new Map<string, string>();
  const store = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
  const vault = new CredentialVault(store, store);
  vault.set(channel.id, 'mock-turn-key');
  return { config, vault, settings: armed() };
}
function model(init?: RequestInit): AiStage {
  const body: unknown = JSON.parse(String(init?.body));
  if (!body || typeof body !== 'object' || !('model' in body) || !stages.includes(body.model as AiStage)) throw new Error('missing model');
  return body.model as AiStage;
}
function wire(stage: AiStage) {
  const text = stage === 'story'
    ? `<thinking>提纲</thinking><正文>${worldNarrative}</正文><短期记忆>用餐</短期记忆><变量规划>[]</变量规划>`
    : stage === 'variables' ? variableReply(worldDraft().variables!.result) : JSON.stringify(worldResult());
  return stage === 'story'
    ? new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    : Response.json({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
}

describe('失败自动重试', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('旧设置没有这两个字段时默认关闭，次数档是 3', () => {
    const old = defaultSettings() as { runtime: Record<string, unknown> };
    delete old.runtime.failureAutoRetry;
    delete old.runtime.maxAutoRetries;
    const parsed = SettingsSchema.parse(old);
    expect(parsed.runtime.failureAutoRetry).toBe(false);
    expect(parsed.runtime.maxAutoRetries).toBe(3);
    expect(SettingsSchema.safeParse({ ...defaultSettings(), runtime: { ...defaultSettings().runtime, maxAutoRetries: 5 } }).success).toBe(false);
    expect(SettingsSchema.safeParse({ ...defaultSettings(), runtime: { ...defaultSettings().runtime, maxAutoRetries: 10 } }).success).toBe(false);
  });

  it('开启后生成失败都会重试，业务校验也算；权限、存档、事务和渠道参数不会', () => {
    for (const error of [
      new AiError('server', 501),
      new AiError('server', 500),
      new AiError('network'),
      new AiError('timeout'),
      new AiError('empty'),
      new AiError('rate_limit', 429),
      new AiError('invalid_json'),
      new AiError('variable_text_syntax'),
      new AiError('schema_fields'),
      new AiError('data_integrity'),
      new AiError('amount_balance'),
      new AiError('time_data'),
      new AiError('event_entry'),
      new AiError('time_preflight'),
      new AiError('money_unit'),
      new AiError('invalid_output'),
      new AiError('invalid_output', undefined, { storyRule: 'narrative_short' }),
      new AiError('content_filter'),
      new AiError('stream_interrupted'),
      new AiError('output_limit'),
      new AiError('rejected', 400),
    ]) expect(extendedStageRetryable(error)).toBe(true);
    for (const error of [
      new AiError('cancelled'),
      new AiError('authorization', 401),
      new AiError('credentials'),
      new AiError('configuration'),
      new AiError('not_found', 404),
      new AiError('parameter_adjusted', 400),
      new AiError('rejected', 400, { fieldPath: 'channel.parameter' }),
      new AiError('not_found', 404, { fieldPath: 'channel.model' }),
      new AiError('network', undefined, { fieldPath: 'channel.relay' }),
      new AiError('network', undefined, { fieldPath: 'channel.relay_unavailable' }),
      new AiError('rate_limit', 429, { quota: true }),
      new AiError('candidate_conflict'),
      new AiError('storage'),
      new AiError('permission'),
      new AiError('variable_runtime'),
      new AiError('time_data', undefined, { storyRule: 'opening_missing' }),
      new AiError('invalid_output', undefined, { storyRule: 'credential_output' }),
      new AiError('invalid_output', undefined, { storyRule: 'request_basis' }),
      new AiError('invalid_output', undefined, { storyRule: 'draft_conflict' }),
      new AiError('invalid_output', undefined, { worldRule: 'secret_in_output' }),
    ]) expect(extendedStageRetryable(error)).toBe(false);
    const marked = new AiError('server', 503);
    manualRetryOnly.add(marked);
    expect(extendedStageRetryable(marked)).toBe(false);
    expect(planRetry(new AiError('invalid_output'), defaultSettings(), 1).action).toBe('stop');
    expect(planRetry(new AiError('data_integrity'), defaultSettings(), 1).action).toBe('stop');
  });

  it('最多自动重试 3 次，退避从 3 秒递增到 30 秒；过长的 Retry-After 停下', () => {
    expect([1, 2, 3, 4, 5].map(backoffMs)).toEqual([3_000, 6_000, 12_000, 24_000, 30_000]);
    const settings = armed(3);
    expect(planRetry(new AiError('empty'), settings, 1)).toMatchObject({ action: 'wait', ms: 3_000, retryIndex: 1, max: 3 });
    expect(planRetry(new AiError('empty'), settings, 3)).toMatchObject({ action: 'wait', retryIndex: 3 });
    expect(planRetry(new AiError('empty'), settings, 4)).toMatchObject({ action: 'stop', reason: 'budget' });
    expect(planRetry(new AiError('rate_limit', 429, { retryAfterMs: 8_000 }), settings, 1)).toMatchObject({ action: 'wait', ms: 8_000 });
    expect(planRetry(new AiError('rate_limit', 429, { retryAfterMs: RETRY_AFTER_MAX_MS + 1 }), settings, 1)).toMatchObject({ action: 'stop', reason: 'retry_after' });
    expect(planRetry(new AiError('server', 503), defaultSettings(), 1)).toMatchObject({ action: 'wait', ms: 0, max: 1 });
    expect(planRetry(new AiError('server', 503), defaultSettings(), 2)).toMatchObject({ action: 'stop', reason: 'budget' });
  });

  it('一次运行冻结渠道、密钥和设置；等待重试时不放开阶段会话', async () => {
    const { config, vault, settings } = setup();
    const captured = captureRunInputs({ settings, config, vault });
    const model = captured.config.channels[0].defaultModel;
    config.channels[0].defaultModel = 'changed-later';
    vault.set(config.channels[0].id, 'other-key');
    settings.runtime.maxAutoRetries = 1;
    expect(captured.config.channels[0].defaultModel).toBe(model);
    expect(config.channels[0].defaultModel).toBe('changed-later');
    expect(captured.vault.get(config.channels[0].id)).toBe('mock-turn-key');
    expect(captured.settings.runtime.maxAutoRetries).toBe(3);
    expect(SettingsSchema.safeParse(captured.settings).success).toBe(true);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const running = withHeldStageLock('retry-lock', async () => { await held; });
    try {
      expect(() => reserveStageSession('retry-lock')).toThrow(DataError);
    } finally {
      release();
    }
    await running;
    const session = reserveStageSession('retry-lock');
    session.release();
  });

  it('等待期间可以取消，成功前的每一次失败都会记下来', async () => {
    vi.useFakeTimers();
    const failures: string[] = [];
    const settings = armed(3);
    const controller = new AbortController();
    let calls = 0;
    const pending = executeWithAutoRetry({
      settings,
      signal: controller.signal,
      run: async () => {
        calls += 1;
        throw new AiError('empty');
      },
      onFailure: (error) => { failures.push(error instanceof AiError ? error.code : 'other'); },
      onRetry: (notice) => { if (notice.count === 1) controller.abort(); },
    });
    const rejected = expect(pending).rejects.toMatchObject({ code: 'cancelled' });
    await vi.advanceTimersByTimeAsync(3_000);
    await rejected;
    expect(calls).toBe(1);
    expect(failures).toEqual(['empty']);
  });

  it('连续生成失败后在第 3 次重试成功，只重跑失败阶段', async () => {
    const repo = await SaveRepository.open('retry-feature', new IDBFactory());
    await repo.create(worldState());
    const draft = createTurnDraft('save-a', 0, 'turn-a', 'opening', '');
    await repo.saveDraft(draft, null);
    retryDelays.scale = 0;
    const counts = { story: 0, entities: 0, variables: 0, world: 0 };
    const failures: string[] = [];
    const coordinator = new TurnCoordinator(repo, new AiClient(async (_url, init) => {
      const stage = model(init);
      counts[stage] += 1;
      if (stage === 'variables' && counts.variables < 4) return new Response('not-json', { status: 200, headers: { 'content-type': 'application/json' } });
      return wire(stage);
    }));
    try {
      const result = await coordinator.generate({
        ...setup(),
        draft,
        onAttemptFailure: (_stage, error) => { failures.push(error instanceof AiError ? error.code : 'other'); },
      });
      expect(result.status).toBe('complete');
      expect(counts).toEqual({ story: 1, entities:0, variables: 4, world: 1 });
      expect(failures).toHaveLength(3);
      expect((await repo.load('save-a')).turnNumber).toBe(0);
    } finally {
      retryDelays.scale = 1;
      coordinator.dispose();
    }
  });

  const filterFinish = () => Response.json({ choices: [{ message: { content: '' }, finish_reason: 'content_filter' }] });
  const filterError = () => Response.json({ error: { code: 'content_filter', message: 'mock upstream filter' } });
  it.each([
    { name: '结束原因，扩展 3 次', response: filterFinish, extended: true, max: 3, posts: 2, code: 'content_filter' },
    { name: 'HTTP 200 错误对象，扩展 3 次', response: filterError, extended: true, max: 3, posts: 2, code: 'rejected' },
    { name: '结束原因，扩展 1 次', response: filterFinish, extended: true, max: 1, posts: 2, code: 'content_filter' },
    { name: '结束原因，关闭扩展', response: filterFinish, extended: false, max: 3, posts: 1, code: 'content_filter' },
  ] as const)('上游内容审核停止及提示（$name）', async ({ response, extended, max, posts, code }) => {
    const repo = await SaveRepository.open('retry-content-filter', new IDBFactory());
    const state = worldState();
    await repo.create(state);
    const draft = createTurnDraft(state.saveId, state.revision, 'turn-filter', 'opening', '');
    await repo.saveDraft(draft, null);
    const input = setup();
    input.settings.runtime.failureAutoRetry = extended;
    input.settings.runtime.maxAutoRetries = max;
    const transport = vi.fn<typeof fetch>(async () => response());
    const diagnostic = vi.fn();
    const coordinator = new TurnCoordinator(repo, new AiClient(transport));
    retryDelays.scale = 0;
    try {
      const result = coordinator.generate({ ...input, draft, onAttemptFailure: (_, failed) => diagnostic(readFailureDiagnostic(failed)) });
      await expect(result).rejects.toMatchObject({ code });
      expect(transport.mock.calls.map(([, init]) => [init?.method, model(init)])).toEqual(Array.from({ length: posts }, () => ['POST', 'story']));
      const failure = await result.catch((error: unknown) => error);
      expect(failure).toMatchObject({ message: expect.stringContaining('模型服务的内容审核拦截') });
      expect(failure).toMatchObject({ message: expect.stringContaining('调整行动描述') });
      expect(failure).toMatchObject({ message: expect.stringContaining('换用') });
      expect(diagnostic).toHaveBeenLastCalledWith(expect.objectContaining({ retry: expect.objectContaining({
        attempt: posts, max: 1, scheduled: false, stop: extended ? 'budget' : 'disabled',
      }) }));
      expect(await repo.load(state.saveId)).toEqual(state);
      expect((await repo.loadDraft(state.saveId))?.story).toBeUndefined();
    } finally {
      retryDelays.scale = 1;
      coordinator.dispose();
      repo.close();
    }
  });

  it.each([
    ['entities', 'timeout', 1],
    ['variables', 'timeout', 1],
    ['entities', 'rejected', 2],
    ['variables', 'rejected', 2],
  ] as const)('%s 保留 %s 的内置提示及实际重试决定', async (stage, code, stagePosts) => {
    const repo = await SaveRepository.open('retry-stage-advice', new IDBFactory());
    const state = worldState();
    await repo.create(state);
    const action = '在街边吃饭。';
    const draft = await repo.saveDraft(createTurnDraft(state.saveId, state.revision, 'turn-stage-advice', 'opening', action), null);
    const input = setup();
    input.settings.runtime.useEntityStage = stage === 'entities';
    input.settings.runtime.timeoutSeconds = 1;
    input.config.routes.entities = { mode: 'independent', channelId: input.config.channels[0].id, modelId: 'entities' };
    const transport = vi.fn<typeof fetch>(async (_url, init) => {
      if (model(init) === 'story') return wire('story');
      if (code === 'rejected') return filterError();
      return new Promise<Response>(() => undefined);
    });
    const coordinator = new TurnCoordinator(repo, new AiClient(transport));
    const onAttemptFailure = vi.fn();
    retryDelays.scale = 0;
    try {
      const result = coordinator.generate({ ...input, draft, onAttemptFailure });
      await expect(result).rejects.toMatchObject({ code, details: { variableStep: 'request' } });
      const error = await result.catch((failure: unknown) => failure);
      const message = code === 'timeout' ? /请求超时.*可能是模型生成时间过长.*开启流式传输.*调大超时设置.*更换模型/u
        : /模型服务的内容审核拦截.*调整行动描述.*换用/u;
      expect(error).toMatchObject({ message: expect.stringMatching(message) });
      const entry = runtimeLogEvent(1, stage, 'failed', error);
      expect(entry).toMatchObject({ code, message: expect.stringMatching(message) });
      if (code === 'timeout') expect(entry.message).toContain('服务商可能已受理或计费。本次不会自动中转或重发');
      else expect(entry.message).not.toContain('mock upstream filter');
      expect(readFailureDiagnostic(error)?.retry).toMatchObject({
        attempt: stagePosts, max: code === 'timeout' ? 3 : 1, scheduled: false,
        stop: code === 'timeout' ? 'not_retryable' : 'budget',
      });
      expect(onAttemptFailure).toHaveBeenCalledTimes(stagePosts);
      expect(transport.mock.calls.map(([, init]) => [init?.method, model(init)])).toEqual([
        ['POST', 'story'], ...Array.from({ length: stagePosts }, () => ['POST', stage]),
      ]);
      expect(await repo.load(state.saveId)).toEqual(state);
      expect(await repo.loadDraft(state.saveId)).toMatchObject({
        userInput: action, story: { narrative: worldNarrative }, stageStatus: { story: 'ready', [stage]: 'failed' },
      });
      expect((await repo.loadDraft(state.saveId))?.[stage]).toBeUndefined();
    } finally {
      retryDelays.scale = 1;
      coordinator.dispose();
      repo.close();
    }
  });

  it('独立变量阶段也会自动重试，密钥错误不会', async () => {
    const repo = await SaveRepository.open('retry-manual', new IDBFactory());
    await repo.create(worldState());
    const input = setup();
    const opener = new TurnCoordinator(repo, new AiClient(async (_url, init) => wire(model(init))));
    const draft = createTurnDraft('save-a', 0, 'turn-b', 'opening', '');
    await repo.saveDraft(draft, null);
    const opened = { ...input.settings, runtime: { ...input.settings.runtime, useWorldStage: false } };
    const started = await opener.generate({ ...input, draft, settings: opened });
    expect(started.draft.stageStatus.story).toBe('ready');
    let calls = 0;
    const stage = new VariableStage(repo, new AiClient(async () => {
      calls += 1;
      if (calls === 1) return new Response('', { status: 401 });
      return wire('variables');
    }));
    const controller = new AbortController();
    await expect(executeWithAutoRetry({
      settings: input.settings,
      signal: controller.signal,
      run: () => stage.generate({ ...input, draft: started.draft, settings: input.settings }),
      onFailure: () => {},
      onRetry: () => {},
    })).rejects.toMatchObject({ code: 'authorization' });
    expect(calls).toBe(1);
    retryDelays.scale = 0;
    calls = 0;
    const flaky = new VariableStage(repo, new AiClient(async () => {
      calls += 1;
      return calls < 3 ? new Response('{', { status: 200, headers: { 'content-type': 'application/json' } }) : wire('variables');
    }));
    try {
      const saved = await executeWithAutoRetry({
        settings: input.settings,
        signal: controller.signal,
        run: async () => {
          const current = await repo.loadDraft('save-a');
          return flaky.generate({ ...input, draft: current!, settings: input.settings });
        },
        onFailure: () => {},
        onRetry: () => {},
      });
      expect(saved.variables?.validation).toBe('validated');
      expect(calls).toBe(3);
    } finally {
      retryDelays.scale = 1;
      opener.dispose();
    }
  });

  it('业务校验失败按次数重试；权限、存档、事务和渠道参数只请求一次', async () => {
    retryDelays.scale = 0;
    const settings = armed(3);
    const controller = new AbortController();
    async function callsFor(error: AiError) {
      let calls = 0;
      await executeWithAutoRetry({
        settings,
        signal: controller.signal,
        run: async () => {
          calls += 1;
          throw error;
        },
        onFailure: () => {},
        onRetry: () => {},
      }).catch((caught) => { expect(caught).toBe(error); });
      return calls;
    }
    try {
      for (const code of ['data_integrity', 'amount_balance', 'time_data', 'event_entry', 'time_preflight', 'money_unit', 'schema_fields'] as const)
        expect(await callsFor(new AiError(code))).toBe(4);
      for (const error of [
        new AiError('permission'),
        new AiError('storage'),
        new AiError('candidate_conflict'),
        new AiError('parameter_adjusted', 400),
        new AiError('rejected', 400, { fieldPath: 'channel.parameter' }),
        new AiError('time_data', undefined, { storyRule: 'opening_missing' }),
        new AiError('network', undefined, { fieldPath: 'channel.relay' }),
      ]) expect(await callsFor(error)).toBe(1);
    } finally {
      retryDelays.scale = 1;
    }
  });

  it('直连明确的 HTTP 500 仍按原策略重试；预选中转失败停止', async () => {
    const storage = new Map<string, string>();
    const localStorage = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value); },
      removeItem: (key: string) => { storage.delete(key); },
    };
    vi.stubGlobal('localStorage', localStorage);
    vi.stubGlobal('window', { location: new URL('https://game.example'), localStorage });
    const repo = await SaveRepository.open('retry-relay-direct', new IDBFactory());
    await repo.create(worldState());
    const draft = createTurnDraft('save-a', 0, 'turn-relay', 'opening', '');
    await repo.saveDraft(draft, null);
    retryDelays.scale = 0;
    const urls: string[] = [];
    let story = 0;
    const direct = new TurnCoordinator(repo, new AiClient(async (url, init) => {
      urls.push(String(url));
      if (init?.method === 'GET') return new Response(null, { status: 404 });
      const stage = model(init);
      if (stage === 'story' && (story += 1) <= 3) return new Response('down', { status: 500 });
      return wire(stage);
    }));
    try {
      const result = await direct.generate({ ...setup(), draft });
      expect(result.status).toBe('complete');
      expect(story).toBe(4);
      expect(urls[0]).toBe('https://retry.mock.invalid/v1/models');
      expect(urls.filter((url) => url.endsWith('/models'))).toHaveLength(1);
      expect(urls.filter((url) => url.includes('/api/ai-relay'))).toEqual([]);
      expect(urls.filter((url) => url.endsWith('/chat/completions'))).toHaveLength(6);
    } finally {
      retryDelays.scale = 1;
      direct.dispose();
    }

    const other = await SaveRepository.open('retry-relay-used', new IDBFactory());
    await other.create(worldState());
    const fresh = createTurnDraft('save-a', 0, 'turn-relay-used', 'opening', '');
    await other.saveDraft(fresh, null);
    const relayed: string[] = [];
    const stopped = new TurnCoordinator(other, new AiClient(async (url) => {
      relayed.push(String(url));
      return new Response('down', { status: 500, headers: { 'X-Heijin-Relay-Upstream': '1' } });
    }));
    retryDelays.scale = 0;
    try {
      const input = setup();
      input.config.channels[0].generationRoute = 'relay';
      await expect(stopped.generate({ ...input, draft: fresh })).rejects.toMatchObject({ code: 'server', status: 500 });
      expect(relayed).toHaveLength(1);
      expect(relayed[0]).toContain('/api/ai-relay?target=');
    } finally {
      retryDelays.scale = 1;
      stopped.dispose();
      vi.unstubAllGlobals();
    }
  });
});
