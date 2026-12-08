import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiClient } from '../services/ai/client';
import { newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { AiError, manualRetryOnly } from '../services/ai/errors';
import type { AiErrorCode } from '../services/ai/errors';
import {
  attachFailureDiagnostic, failureDiagnosticSummary, noteRetryDecision, safeFailureDiagnostic,
} from '../services/ai/failureDiagnostic';
import type { FailureDiagnostic } from '../services/ai/failureDiagnostic';
import { channelSnapshot } from '../services/ai/snapshot';
import { defaultSettings } from '../ui/settings/model';
import { markRecoveredFailures, runtimeLogEvent } from '../ui/game/runtimeLog';
import { executeWithAutoRetry, planRetry, recordedRetryable } from '../workflows/stageRetry';
import type { RetryNotice } from '../workflows/stageRetry';

type Retry = NonNullable<FailureDiagnostic['retry']>;
type Stop = NonNullable<Retry['stop']>;

function settingsFor(extended: boolean, maxAutoRetries: 1 | 3 = 3) {
  const settings = defaultSettings();
  settings.runtime = { ...settings.runtime, failureAutoRetry: extended, maxAutoRetries };
  return settings;
}

async function failOnce(error: AiError, extended: boolean) {
  const settings = settingsFor(extended);
  const run = vi.fn(async () => { throw error; });
  const onFailure = vi.fn();
  const onRetry = vi.fn();
  expect(recordedRetryable(error, settings)).toBe(false);
  expect(planRetry(error, settings, 1)).toEqual({ action: 'stop', reason: 'not_retryable' });
  await expect(executeWithAutoRetry({ settings, signal: new AbortController().signal, run, onFailure, onRetry }))
    .rejects.toBe(error);
  expect(run).toHaveBeenCalledExactlyOnceWith(1, undefined);
  expect(onRetry).not.toHaveBeenCalled();
  if (error.code === 'cancelled') {
    expect(onFailure).not.toHaveBeenCalled();
    expect(safeFailureDiagnostic(error)?.retry).toBeUndefined();
    // A cancellation short-circuits the runner. Test the diagnostic entry point separately.
    noteRetryDecision(error, settings, 1, { action: 'stop', reason: 'not_retryable' }, false);
  } else {
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(error);
  }
  return safeFailureDiagnostic(error)?.retry;
}

const classification = [
  ['configuration', 'program', 'program'], ['credentials', 'program', 'program'],
  ['authorization', 'program', 'program'], ['not_found', 'program', 'program'],
  ['unsupported', 'program', 'program'], ['parameter_adjusted', 'program', 'program'],
  ['resource', 'program', 'program'], ['placeholder', 'program', 'program'],
  ['storage', 'program', 'program'], ['variable_runtime', 'program', 'program'],
  ['candidate_conflict', 'program', 'program'], ['permission', 'program', 'program'],
  ['concurrency_unavailable', 'program', 'program'],
  ['cancelled', 'cancelled', 'cancelled'],
  ['model_list_format', 'disabled', 'not_retryable'],
  ['model_list_pagination', 'disabled', 'not_retryable'],
] as const satisfies readonly (readonly [AiErrorCode, Stop, Stop])[];

describe.each([false, true])('扩展重试 %s 的错误归类', extended => {
  it.each(classification)('%s 经重试入口停止并保留原诊断分类', async (code, ordinaryStop, extendedStop) => {
    expect(await failOnce(new AiError(code), extended)).toStrictEqual({
      extended, attempt: 1, max: extended ? 3 : 1, eligible: false, scheduled: false,
      stop: extended ? extendedStop : ordinaryStop,
    });
  });
});

const manualBoundaries = [
  { name: '额度优先于疑似超时、酒馆、中转和程序异常', fieldPath: 'tavern.wrapper', quota: true,
    relayUsed: true, preset: 'script', upstreamClass: 'relay_timeout_suspected', stop: 'quota' },
  { name: '疑似中转超时优先于酒馆、中转和程序异常', fieldPath: 'tavern.wrapper',
    relayUsed: true, preset: 'script', upstreamClass: 'relay_timeout_suspected', stop: 'relay_timeout' },
  { name: '酒馆包装优先于中转和程序异常', fieldPath: 'tavern.wrapper',
    relayUsed: true, preset: 'script', stop: 'tavern_manual' },
  { name: '实际中转优先于程序异常', fieldPath: 'channel.relay',
    relayUsed: true, stop: 'relay_manual' },
  { name: '原生文学交付保持手动恢复', fieldPath: 'tavern.native_delivery.response',
    preset: 'native', stop: 'tavern_manual' },
  { name: '小猫之神直连失败保持手动恢复', fieldPath: 'channel.oracle_direct_network',
    code: 'network', stop: 'not_retryable' },
] as const satisfies readonly {
  name: string; fieldPath: string; code?: AiErrorCode; quota?: boolean; relayUsed?: boolean;
  preset?: FailureDiagnostic['preset']; upstreamClass?: FailureDiagnostic['upstreamClass']; stop: Stop;
}[];

it.each(manualBoundaries)('$name', async item => {
  const { fieldPath, stop, ...flags } = item;
  const error = new AiError('code' in flags ? flags.code : 'permission', undefined, { fieldPath, quota: 'quota' in flags ? flags.quota : undefined });
  manualRetryOnly.add(error);
  if ('relayUsed' in flags) attachFailureDiagnostic(error, { relayUsed: flags.relayUsed });
  if ('preset' in flags) attachFailureDiagnostic(error, { preset: flags.preset });
  if ('upstreamClass' in flags) attachFailureDiagnostic(error, { upstreamClass: flags.upstreamClass });
  expect((await failOnce(error, true))?.stop).toBe(stop);
});

it.each([
  { label: '模型参数', error: () => new AiError('rejected', 400, { fieldPath: 'channel.parameter' }) },
  { label: '模型路由', error: () => new AiError('rejected', 404, { fieldPath: 'channel.model' }) },
  { label: '正文尚未确立开局时间', error: () => new AiError('time_data', undefined, { storyRule: 'opening_missing' }) },
  { label: '变量无法确立开局时间', error: () => new AiError('time_data', undefined, { domainRule: 'opening_time_unavailable' }) },
])('$label 交给玩家恢复', async ({ error }) => {
  expect((await failOnce(error(), true))?.stop).toBe('not_retryable');
});

it('取消诊断优先于额度和疑似中转，重试计划先判断资格再判断预算与等候上限', () => {
  const settings = settingsFor(true, 1);
  const cancelled = new AiError('cancelled', undefined, { quota: true });
  attachFailureDiagnostic(cancelled, { upstreamClass: 'relay_timeout_suspected', preset: 'script', relayUsed: true });
  noteRetryDecision(cancelled, settings, 1, { action: 'stop', reason: 'not_retryable' }, false);
  expect(safeFailureDiagnostic(cancelled)?.retry?.stop).toBe('cancelled');
  expect(planRetry(new AiError('rate_limit', 429, { quota: true, retryAfterMs: 121_000 }), settings, 2))
    .toStrictEqual({ action: 'stop', reason: 'not_retryable' });
  expect(planRetry(new AiError('rate_limit', 429, { retryAfterMs: 121_000 }), settings, 2))
    .toStrictEqual({ action: 'stop', reason: 'budget' });
});

const epoch = Date.UTC(2026, 11, 8);
const endpoint = 'https://retry-baseline.mock.invalid/v1';
const completedText = '合成恢复结果';
const ok = () => Response.json({ choices: [{ message: { content: completedText }, finish_reason: 'stop' }] });
const server = (status: number) => new Response('upstream offline', { status });
const errorBody = (status: number, code: string, seconds?: number) => Response.json(
  { error: { code, message: 'synthetic provider error' } },
  { status, headers: seconds === undefined ? {} : { 'retry-after': String(seconds) } },
);

afterEach(() => { vi.useRealTimers(); });

async function sendThroughRetry(replies: Response[], extended: boolean, cancelWait = false) {
  vi.useFakeTimers();
  vi.setSystemTime(epoch);
  const channel = { ...newChannel(), baseUrl: endpoint, defaultModel: 'synthetic-retry-model' };
  const storage = { getItem: () => 'synthetic-key', setItem: () => {}, removeItem: () => {} };
  const snapshot = channelSnapshot(channel, new CredentialVault(storage, storage));
  const calls: { at: number; method?: string }[] = [];
  const transport = vi.fn<typeof fetch>(async (url, init) => {
    expect(String(url)).toBe(endpoint + '/chat/completions');
    calls.push({ at: Date.now() - epoch, method: init?.method });
    const response = replies[calls.length - 1];
    if (!response) throw new Error('unexpected extra request');
    return response;
  });
  const client = new AiClient(transport);
  const controller = new AbortController();
  const notices: RetryNotice[] = [];
  const failures: AiError[] = [];
  const result = executeWithAutoRetry({
    settings: settingsFor(extended),
    signal: controller.signal,
    run: () => client.generate(snapshot, [{ role: 'user', content: '合成行动' }], {
      signal: controller.signal, stream: false, recordInspection: false,
    }),
    onFailure: error => {
      if (!(error instanceof AiError)) throw error;
      failures.push(error);
    },
    onRetry: notice => {
      notices.push(notice);
      if (cancelWait && notices.length === 1) setTimeout(() => controller.abort(), 1_000);
    },
  }).then(response => ({ text: response.text }), (error: unknown) => {
    if (!(error instanceof AiError)) throw error;
    return { code: error.code, fieldPath: error.details?.fieldPath };
  });
  await vi.runAllTimersAsync();
  const outcome = await result;
  expect(calls.every(call => call.method === 'POST')).toBe(true);
  const scope = { saveRef: 'fixture-save', turnRef: 'fixture-turn' };
  const entries = failures.map((error, i) => runtimeLogEvent(i + 1, 'story', 'failed', error, scope));
  if ('text' in outcome) markRecoveredFailures(entries, runtimeLogEvent(entries.length + 1, 'story', 'completed', undefined, scope));
  return { outcome, at: calls.map(call => call.at), notices, failures, entries };
}

it.each([500, 502, 503, 504])('普通重试 HTTP %i 只立即补发一次并记录恢复', async status => {
  const { at, outcome, entries, notices } = await sendThroughRetry([server(status), ok()], false);
  expect(at).toStrictEqual([0, 0]);
  expect(outcome).toStrictEqual({ text: completedText });
  expect(notices).toStrictEqual([{ count: 1, max: 1, reason: '模型服务暂时不可用。', remainingMs: 0 }]);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ code: 'server', message: '模型服务暂时不可用。', httpStatus: status, diagnostic: { httpStatus: status, httpError: true } });
  expect(entries[0].diagnostic?.retry).toStrictEqual({
    extended: false, eligible: true, scheduled: true, issued: true, recovered: true, attempt: 1, max: 1, waitMs: 0,
  });
});

it.each([false, true])('HTTP 200 的错误对象在扩展重试为 %s 时的诊断和请求数', async extended => {
  const { at, outcome, entries } = await sendThroughRetry([errorBody(200, 'rate_limit_exceeded'), ok()], extended);
  expect(at).toStrictEqual(extended ? [0, 3_000] : [0]);
  expect(outcome).toStrictEqual(extended ? { text: completedText } : { code: 'rejected', fieldPath: undefined });
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ code: 'rejected', diagnostic: {
    httpStatus: 200, httpError: false, errorInBody: true, upstreamClass: 'rate_limit', upstreamCode: 'rate_limit_exceeded',
  } });
  expect(entries[0].diagnostic?.retry).toStrictEqual(extended
    ? { extended: true, attempt: 1, max: 3, eligible: true, scheduled: true, issued: true, recovered: true, waitMs: 3_000 }
    : { extended: false, attempt: 1, max: 1, eligible: false, scheduled: false, stop: 'disabled' });
});

it.each([false, true])('HTTP 401 在扩展重试为 %s 时均只发送一次', async extended => {
  const { at, outcome, entries, notices } = await sendThroughRetry([errorBody(401, 'invalid_api_key')], extended);
  expect(at).toStrictEqual([0]);
  expect(notices).toStrictEqual([]);
  expect(outcome).toStrictEqual({ code: 'authorization', fieldPath: undefined });
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ code: 'authorization', httpStatus: 401, message: '服务返回授权错误，请核对密钥及账户权限。' });
  expect(entries[0].diagnostic?.retry).toStrictEqual({
    extended, attempt: 1, max: extended ? 3 : 1, eligible: false, scheduled: false, stop: 'program',
  });
});

it('扩展重试退避 3/6/12 秒并在第 4 个 HTTP 失败时耗尽预算', async () => {
  const { at, failures, entries, notices, outcome } = await sendThroughRetry([500, 502, 503, 504].map(server), true);
  expect(at).toStrictEqual([0, 3_000, 9_000, 21_000]);
  expect(outcome).toStrictEqual({ code: 'server', fieldPath: undefined });
  expect(failures.map(error => error.status)).toStrictEqual([500, 502, 503, 504]);
  expect(notices.filter((notice, i) => notice.count !== notices[i - 1]?.count).map(notice => notice.remainingMs))
    .toStrictEqual([3_000, 6_000, 12_000]);
  expect(entries.map(entry => entry.diagnostic?.retry)).toStrictEqual([
    ...[3_000, 6_000, 12_000].map((waitMs, i) => ({ extended: true, eligible: true, scheduled: true, issued: true, attempt: i + 1, max: 3, waitMs })),
    { extended: true, eligible: true, scheduled: false, attempt: 4, max: 3, stop: 'budget' },
  ]);
});

it.each([8, 120])('临时 429 按 Retry-After 的 %i 秒等待并恢复', async seconds => {
  const { at, entries, outcome } = await sendThroughRetry([errorBody(429, 'rate_limit_exceeded', seconds), ok()], true);
  expect(at).toStrictEqual([0, seconds * 1_000]);
  expect(outcome).toStrictEqual({ text: completedText });
  expect(entries[0].diagnostic?.retry).toStrictEqual({
    extended: true, attempt: 1, max: 3, eligible: true, scheduled: true, issued: true, recovered: true, waitMs: seconds * 1_000,
  });
});

it.each([
  { code: 'insufficient_quota', stop: 'quota', eligible: false, fieldPath: undefined, upstream: 'quota' },
  { code: 'rate_limit_exceeded', stop: 'retry_after', eligible: true, fieldPath: 'channel.retry_after', upstream: 'rate_limit' },
])('$code 带 121 秒等候时只发一次并报告 $stop', async item => {
  const { at, entries, outcome, notices } = await sendThroughRetry([errorBody(429, item.code, 121)], true);
  expect(at).toStrictEqual([0]);
  expect(notices).toStrictEqual([]);
  expect(outcome).toStrictEqual({ code: 'rate_limit', fieldPath: item.fieldPath });
  expect(entries[0].diagnostic).toMatchObject({ httpStatus: 429, httpError: true, upstreamClass: item.upstream });
  expect(entries[0].diagnostic?.retry).toStrictEqual({
    extended: true, attempt: 1, max: 3, eligible: item.eligible, scheduled: false, stop: item.stop,
  });
});

it('真实请求失败后等待中取消，已计划的重试仍未发出 HTTP', async () => {
  const { at, outcome, entries, notices } = await sendThroughRetry([server(503)], true, true);
  expect(at).toStrictEqual([0]);
  expect(outcome).toStrictEqual({ code: 'cancelled', fieldPath: undefined });
  expect(notices).toStrictEqual([{ count: 1, max: 3, reason: '模型服务暂时不可用。', remainingMs: 3_000 }]);
  expect(entries[0].diagnostic?.retry).toStrictEqual({
    extended: true, attempt: 1, max: 3, eligible: true, scheduled: true, issued: false, waitMs: 3_000,
  });
  expect(failureDiagnosticSummary(entries[0].diagnostic!)).toContain('已计划自动重试，下一次尝试尚未开始');
});
