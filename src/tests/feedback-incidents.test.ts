import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AiError, configError } from '../services/ai/errors';
import { attachFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { prepareErrorPayload } from '../services/feedback/report';
import { logSummary } from '../assistant/diagnostics/records';
import { feedbackPath, feedbackSubmissionSchema } from '../services/feedback/contract';
import {
  incidentFromLog, incidentFromError, incidentKey, incidentSummary, previewIncidents, submitIncidents,
  type Incident,
} from '../services/feedback/incidents';
import {
  acceptAutomaticScope, queueAutomaticReport, readDiagnosticSettings, startAutomaticReports, subscribeDiagnosticSettings, updateDiagnosticSettings,
} from '../services/feedback/automatic';
import { linkModelFeedback } from '../services/feedback/report';
import { advanceOutbox } from '../services/feedback/outbox';
import { FeedbackRequestError } from '../services/feedback/transport';
import { request } from '../services/storage/idb';
import { runtimeLogEvent, type RuntimeLogEntry } from '../ui/game/runtimeLog';

const receipt = crypto.randomUUID();
const send = vi.fn<typeof fetch>();
const values = new Map<string, string>();
const network = { onLine: true };
let stop: () => void;
const now = Date.UTC(2026, 11, 25, 5);
const time = (n = 0) => new Date(now + n).toISOString();
const item = (n = 0): Incident => ({ stage: 'variables', time: time(n), code: 'time_data', classification: 'model' });
const grant = () => values.get('heijin.feedback.assistance.v1.automatic')!;
const payload = (i = 0) => JSON.parse(String(send.mock.calls[i][1]?.body));
const secret = 'private_marker_never_send';

beforeEach(() => {
  values.clear();
  network.onLine = true;
  send.mockReset().mockImplementation(async () => Response.json({ id: receipt }, { status: 201 }));
  vi.stubGlobal('fetch', send);
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  vi.stubGlobal('navigator', network);
  vi.stubGlobal('window', new EventTarget());
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(now);
  stop = startAutomaticReports();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function stored(key = grant()) {
  const db = await request(indexedDB.open('heijin.feedback-outbox', 1));
  try { return await request(db.transaction('queue').objectStore('queue').get(key)); }
  finally { db.close(); }
}

it('按阶段和有限错误码分类，不拷贝原始错误、命令、响应样本、提示词、身份或本地标识', () => {
  const log: RuntimeLogEntry = {
    ...runtimeLogEvent(1, 'variables', 'failed'), code: 'data_integrity', message: secret, timestamp: time(),
    domainRule: 'scene_location', variableStep: 'simulation', scope: { saveRef: secret, turnRef: secret },
    relatedNpcId: secret, fieldPath: secret, commandType: secret,
    diagnostic: { version: 'V1.5.0', protocol: 'gemini', httpStatus: 200, model: secret, upstreamError: { sample: secret } },
  };
  const projected = incidentFromLog(log)!;
  expect(projected).toEqual({ stage: 'variables', time: time(), code: 'data_integrity', classification: 'model',
    protocol: 'gemini', httpStatus: 200, domainRule: 'scene_location', variableStep: 'simulation' });
  expect(incidentSummary(projected)).toContain('主角与现场 · 模型输出异常 · data_integrity · HTTP 200');
  expect(incidentKey(projected)).toBe(incidentKey({ ...projected, time: time(42) }));
  expect(incidentKey(projected)).not.toBe(incidentKey({ ...projected, variableStep: 'commit' }));
  const unknown = incidentFromLog({ ...log, code: secret, domainRule: secret as never, httpStatus: 999 })!;
  expect(unknown).toMatchObject({ code: 'unknown', classification: 'program' });
  expect(unknown.httpStatus).toBeUndefined();
  expect(JSON.stringify(previewIncidents([projected, unknown]))).not.toContain(secret);
  expect(incidentFromLog({ ...log, kind: 'cancelled' })).toBeUndefined();
  expect(incidentFromLog({ ...log, diagnostic: { version: 'V1.5.0', retry: {
    recovered: true, attempt: 1, max: 1, extended: false, eligible: true, scheduled: true,
  } } })).toBeUndefined();
  for (const stage of ['story', 'entities', 'world', 'commit', 'workflow', 'memory'] as const)
    expect(incidentFromLog({ ...log, stage })?.stage).toBe(stage);
});

it('开局时间在运行日志、浮生、手动反馈和自动队列中保留相同原因，隔离响应和其它诊断', async () => {
  const error = new AiError('time_data', undefined, { domainRule: 'opening_time_unavailable', variableStep: 'simulation' });
  const openingTime = { pending: true, useVariableStage: true, useWorldStage: true, reason: 'opening_offset',
    clockSource: 'variables', clockCount: 2, storyTimeAvailable: true, savedTimeZone: 'America/Los_Angeles',
    expectedOffset: '-07:00', receivedOffset: '-08:00' } as const;
  attachFailureDiagnostic(error, { protocol: 'deepseek', httpStatus: 200, openingTime, upstreamError: { sample: secret } });
  const entry = runtimeLogEvent(1, 'variables', 'failed', error);
  expect(entry.message).toMatch(/主角与现场.*UTC-07:00.*UTC-08:00/);
  expect(logSummary({ entry, current: true, id: undefined, turn: 1 }).openingTime).toEqual(openingTime);
  const incident = incidentFromLog(entry)!;
  expect(incidentSummary(incident)).toContain('opening_offset');
  const manual = prepareErrorPayload([entry], [], { content: false, reasoning: false })('');
  await submitIncidents([incident]);
  for (const report of [manual, payload().feedback]) {
    expect(report.errors[0]).toMatchObject({ code: 'time_data', classification: 'conflict', protocol: 'deepseek',
      httpStatus: 200, diagnostic: { openingTime } });
    expect(JSON.stringify(report)).not.toContain(secret);
    expect(report).not.toHaveProperty('attachments');
  }
  const key = crypto.randomUUID();
  await advanceOutbox(key, false, incident);
  await advanceOutbox(key, false, incidentFromLog({ ...entry, diagnostic: { ...entry.diagnostic!,
    openingTime: { ...openingTime, reason: 'opening_reversed' } } }));
  expect(await stored(key)).toHaveLength(2);
  expect(JSON.stringify(await stored(key))).not.toContain(secret);
  expect(incidentFromLog({ ...entry, diagnostic: undefined })?.classification).toBe('unknown');
  expect(incidentFromLog({ ...entry, diagnostic: undefined, domainRule: undefined })?.classification).toBe('unknown');
});

it('正文请求前的地理错误不提示已保留正文，也不归因于模型', () => {
  const error = new AiError('time_data', undefined, { domainRule: 'opening_time_unavailable', variableStep: 'context' });
  const openingTime = { pending: true, useVariableStage: true, useWorldStage: true, reason: 'opening_geography',
    clockSource: 'none', clockCount: 0 } as const;
  attachFailureDiagnostic(error, { openingTime });
  const entry = runtimeLogEvent(1, 'story', 'failed', error);
  expect(entry.message).toContain('开局城市与存档中的地理信息不一致');
  expect(entry.message).not.toMatch(/正文已保留|重试主角与现场|模型/);
  expect(incidentFromLog(entry)).toMatchObject({ stage: 'story', classification: 'save', diagnostic: { openingTime } });
});

it.each([
  ['opening_calendar', 'model'], ['opening_zone_missing', 'save'], ['opening_geography', 'save'],
  ['opening_zone_unsupported', 'environment'], ['opening_clock_conflict', 'conflict'], ['opening_start_conflict', 'conflict'],
  ['opening_candidate', 'program'], ['opening_unknown', 'unknown'], ['opening_legacy', 'save'],
] as const)('开局时间按 %s 归因，拒绝伪造时区', (reason, classification) => {
  const log: RuntimeLogEntry = { ...runtimeLogEvent(1, 'variables', 'failed'), code: 'time_data',
    domainRule: 'opening_time_unavailable', diagnostic: { version: 'V1.5.0', openingTime: {
      pending: true, useVariableStage: true, useWorldStage: true, clockSource: 'none', reason,
    } } };
  expect(incidentFromLog(log)?.classification).toBe(classification);
  expect(prepareErrorPayload([log], [], { content: false, reasoning: false })('').errors[0].classification).toBe(classification);
  log.diagnostic!.openingTime!.savedTimeZone = 'Private/Identifier';
  expect(incidentFromLog(log)?.diagnostic).toBeUndefined();
});

it('主线的模型分配诊断留在本机和手动反馈，不自动继承字段路径或设置元数据', () => {
  const entry = runtimeLogEvent(1, 'workflow', 'failed',
    configError('model_missing', 'routes.world.modelId', { stage: 'world', source: 'world', mode: 'independent' }));
  expect(entry).toMatchObject({ configRule: 'model_missing', configStage: 'world', fieldPath: 'routes.world.modelId' });
  const incident = incidentFromLog(entry)!;
  const feedback = previewIncidents([incident]);
  expect(JSON.parse(JSON.stringify(feedback.errors))).toEqual([
    { ref: 1, time: entry.timestamp, stage: 'workflow', code: 'configuration', classification: 'configuration', attachmentStatus: 'unavailable' },
  ]);
  for (const source of ['automatic', 'assistant']) {
    const submission = { submissionId: receipt, feedback: { ...feedback, source } };
    expect(feedbackSubmissionSchema.safeParse(submission).success).toBe(true);
    const errors = [{ ...feedback.errors[0], configRule: entry.configRule, configStage: entry.configStage, fieldPath: entry.fieldPath }];
    expect(feedbackSubmissionSchema.safeParse({ ...submission, feedback: { ...submission.feedback, errors } }).success).toBe(false);
  }
});

it('识别助手自身及存档异常，不将取消或反馈失败递归上报', () => {
  expect(incidentFromError('assistant', new AiError('timeout', 504))).toMatchObject({ classification: 'channel', httpStatus: 504 });
  expect(incidentFromError('assistant', new AiError('credentials'))?.classification).toBe('configuration');
  expect(incidentFromError('assistant', { code: 'tool_failed', message: secret })).toEqual({
    time: time(), stage: 'assistant', code: 'tool_failed', classification: 'program',
  });
  expect(incidentFromError('storage', new Error(secret))?.classification).toBe('program');
  for (const e of [new DOMException(secret, 'AbortError'), new AiError('cancelled'), new FeedbackRequestError(true)])
    expect(incidentFromError('assistant', e)).toBeUndefined();
});

it('委托提交按时间排序、无附件，网络失败和无效回执不产生成功结果，重发复用提交编号', async () => {
  send.mockRejectedValueOnce(new Error(secret)).mockResolvedValueOnce(Response.json({ id: secret }));
  const events = [item(30), item()];
  for (let i = 0; i < 2; i++) await expect(submitIncidents(events)).rejects.toThrow('暂时无法提交');
  await expect(submitIncidents([...events].reverse())).resolves.toEqual({ id: receipt });
  expect(send.mock.calls.map(([path]) => path)).toEqual([feedbackPath, feedbackPath, feedbackPath]);
  expect(new Set(send.mock.calls.map(([, options]) => options?.body)).size).toBe(1);
  expect(send.mock.calls[0][1]).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error' });
  expect(payload().feedback).toEqual({ kind: 'error', source: 'assistant', browser: 'other', device: 'other',
    version: expect.any(String), build: expect.any(String), errors: [{ ...item(), ref: 1, attachmentStatus: 'unavailable' }, { ...item(30), ref: 2, attachmentStatus: 'unavailable' }] });
  expect(feedbackSubmissionSchema.safeParse(payload()).success).toBe(true);
  await expect(submitIncidents([Object.assign(item(), { model: secret })])).rejects.toThrow('安全提交');
  await expect(submitIncidents([item()], { signal: AbortSignal.abort() })).rejects.toThrow('已取消');
  expect(send).toHaveBeenCalledTimes(3);
});

it('自动与深度分析默认关闭，读取设置无副作用，三个开关和跨页订阅独立', async () => {
  expect(readDiagnosticSettings()).toEqual({ reminders: true, deepAnalysis: false, automatic: false });
  expect(readDiagnosticSettings()).toBe(readDiagnosticSettings());
  queueAutomaticReport(item());
  expect(values.size).toBe(0);
  expect(await indexedDB.databases()).toEqual([]);
  const listener = vi.fn();
  const unsubscribe = subscribeDiagnosticSettings(listener);
  expect(updateDiagnosticSettings({ reminders: false, deepAnalysis: true })).toBe(true);
  expect(readDiagnosticSettings()).toEqual({ reminders: false, deepAnalysis: true, automatic: false });
  values.clear();
  window.dispatchEvent(Object.assign(new Event('storage'), { key: null }));
  expect(listener).toHaveBeenCalledTimes(2);
  expect(readDiagnosticSettings()).toEqual({ reminders: true, deepAnalysis: false, automatic: false });
  unsubscribe();
  expect(send).not.toHaveBeenCalled();
});

const channel = (n: number): Incident => ({ stage: 'story', code: 'network', classification: 'channel', time: time(n) });

function linked(n: number, text: string, truncated = false) {
  const entry = { ...runtimeLogEvent(1, 'variables', 'failed'), code: 'time_data', timestamp: time(n) };
  linkModelFeedback(entry, { text, truncated });
  return incidentFromLog(entry)!;
}

it('旧授权与离线重试不扩大范围，用户确认后只有新故障可附带原文', async () => {
  const legacy = crypto.randomUUID();
  values.set('heijin.feedback.assistance.v1.automatic', legacy);
  window.dispatchEvent(new Event('pageshow'));
  expect(readDiagnosticSettings()).toMatchObject({ automatic: true, legacyGrant: legacy });
  updateDiagnosticSettings({ reminders: false, automatic: true });
  expect(readDiagnosticSettings().legacyGrant).toBe(legacy);
  network.onLine = false;
  queueAutomaticReport(linked(0, '旧版未同意'));
  await vi.waitFor(async () => expect(await stored()).toHaveLength(1));
  const original = (await stored())[0].submission;
  expect(original.feedback.errors).toEqual([{ ...item(), classification: 'unknown', variableStep: 'context', ref: 1 }]);
  expect(original.feedback.attachments).toBeUndefined();
  expect(acceptAutomaticScope(legacy)).toBe(true);
  expect(readDiagnosticSettings().legacyGrant).toBeUndefined();
  expect((await stored())[0].submission).toEqual(original);
  await vi.advanceTimersByTimeAsync(2_000);
  network.onLine = true;
  window.dispatchEvent(new Event('online'));
  await vi.waitFor(async () => expect((await stored())[0].closed).toBe(true));
  expect(payload()).toEqual(original);
  await vi.advanceTimersByTimeAsync(31 * 60_000);
  queueAutomaticReport(linked(100, '新版可提交'));
  await vi.waitFor(async () => expect((await stored())[0].closed).toBe(false));
  await vi.advanceTimersByTimeAsync(2_000);
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(payload(1).feedback.attachments).toEqual([{ errorRef: 1, content: '新版可提交' }]);
  updateDiagnosticSettings({ automatic: false });
  expect(acceptAutomaticScope(legacy)).toBe(false);
  expect(readDiagnosticSettings().automatic).toBe(false);
});

it('首次授权中断、旧范围确认失效时不会开启上报或替另一份授权附带原文', () => {
  const write = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    if (key.endsWith('.automatic')) throw new Error('quota');
    values.set(key, value);
  });
  try {
    expect(updateDiagnosticSettings({ automatic: true })).toBe(false);
    expect(readDiagnosticSettings().automatic).toBe(false);
    const legacy = crypto.randomUUID();
    values.set('heijin.feedback.assistance.v1.automatic', legacy);
    expect(readDiagnosticSettings().legacyGrant).toBe(legacy);
    values.set('heijin.feedback.assistance.v1.automatic', crypto.randomUUID());
    expect(acceptAutomaticScope(legacy)).toBe(false);
    expect(readDiagnosticSettings().legacyGrant).toBe(grant());
  } finally { write.mockRestore(); }
});

it('首个可用样本先脱敏再入队，乱序聚合与重试冻结同一故障和时间，冷却不留原文', async () => {
  network.onLine = false;
  let sentAt = 0;
  send.mockImplementationOnce(async () => {
    sentAt = Date.now();
    return Response.json({ id: '非有效回执' });
  });
  updateDiagnosticSettings({ automatic: true });
  queueAutomaticReport({ ...item(10), variableStep: 'context' });
  await vi.waitFor(async () => expect(await stored()).toHaveLength(1));
  queueAutomaticReport(linked(5, '错误命令\nAuthorization: Bearer FAKE_KEY\nCookie: fake_cookie', true));
  await vi.waitFor(async () => expect((await stored())[0].submission.feedback.attachments).toHaveLength(1));
  queueAutomaticReport(linked(20, '不应替换原样本'));
  queueAutomaticReport(linked(5, '重复记录'));
  await vi.waitFor(async () => expect((await stored())[0].submission.feedback.errors[0].count).toBe(3));
  const [queued] = await stored();
  const expected = queued.submission;
  expect(expected.feedback.errors).toEqual([{ ...item(20), variableStep: 'context', ref: 1, firstAt: time(5), count: 3,
    attachmentTime: time(5), attachmentStatus: 'truncated' }]);
  expect(expected.feedback.attachments).toEqual([{ errorRef: 1, content: expect.stringContaining('错误命令'), truncated: true }]);
  expect(JSON.stringify(queued)).not.toMatch(/FAKE_KEY|fake_cookie|不应替换|重复记录/);
  await vi.advanceTimersByTimeAsync(2_000);
  network.onLine = true;
  window.dispatchEvent(new Event('online'));
  await vi.waitFor(async () => expect((await stored())[0].due).toBe(sentAt + 60_000));
  queueAutomaticReport(linked(25, '重试中不可改写'));
  await vi.advanceTimersByTimeAsync(60_000);
  await vi.waitFor(async () => expect((await stored())[0].closed).toBe(true));
  expect(send).toHaveBeenCalledTimes(2);
  expect(payload()).toEqual(expected);
  expect(payload(1)).toEqual(expected);
  expect(JSON.stringify(await stored())).not.toContain('错误命令');
});

it.each([
  ['AAB', 2], ['ABA', 2], ['ABC', 3], ['ABCB', 3], ['CBABCA', 3], ['CACBAC', 3],
] as const)('离线跨页重入 %s 仅累计 %i 次，不能提前触发渠道上报', async (order, expected) => {
  const key = crypto.randomUUID();
  for (const letter of order) {
    // Each call opens a fresh database connection. No page-local object survives.
    await advanceOutbox(key, false, channel('ABC'.indexOf(letter)));
  }
  const [task] = await stored(key);
  const error = { ref: 1, ...channel(expected - 1), count: expected, firstAt: time() };
  expect(task.submission.feedback.errors).toEqual([error]);
  vi.setSystemTime(now + 3_000);
  const { submission } = await advanceOutbox(key, true);
  if (expected < 3) expect(submission).toBeUndefined();
  else expect(submission).toEqual(task.submission);
  expect(send).not.toHaveBeenCalled();
});

it('并发标签页重复上报一条同毫秒记录只计一次，留存期满后可重新累计', async () => {
  const key = crypto.randomUUID();
  await Promise.all([channel(0), channel(0), { ...channel(0), time: time().replace('.000Z', 'Z') }]
    .map(event => advanceOutbox(key, false, event)));
  const [before] = await stored(key);
  expect(before.submission.feedback.errors).toEqual([{ ref: 1, ...channel(0) }]);
  vi.setSystemTime(now + 24 * 60 * 60_000);
  await advanceOutbox(key, true, channel(0));
  const [after] = await stored(key);
  expect(after.submission.submissionId).not.toBe(before.submission.submissionId);
  expect(after.submission.feedback.errors).toEqual([{ ref: 1, ...channel(0) }]);
});

it('达到渠道阈值前重复的中间故障不计数，发送时仅带首末时间与次数', async () => {
  network.onLine = false;
  updateDiagnosticSettings({ automatic: true });
  for (const i of [0, 2, 1, 1]) queueAutomaticReport(channel(i));
  await vi.waitFor(async () => expect((await stored())[0].submission.feedback.errors[0].count).toBe(3));
  await vi.advanceTimersByTimeAsync(3_000);
  expect(send).not.toHaveBeenCalled();
  network.onLine = true;
  window.dispatchEvent(new Event('online'));
  await vi.waitFor(async () => expect((await stored())[0].closed).toBe(true));
  expect(send).toHaveBeenCalledTimes(1);
  expect(payload().feedback.errors).toEqual([{ ref: 1, ...channel(2), count: 3, firstAt: time(), attachmentStatus: 'unavailable' }]);
  expect(feedbackSubmissionSchema.safeParse(payload()).success).toBe(true);
  expect(JSON.stringify(payload())).not.toContain(time(1));
  expect(JSON.stringify(await stored())).not.toContain(String(now + 1));
});

it('单次捕获不能带入旧聚合数，索引满后不驱逐旧时间戳，不改变已冻结的重试载荷', async () => {
  const key = crypto.randomUUID();
  await advanceOutbox(key, false, { ...channel(0), firstAt: time(-1), count: 3 });
  const [task] = await stored(key);
  expect(task.submission.feedback.errors).toEqual([{ ...channel(0), ref: 1 }]);
  // Seed the penultimate slot to exercise the bound without a thousand IDB round trips.
  task.timestamps = Array.from({ length: 1023 }, (_, i) => now + i);
  Object.assign(task.submission.feedback.errors[0], { count: 1023, firstAt: time(), time: time(1022) });
  const db = await request(indexedDB.open('heijin.feedback-outbox', 1));
  try { await request(db.transaction('queue', 'readwrite').objectStore('queue').put([task], key)); }
  finally { db.close(); }
  for (const n of [1023, 1024, 0, 1]) await advanceOutbox(key, false, channel(n));
  const [bounded] = await stored(key);
  expect(bounded.timestamps).toHaveLength(1024);
  expect(bounded.timestamps).toContain(now);
  expect(bounded.submission.feedback.errors).toEqual([{ ...channel(1023), ref: 1, firstAt: time(), count: 1024 }]);
  vi.setSystemTime(now + 2_000);
  const { submission } = await advanceOutbox(key, true);
  expect(submission).toEqual(bounded.submission);
  expect((await stored(key))[0].timestamps).toBeUndefined();
  vi.setSystemTime(now + 33_000);
  expect((await advanceOutbox(key, true, channel(1024))).submission).toEqual(submission);
});

it('旧待发记录根据首末时间识别重复，新增唯一记录后沿用旧编号', async () => {
  const key = crypto.randomUUID();
  const feedback = previewIncidents([{ ...channel(1), firstAt: time(), count: 2 }]);
  delete feedback.errors[0].attachmentStatus;
  feedback.source = 'automatic';
  const old = { submission: { submissionId: crypto.randomUUID(), feedback },
    attempts: 0, due: now, closed: false, expires: now + 60_000 };
  await advanceOutbox(key, false);
  const db = await request(indexedDB.open('heijin.feedback-outbox', 1));
  try { await request(db.transaction('queue', 'readwrite').objectStore('queue').put([old], key)); }
  finally { db.close(); }
  expect((await advanceOutbox(key, true, channel(0))).submission).toBeUndefined();
  const result = await advanceOutbox(key, true, channel(2));
  expect(result.submission).toMatchObject({ submissionId: old.submission.submissionId,
    feedback: { errors: [{ ...channel(2), firstAt: time(), count: 3 }] } });
});

it('另一页撤销自动授权后清理离线记录，重进和联网均不会发送旧任务', async () => {
  network.onLine = false;
  updateDiagnosticSettings({ automatic: true });
  const key = grant();
  queueAutomaticReport(item());
  await vi.waitFor(async () => expect(await stored(key)).toHaveLength(1));
  values.clear();
  window.dispatchEvent(Object.assign(new Event('storage'), { key: null }));
  expect(readDiagnosticSettings().automatic).toBe(false);
  await vi.waitFor(async () => expect(await stored(key)).toBeUndefined());
  updateDiagnosticSettings({ automatic: true });
  expect(grant()).not.toEqual(key);
  network.onLine = true;
  window.dispatchEvent(new Event('pageshow'));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(send).not.toHaveBeenCalled();
});

it('两个连接同时写入、领取及重进，合并相同时间戳，租约后保留完全一致的发送内容且冷却', async () => {
  const key = crypto.randomUUID();
  await Promise.all([advanceOutbox(key, true, item()), advanceOutbox(key, true, item()), advanceOutbox(key, true, item(20))]);
  vi.setSystemTime(now + 2_000);
  const contenders = await Promise.all([advanceOutbox(key, true), advanceOutbox(key, true)]);
  const claims = contenders.flatMap(result => result.submission ?? []);
  expect(claims).toHaveLength(1);
  const submission = claims[0];
  expect(submission.feedback).toMatchObject({ source: 'automatic', errors: [{ ...item(20), count: 2, firstAt: time() }] });
  vi.setSystemTime(now + 35_000);
  expect((await advanceOutbox(key, true, item(50))).submission).toEqual(submission);
  const done = await advanceOutbox(key, true, { submissionId: submission.submissionId, retry: false });
  expect(done.wake).toBeUndefined();
  expect((await advanceOutbox(key, true, item(35_000))).wake).toBeUndefined();
  vi.setSystemTime(now + 31 * 60_000);
  expect((await advanceOutbox(key, true, item(31 * 60_000))).wake).toBeGreaterThan(Date.now());
});

it('离线积压的脱敏报告联网后独立送达，禁用再开启不复活旧队列', async () => {
  network.onLine = false;
  updateDiagnosticSettings({ automatic: true });
  const key = grant();
  queueAutomaticReport(incidentFromError('assistant', { code: 'tool_failed', prompt: secret, message: secret })!);
  await vi.waitFor(async () => expect(await stored()).toHaveLength(1));
  expect(JSON.stringify(await stored())).not.toContain(secret);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(send).not.toHaveBeenCalled();
  updateDiagnosticSettings({ automatic: false });
  await vi.waitFor(async () => expect(await stored(key)).toBeUndefined());
  updateDiagnosticSettings({ automatic: true });
  expect(grant()).not.toEqual(key);
  queueAutomaticReport(item());
  await vi.waitFor(async () => expect(await stored()).toHaveLength(1));
  await vi.advanceTimersByTimeAsync(5_000);
  network.onLine = true;
  window.dispatchEvent(new Event('online'));
  await vi.waitFor(async () => expect((await stored())[0].closed).toBe(true));
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0]).toBe(feedbackPath);
  expect(payload().feedback).toMatchObject({ source: 'automatic', errors: [{ ...item(), ref: 1 }] });
  expect(JSON.stringify(payload())).not.toContain(secret);
});

it('自动提交仅在短暂网络或服务错误时有限重试，三次均复用请求 ID，不会自我触发', async () => {
  send.mockRejectedValueOnce(new TypeError(secret)).mockResolvedValueOnce(new Response(secret, { status: 503 }))
    .mockRejectedValueOnce(new TypeError(secret));
  updateDiagnosticSettings({ automatic: true });
  queueAutomaticReport(item());
  await vi.waitFor(async () => expect(await stored()).toHaveLength(1));
  for (const [i, delay] of [2_000, 60_000, 300_000].entries()) {
    await vi.advanceTimersByTimeAsync(delay);
    await vi.waitFor(async () => {
      expect(send).toHaveBeenCalledTimes(i + 1);
      const [task] = await stored();
      if (i < 2) expect(task.due).toBeGreaterThan(Date.now() + 30_000);
      else expect(task.closed).toBe(true);
    });
  }
  await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
  expect(send).toHaveBeenCalledTimes(3);
  expect(new Set(send.mock.calls.map(([, options]) => options?.body)).size).toBe(1);
  expect(JSON.stringify(await stored())).not.toContain(secret);
});

it('上游短暂失败不刷屏，三次合并上报，后台拒绝时不重试', async () => {
  send.mockResolvedValueOnce(new Response(secret, { status: 400 }));
  updateDiagnosticSettings({ automatic: true });
  const error = incidentFromError('assistant', new AiError('server', 503))!;
  queueAutomaticReport(error);
  queueAutomaticReport({ ...error, time: time(10) });
  await vi.waitFor(async () => expect((await stored())[0].submission.feedback.errors[0].count).toBe(2));
  await vi.advanceTimersByTimeAsync(3_000);
  expect(send).not.toHaveBeenCalled();
  queueAutomaticReport({ ...error, time: time(30) });
  await vi.waitFor(async () => expect((await stored())[0].closed).toBe(true));
  expect(payload().feedback.errors).toEqual([{ ...error, count: 3, firstAt: time(), time: time(30), ref: 1, attachmentStatus: 'unavailable' }]);
  await vi.advanceTimersByTimeAsync(360_000);
  expect(send).toHaveBeenCalledTimes(1);
});

it('关闭自动上报会中止在途发送，取消未发送队列，修改其他设置不会恢复旧授权', async () => {
  send.mockImplementationOnce((_, init) => new Promise<Response>((_, reject) => {
    init!.signal!.addEventListener('abort', () => reject(new DOMException('取消', 'AbortError')), { once: true });
  }));
  updateDiagnosticSettings({ automatic: true });
  const key = grant();
  queueAutomaticReport(item());
  await vi.waitFor(async () => expect(await stored()).toHaveLength(1));
  await vi.advanceTimersByTimeAsync(2_000);
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  queueAutomaticReport(incidentFromError('storage', { code: 'storage' })!);
  updateDiagnosticSettings({ automatic: false });
  updateDiagnosticSettings({ reminders: false, deepAnalysis: true });
  expect(readDiagnosticSettings()).toEqual({ reminders: false, deepAnalysis: true, automatic: false });
  expect(send.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await vi.waitFor(async () => expect(await stored(key)).toBeUndefined());
  await vi.advanceTimersByTimeAsync(360_000);
  expect(send).toHaveBeenCalledTimes(1);
});

it('重进时重新校验白名单，损坏队列或混入手动附件的记录均不可自动发送', async () => {
  const key = crypto.randomUUID();
  await advanceOutbox(key, false, item());
  const [task] = await stored(key);
  const db = await request(indexedDB.open('heijin.feedback-outbox', 1));
  const { feedback } = task.submission;
  const altered = [
    { ...feedback, source: 'manual' },
    { ...feedback, attachments: [{ errorRef: 1, content: secret }] },
    { ...feedback, text: secret },
    { ...feedback, errors: [{ ...feedback.errors[0], model: secret }] },
    { ...feedback, errors: [{ ...feedback.errors[0], code: secret }] },
  ].map(value => ({ ...task, submission: { ...task.submission, feedback: value } }));
  await request(db.transaction('queue', 'readwrite').objectStore('queue').put([...altered, 'corrupt'], key));
  db.close();
  vi.setSystemTime(now + 5_000);
  expect(await advanceOutbox(key, true)).toEqual({ submission: undefined, wake: undefined });
  expect(await stored(key)).toBeUndefined();
  expect(send).not.toHaveBeenCalled();
});
