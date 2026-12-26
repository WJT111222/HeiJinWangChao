import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AiError, configError } from '../services/ai/errors';
import { feedbackPath, feedbackSubmissionSchema } from '../services/feedback/contract';
import {
  incidentFromLog, incidentFromError, incidentKey, incidentSummary, previewIncidents, submitIncidents,
  type Incident,
} from '../services/feedback/incidents';
import {
  queueAutomaticReport, readDiagnosticSettings, startAutomaticReports, subscribeDiagnosticSettings, updateDiagnosticSettings,
} from '../services/feedback/automatic';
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

it('主线的模型分配诊断留在本机和手动反馈，不自动继承字段路径或设置元数据', () => {
  const entry = runtimeLogEvent(1, 'workflow', 'failed',
    configError('model_missing', 'routes.world.modelId', { stage: 'world', source: 'world', mode: 'independent' }));
  expect(entry).toMatchObject({ configRule: 'model_missing', configStage: 'world', fieldPath: 'routes.world.modelId' });
  const incident = incidentFromLog(entry)!;
  const feedback = previewIncidents([incident]);
  expect(JSON.parse(JSON.stringify(feedback.errors))).toEqual([
    { ref: 1, time: entry.timestamp, stage: 'workflow', code: 'configuration', classification: 'configuration' },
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
    version: expect.any(String), build: expect.any(String), errors: [{ ...item(), ref: 1 }, { ...item(30), ref: 2 }] });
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
  expect(payload().feedback.errors).toEqual([{ ...error, count: 3, firstAt: time(), time: time(30), ref: 1 }]);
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
