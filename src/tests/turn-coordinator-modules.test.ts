import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTurnDraft, startStageAttempt, type TurnDraft } from '../domain/drafts';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { AiError } from '../services/ai/errors';
import { record } from '../services/ai/protocols';
import { SaveRepository } from '../services/storage/saveRepository';
import { defaultSettings } from '../ui/settings/model';
import { reserveStageSession, withBrowserLock } from '../workflows/stageGuard';
import { transientStageError as originalTransient } from '../workflows/stageRetry';
import { TurnCoordinator, transientStageError, type TurnInput, type TurnProgress } from '../workflows/turnCoordinator';
import { assembleTurnOutcome } from '../workflows/turnOutcome';
import { resumePlan, stagePlan } from '../workflows/turnStagePlan';
import { runTurnStages } from '../workflows/turnStageRunner';
import { completeDraft } from './fixtures/turn';
import { worldResult, worldState } from './fixtures/world';

let repo: SaveRepository;
beforeEach(async () => {
  repo = await SaveRepository.open('turn-modules', new IDBFactory());
  await repo.create(worldState());
});
afterEach(() => repo.close());

function setup(draft: TurnDraft): TurnInput {
  const settings = defaultSettings();
  const config = defaultAiConfig();
  const channel = newChannel();
  channel.baseUrl = 'https://stage-runner.mock.invalid/v1';
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: 'story' };
  for (const stage of ['entities', 'variables', 'world'] as const)
    config.routes[stage] = { mode: 'independent', channelId: channel.id, modelId: stage };
  const values = new Map<string, string>();
  const store = {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => { values.set(k, v); },
    removeItem: (k: string) => { values.delete(k); },
  };
  const vault = new CredentialVault(store, store);
  vault.set(channel.id, 'fixture-only');
  return { draft, settings, config, vault };
}

it('恢复计划只补缺失阶段及其下游，完整草稿无需渠道', async () => {
  const state = await repo.load('save-a');
  const initial = createTurnDraft('save-a', 0, 'opening', 'opening', '');
  const input = setup(initial);
  const fresh = resumePlan(initial, input.settings.runtime, undefined);
  expect(fresh.restoreWorldview).toBe(false);
  expect(stagePlan(state, fresh.draft, input)).toEqual(['story', 'entities', 'variables', 'world']);
  const ready = await completeDraft(repo);
  for (const stage of ['entities', 'variables', 'world'] as const) {
    const resumed = resumePlan(startStageAttempt(ready, [stage]), input.settings.runtime, undefined);
    expect(resumed.restoreWorldview).toBe(true);
    const order = ['entities', 'variables', 'world'];
    expect(stagePlan(state, resumed.draft, input)).toEqual(order.slice(order.indexOf(stage)));
  }
  expect(stagePlan(state, ready, { ...input, config: defaultAiConfig() })).toEqual([]);
});

it('关闭下游保留可复用候选，重新开启恢复原候选，不覆盖原草稿', async () => {
  const ready = await completeDraft(repo);
  const input = setup(ready);
  const runtime = { ...input.settings.runtime, useWorldStage: false };
  const disabled = resumePlan(ready, runtime, undefined).draft;
  expect(disabled.inactiveCandidates?.world).toEqual(ready.world);
  expect(assembleTurnOutcome(worldState(), disabled)).toEqual({ draft: disabled, status: 'complete', skipped: ['world'] });
  const restored = resumePlan(disabled, input.settings.runtime, undefined).draft;
  expect(restored.world).toEqual(ready.world);
  expect(stagePlan(worldState(), restored, input)).toEqual([]);
  expect(await repo.loadDraft('save-a')).toEqual(ready);
});

it('最终组装区分未完成、预览与完整，完整开局仍须复核时间', async () => {
  const ready = await completeDraft(repo);
  const pending = startStageAttempt(ready, ['variables']);
  expect(assembleTurnOutcome(worldState(), pending).status).toBe('skipped');
  const preview: TurnDraft = {
    ...pending, stageStatus: { ...pending.stageStatus, world: 'preview' },
    world: { ...ready.world!, validation: 'preview', basedOnVariableRevision: undefined },
  };
  expect(assembleTurnOutcome(worldState(), preview)).toEqual({ draft: preview, status: 'preview', skipped: [] });
  expect(assembleTurnOutcome(worldState(), ready)).toEqual({ draft: ready, status: 'complete', skipped: [] });
  expect(() => assembleTurnOutcome({ ...worldState(), openingTimePending: true }, ready)).toThrow(
    expect.objectContaining({ code: 'OPENING_TIME' }),
  );
});

async function worldPending() {
  const ready = await completeDraft(repo);
  return repo.saveDraft(startStageAttempt(ready, ['world']), ready.draftRevision);
}

it('阶段执行器直接复用会话，503 后只重试场外一次，不提交正式存档', async () => {
  const draft = await worldPending();
  const before = await repo.load(draft.saveId);
  const calls: string[] = [];
  const progress: TurnProgress[] = [];
  const onAttemptFailure = vi.fn();
  const input: TurnInput = { ...setup(draft), onProgress: p => progress.push(p), onAttemptFailure };
  const client = new AiClient(async (_, init) => {
    calls.push(String(record(JSON.parse(String(init?.body))).model));
    if (calls.length === 1) return new Response('', { status: 503 });
    return Response.json({ choices: [{ message: { content: JSON.stringify(worldResult()) }, finish_reason: 'stop' }] });
  });
  const session = reserveStageSession(draft.saveId);
  try {
    const result = await withBrowserLock(draft.saveId, scope => runTurnStages({
      ...input, input, repository: repo, client, check: session.check, guard: () => session.guard(scope),
      attempt: { cancelled: false, controller: new AbortController(), release: session.release },
    }), { required: true });
    expect(result.status).toBe('complete');
    expect(calls).toEqual(['world', 'world']);
    expect(onAttemptFailure).toHaveBeenCalledExactlyOnceWith('world', expect.objectContaining({ code: 'server', status: 503 }));
    expect(progress.filter(p => p.phase === 'retrying')).toMatchObject([{ stage: 'world', attempt: 2, retry: { count: 1 } }]);
    expect(result.draft.variables).toEqual(draft.variables);
    expect(await repo.loadDraft(draft.saveId)).toEqual(result.draft);
    expect(await repo.load(draft.saveId)).toEqual(before);
  } finally { session.release(); }
});

it('协调器保留原错误对象，重试等待时取消不会再次请求，最终释放会话', async () => {
  expect(transientStageError).toBe(originalTransient);
  const draft = await worldPending();
  const fetcher = vi.fn<typeof fetch>(async () => new Response('', { status: 503 }));
  const coordinator = new TurnCoordinator(repo, new AiClient(fetcher));
  const errors: unknown[] = [];
  const input: TurnInput = { ...setup(draft), onAttemptFailure: (_, e) => errors.push(e) };
  try {
    await expect(coordinator.generate({
      ...input, onProgress: p => { if (p.phase === 'retrying') expect(coordinator.cancel()).toBe(true); },
    })).rejects.toMatchObject({ code: 'cancelled' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(AiError);
    expect(transientStageError(errors[0])).toBe(true);
    const stopped = coordinator.generate({ ...input, draft: (await repo.loadDraft(draft.saveId))! });
    await expect(stopped).rejects.toMatchObject({ code: 'server', status: 503 });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(errors).toHaveLength(3);
    await expect(stopped).rejects.toBe(errors[2]);
  } finally { coordinator.dispose(); }
});
