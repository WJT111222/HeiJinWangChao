import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { localFeedbackDatabase } from './fixtures/feedbackDatabase';
import { parseConfigFileTextToJson } from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../worker';
import { parsePartialEntities } from '../services/validation/partialOutputs';
import { runtimeLogEvent } from '../ui/game/runtimeLog';
import { AiError, safeAiError } from '../services/ai/errors';
import { attachFailureDiagnostic, type FailureDiagnostic } from '../services/ai/failureDiagnostic';
import { stageResponses } from '../services/ai/stageResponses';
import { incidentFromLog, submitIncidents } from '../services/feedback/incidents';
import { advanceOutbox } from '../services/feedback/outbox';
import { FeedbackCorrelation, prepareErrorPayload } from '../services/feedback/report';
import { postFeedback } from '../services/feedback/transport';
import { request } from '../services/storage/idb';
import { worldDraft, worldState } from './fixtures/world';
import type { FeedbackDatabase } from '../feedback/database';
import { feedbackOverview, feedbackPerMinute } from '../feedback/database';
import { feedbackAdminPath, feedbackAttachmentLimit, feedbackBytes, feedbackPath } from '../services/feedback/contract';
import type { FeedbackPayload } from '../services/feedback/contract';

const base = 'https://heijin.game';
const password = 'synthetic-local-test-password-only-0X7sd09T';
const admin = 'Basic ' + btoa('developer:' + password);
const runtime = { version: 'V1.0', browser: 'chrome', device: 'desktop' } as const;
const suggestion: FeedbackPayload = { ...runtime, kind: 'suggestion', category: 'experience', text: '夜间阅读体验' };
const report: FeedbackPayload = { ...runtime, kind: 'error', text: '变量错误合成报告 <script>demo()</script>', errors: [
  { ref: 1, time: '2026-11-24T03:00:00.000Z', stage: 'variables', code: 'empty', model: 'synthetic-model', protocol: 'deepseek' },
  { ref: 2, time: '2026-11-24T03:00:05.000Z', stage: 'story', code: 'invalid_json', fieldPath: 'story.json' },
], attachments: [{ errorRef: 1, content: '</pre><img src=x onerror=demo()> 正文', reasoning: '合成思考' }] };

let sqlite: DatabaseSync, db: FeedbackDatabase;
let d1BindCounts: number[];
const asset = vi.fn(async () => new Response('game assets'));
function env(overrides: Partial<Parameters<typeof worker.fetch>[1]> = {}) {
  return { FEEDBACK: db, FEEDBACK_ADMIN_PASSWORD: password, ASSETS: { fetch: asset }, ...overrides };
}
function submit(value: unknown, submissionId: string = crypto.randomUUID(), headers: Record<string, string> = {}, overrides: Parameters<typeof env>[0] = {}) {
  return worker.fetch(new Request(base + feedbackPath, {
    method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ submissionId, feedback: value }),
  }), env(overrides));
}
function adminRequest(path = feedbackAdminPath, init: RequestInit = {}, authorization = admin) {
  const headers = new Headers(init.headers);
  if (authorization) headers.set('Authorization', authorization);
  return worker.fetch(new Request(base + path, { ...init, headers }), env());
}
function action(id: string, values: Record<string, string>, origin = base) {
  return adminRequest(feedbackAdminPath + '/' + id, {
    method: 'POST', headers: { Origin: origin }, body: new URLSearchParams(values),
  });
}

beforeEach(() => {
  ({ sqlite, db, d1BindCounts } = localFeedbackDatabase());
  asset.mockClear();
});
afterEach(() => sqlite.close());

it('只接受明确 POST，将全部脱敏日志和选定附件保存，重复尝试返回同一回执', async () => {
  const nonce = crypto.randomUUID();
  const results = await Promise.all([submit(report, nonce), submit(report, nonce)]);
  expect(results.map(value => value.status).sort()).toEqual([200, 201]);
  const [first, second] = await Promise.all(results.map(value => value.json()));
  expect(second).toEqual(first);
  const stored = sqlite.prepare('SELECT * FROM feedback').all();
  expect(stored).toHaveLength(1);
  expect(JSON.parse(String(stored[0].payload))).toEqual(report);
  expect(stored[0].id).not.toBe(nonce);
  expect(stored[0].created_at).toEqual(expect.any(Number));
  expect(Object.keys(stored[0])).not.toContain('ip');
  expect((await submit(suggestion, nonce)).status).toBe(409);
  expect((await worker.fetch(new Request(base + feedbackPath), env())).status).toBe(405);
});
it('人物接触名单的整批诊断可经上报写入后台，保留阶段与规则且不含名单和原文', async () => {
  const state = worldState();
  const response = '<接触者>["private-undeclared"]</接触者><thinking>核对</thinking><说明>登记</说明><命令></命令>';
  const failure = await parsePartialEntities(response,state,worldDraft(false,'opening')).then(()=>null,e=>e);
  const entry = runtimeLogEvent(1,'entities','failed',failure);
  const payload = prepareErrorPayload([entry],[],{content:false,reasoning:false})('');
  expect((await submit(payload)).status).toBe(201);
  const stored = JSON.parse(String(sqlite.prepare('SELECT payload FROM feedback').get()?.payload));
  expect(stored.errors).toMatchObject([{stage:'entities',code:'data_integrity',variableStep:'simulation',
    domainRule:'missing_contact_declaration_target',fieldPath:'contactedNpcIds'}]);
  expect(stored.errors[0]).not.toHaveProperty('commandIndex');
  expect(stored).not.toHaveProperty('attachments');
  expect(JSON.stringify(stored)).not.toContain('private-undeclared');
});
it('拒绝未声明字段、跨源、超长和正文泄密，缺少 D1 或写入失败时返回安全错误', async () => {
  expect((await submit(suggestion, undefined, { Origin: 'https://elsewhere.test' })).status).toBe(403);
  expect((await submit(suggestion, undefined, { 'Content-Type': 'text/plain' })).status).toBe(415);
  expect((await submit({ ...suggestion, errors: report.errors })).status).toBe(400);
  expect((await submit({ ...report, errors: [{ ...report.errors[0], saveRef: 'private' }] })).status).toBe(400);
  expect((await submit({ ...report, attachments: [{ ...report.attachments![0], errorRef: 3 }] })).status).toBe(400);
  expect((await submit({ ...suggestion, text: 'Authorization: Bearer private-content' })).status).toBe(422);
  expect((await submit({ ...suggestion, text: '<GAME_CONTEXT>private</GAME_CONTEXT>' })).status).toBe(422);
  expect((await submit({ ...suggestion, text: 'b'.repeat(4001) })).status).toBe(400);
  expect((await submit({ ...suggestion, text: 'b'.repeat(feedbackBytes) })).status).toBe(413);
  expect((await submit(suggestion, undefined, { 'Content-Length': String(feedbackBytes + 1) })).status).toBe(413);
  expect((await submit(suggestion, undefined, {}, { FEEDBACK: undefined })).status).toBe(503);
  const unavailable = await submit(suggestion, undefined, {}, { FEEDBACK: { prepare() { throw new Error('private failure'); } } });
  expect(unavailable.status).toBe(503);
  expect(await unavailable.text()).not.toContain('private failure');
  expect(sqlite.prepare('SELECT * FROM feedback').all()).toHaveLength(0);
});
it('全局写入窗口不使用请求来源，达到上限时仍能恢复已有回执', async () => {
  const nonce = crypto.randomUUID();
  for (let index = 0; index < feedbackPerMinute; index++) {
    const response = await submit({ ...suggestion, text: '合成内容 ' + index }, index ? undefined : nonce,
      { 'CF-Connecting-IP': index % 2 ? '192.0.2.20' : '192.0.2.21' });
    expect(response.status).toBe(201);
  }
  const denied = await submit(suggestion);
  expect(denied.status).toBe(429);
  expect(denied.headers.get('Retry-After')).toBe('60');
  expect((await submit({ ...suggestion, text: '合成内容 0' }, nonce)).status).toBe(200);
  expect(sqlite.prepare('SELECT * FROM feedback').all()).toHaveLength(feedbackPerMinute);
});
it('后台的页面、列表、详情、读写操作均经过服务端鉴权，未配置凭证时拒绝', async () => {
  for (const path of [feedbackAdminPath, feedbackAdminPath + '/', feedbackAdminPath + '/list', feedbackAdminPath + '/123']) {
    for (const method of ['GET', 'POST']) {
      const response = await adminRequest(path, { method }, '');
      expect(response.status).toBe(401);
      expect(response.headers.get('WWW-Authenticate')).toContain('Basic');
    }
  }
  expect((await adminRequest(feedbackAdminPath, {}, 'Basic !')).status).toBe(401);
  expect((await worker.fetch(new Request(base + feedbackAdminPath), env({ FEEDBACK_ADMIN_PASSWORD: 'short' }))).status).toBe(503);
  expect(asset).not.toHaveBeenCalled();
});
it('后台搜索、筛选、统计、纯文本显示、状态、备注和删除接通真实迁移 SQL', async () => {
  const { id } = await (await submit(report)).json(), { id: second } = await (await submit(suggestion)).json();
  const overview = await (await adminRequest()).text();
  expect(overview).toContain('反馈总数');
  expect(overview).toContain('invalid_json · 1');
  expect(overview).toContain('synthetic-model · 1');
  expect(overview).toContain('变量 · 1');
  const query = (value: string) => adminRequest(feedbackAdminPath + '/list?' + value).then(result => result.text());
  expect(await query('type=experience')).toContain(second);
  for (const filter of ['type=error&code=empty&model=synthetic-model', 'q=' + encodeURIComponent('合成报告')]) {
    const list = await query(filter);
    expect(list).toContain(id);
    expect(list).not.toContain(second);
  }
  expect(await query('q=' + encodeURIComponent("' OR 1=1 --"))).not.toContain(id);
  const detail = await adminRequest(feedbackAdminPath + '/' + id);
  expect(detail.headers.get('Cache-Control')).toContain('no-store');
  expect(detail.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
  expect(detail.headers.get('X-Robots-Tag')).toContain('noindex');
  const html = await detail.text();
  expect(html).toContain('&lt;script&gt;demo()&lt;/script&gt;');
  expect(html).toContain('&lt;img src=x onerror=demo()&gt;');
  expect(html).not.toContain('<img src=x onerror=demo()>');
  expect(html).toContain('合成思考');
  expect(html).toContain('复制技术诊断');
  expect((await action(id, { action: 'update', status: 'fixed', note: '处理中' }, 'https://elsewhere.test')).status).toBe(403);
  expect((await action(id, { action: 'update', status: 'fixed', note: '合成内部备注' })).status).toBe(303);
  expect(await (await adminRequest(feedbackAdminPath + '/' + id)).text()).toContain('合成内部备注');
  expect(sqlite.prepare('SELECT status FROM feedback WHERE id = ?').get(id)?.status).toBe('fixed');
  expect((await action(id, { action: 'delete' })).status).toBe(303);
  expect((await adminRequest(feedbackAdminPath + '/' + id)).status).toBe(404);
  expect(sqlite.prepare('SELECT * FROM feedback').all()).toHaveLength(1);
});
it('两个反馈入口均保存构建版本，后台可查看和复制，旧记录仍可读取', async () => {
  const build = '0123456789abcdef0123456789abcdef01234567';
  for (const payload of [suggestion, report]) {
    const response = await submit({ ...payload, build });
    expect(response.status).toBe(201);
    const { id } = await response.json();
    const stored = sqlite.prepare('SELECT payload FROM feedback WHERE id = ?').get(id);
    expect(JSON.parse(String(stored?.payload))).toEqual({ ...payload, build });
    const detail = await adminRequest(feedbackAdminPath + '/' + id);
    expect(detail.status).toBe(200);
    const html = await detail.text();
    expect(html).toContain('<p class="muted">产品版本 V1.0 · 构建版本 <code>' + build + '</code></p>');
    expect(html).toContain('&quot;build&quot;: &quot;' + build + '&quot;');
  }

  const legacy = await submit({ ...suggestion, version: 'V1.0 Beta' });
  const { id } = await legacy.json();
  const oldDetail = await adminRequest(feedbackAdminPath + '/' + id);
  expect(oldDetail.status).toBe(200);
  const oldHtml = await oldDetail.text();
  expect(oldHtml).toContain('构建版本 <code>未记录</code>');
  expect(oldHtml).not.toContain('&quot;build&quot;');
  expect((await submit({ ...suggestion, build: 'unspecified arbitrary value' })).status).toBe(400);
});

it('反馈不可用不会影响公告、静态资产或既有 API 路由', async () => {
  const missing = env({ FEEDBACK: undefined, FEEDBACK_ADMIN_PASSWORD: undefined });
  expect((await worker.fetch(new Request(base + '/api/announcement'), missing)).status).toBe(200);
  expect(await (await worker.fetch(new Request(base + '/'), missing)).text()).toBe('game assets');
  expect((await worker.fetch(new Request(base + '/api/ai-relay'), missing)).status).toBe(400);
});

const end = Date.parse('2026-11-24T12:00:00Z');
const halfDay = 12 * 60 * 60 * 1000;
const recipient = 'maintainer@example.test';
const mail = () => vi.fn<(message: { from: string; to: string; subject: string; text: string }) => Promise<void>>()
  .mockResolvedValue(undefined);
function configured(send = mail()) {
  return env({ FEEDBACK_DIGEST_ENABLED: 'true', FEEDBACK_DIGEST_TO: recipient, FEEDBACK_EMAIL: { send } });
}
function addReceipt(payload: FeedbackPayload, time: number) {
  sqlite.prepare(`INSERT INTO feedback (id, submission_id, digest, created_at, kind, category, payload, note)
    VALUES (?, ?, 'synthetic', ?, ?, ?, ?, 'private admin note')`)
    .run(crypto.randomUUID(), crypto.randomUUID(), time, payload.kind,
      payload.kind === 'suggestion' ? payload.category : null, JSON.stringify(payload));
}
const checkpoint = () => sqlite.prepare('SELECT through_ms, lease_id FROM feedback_digest_checkpoint WHERE id = 1').get();

it('简报白名单的绑定数量固定，完整调度低于 D1 的 100 参数上限', async () => {
  addReceipt(report, end - 1);
  const send = mail();
  await worker.scheduled({ scheduledTime: end }, configured(send));
  expect(Math.max(...d1BindCounts)).toBe(12);
  expect(send).toHaveBeenCalledTimes(1);
  expect(checkpoint()).toMatchObject({ through_ms: end, lease_id: null });
});

it('反馈简报只统计开局时间枚举，排除时区、偏移和未识别文本', async () => {
  const openingTime = { reason: 'opening_offset', pending: true, clockSource: 'variables', useVariableStage: true,
    useWorldStage: true, savedTimeZone: 'America/Los_Angeles', expectedOffset: '-07:00' } as const;
  for (const reason of ['opening_offset', 'private' as never] as const)
    addReceipt({ ...report, errors: [{ ...report.errors[0], stage: 'variables', code: 'time_data',
      diagnostic: { version: 'V1.5.0', openingTime: { ...openingTime, reason } } }] }, end - 1);
  const send = mail();
  await worker.scheduled({ scheduledTime: end }, configured(send));
  const text = send.mock.calls[0][0].text;
  expect(text).toContain('opening_offset · 1 份报告 / 1 条日志');
  expect(text).not.toMatch(/private|Los_Angeles|-07:00/);
});

it('反馈简报统计疑似中转超时的停止原因', async () => {
  addReceipt({ ...report, errors: [{ ...report.errors[0], diagnostic: {
    version: '1.2.3', upstreamClass: 'relay_timeout_suspected',
    retry: { extended: true, attempt: 1, max: 3, eligible: false, scheduled: false, stop: 'relay_timeout' },
  } }] }, end - 1);
  const send = mail();
  await worker.scheduled({ scheduledTime: end }, configured(send));
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0].text).toContain('疑似中转超时，不自动重试 · 1 份报告 / 1 条日志');
});

it('记忆日志与旧报告共存，后台任务筛选和邮件只汇总安全字段', async () => {
  const requestedAt = new Date(end - 1).toISOString();
  const privateModel = 'AnonMemoryModel_PRIVATE_ONLY';
  const memory = { task: 'npc', step: 'output', reason: 'duplicate_groups', code: 'MEMORY_OUTPUT',
    requestedAt, model: privateModel, protocol: 'openai', fieldPath: 'summaries',
    expectedGroups: 2, actualGroups: 3, httpStatus: 200, build: 'development' } as const;
  const memoryReport: FeedbackPayload = { ...report, text: '玩家补充内容，只供后台查看',
    errors: [{ ...report.errors[0], model: 'different-log', ref: 1 },
      { ref: 2, stage: 'memory', time: requestedAt, code: memory.code, model: privateModel, memory }],
    attachments: [{ errorRef: 2, content: 'NPC 私密原文', reasoning: 'NPC 私密思考' }] };
  const received = await submit(memoryReport);
  expect(received.status).toBe(201);
  const { id } = await received.json();
  expect((await submit({ ...memoryReport, errors: [{ ...memoryReport.errors[1], ref: 1, memory: { ...memory, fieldPath: 'private-id' } }], attachments: undefined })).status).toBe(400);
  const legacy = await (await submit(report)).json();
  const query = (filters: string) => adminRequest(feedbackAdminPath + '/list?' + filters).then(response => response.text());
  expect(await query('stage=memory&memoryTask=npc')).toContain(id);
  expect(await query('stage=memory&memoryTask=npc')).not.toContain(legacy.id);
  expect(await query('stage=memory&memoryTask=short')).not.toContain(id);
  expect(await query('stage=memory&model=different-log')).not.toContain(id);
  const overview = await (await adminRequest()).text();
  expect(overview).toContain('记忆总结 · 1');
  expect(overview).toContain('NPC 短期 → 中期 · 1');
  const detail = await (await adminRequest(feedbackAdminPath + '/' + id)).text();
  expect(detail).toContain('NPC 短期 → 中期 · 校验总结 · NPC 认知分组重复');
  expect(detail).toContain('NPC 私密原文');

  sqlite.prepare('UPDATE feedback SET created_at = ?').run(end - halfDay - 1);
  addReceipt(memoryReport, end - 1);
  // Also validate aggregation's own allowlist, beyond service-side validation.
  addReceipt({ ...report, errors: [{ ...memoryReport.errors[1], code: 'PRIVATE_DEBUG_VALUE',
    memory: { ...memory, reason: 'private-debug-value' } }] } as unknown as FeedbackPayload, end - 1);
  const send = mail();
  await worker.scheduled({ scheduledTime: end }, configured(send));
  const text = send.mock.calls[0][0].text;
  expect(text).toContain('记忆总结 · 2 份报告 / 2 条日志');
  expect(text).toContain('NPC 短期 → 中期 · 2 份报告 / 2 条日志');
  expect(text).toContain('MEMORY_OUTPUT · 1 份报告 / 1 条日志');
  expect(text).toContain('NPC 认知分组重复 · 1 份报告 / 1 条日志');
  for (const value of [privateModel, 'NPC 私密原文', 'NPC 私密思考', '玩家补充内容', 'PRIVATE_DEBUG_VALUE', 'private-debug-value']) {
    expect(text).not.toContain(value);
  }
});

it('定时邮件统计半开区间，按报告与日志聚合，并只输出白名单字段', async () => {
  const build = '0123456789abcdef0123456789abcdef01234567';
  const secret = 'AnyPrivateTokenInAnAllowedFormat_987654321';
  const error = { ref: 1, time: new Date(end - 1).toISOString(), stage: 'story', code: 'invalid_json', model: 'gpt-5', fieldPath: 'privateFieldPath' } as const;
  addReceipt({ ...report, build, text: 'private reply text', attachments: [
    { errorRef: 1, content: 'private model output', reasoning: 'private reasoning', truncated: true },
  ], errors: [error, { ...error, ref: 2 }, { ...error, ref: 3, stage: 'world', model: secret, code: secret }] }, end - halfDay);
  addReceipt({ ...report, build, errors: [error] }, end - 1);
  for (const category of ['suggestion', 'problem', 'experience', 'other'] as const) {
    addReceipt({ ...suggestion, category, text: 'private player story' }, end - 200);
  }
  addReceipt(suggestion, end - halfDay - 1);
  addReceipt(suggestion, end);
  const before = sqlite.prepare('SELECT * FROM feedback ORDER BY id').all();
  const send = mail(), runtime = configured(send);
  await worker.scheduled({ scheduledTime: end }, runtime);
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    from: 'feedback@heijinwangchao.de5.net', to: recipient, subject: '【黑金王朝】玩家反馈简报',
  }));
  const text = send.mock.calls[0][0].text;
  for (const line of [
    '2026-11-24 08:00 至 2026-11-24 20:00', '新增反馈 6 份', '错误报告 2 份，失败日志 4 条',
    '功能建议 · 1 份', '游戏问题 · 1 份', '游玩体验 · 1 份', '其他反馈 · 1 份',
    '正文生成 · 2 份报告 / 3 条日志', '场外与网络 · 1 份报告 / 1 条日志',
    'invalid_json · 2 份报告 / 3 条日志', 'gpt-5 · 2 份报告 / 3 条日志', '其他或未提供 · 1 份报告 / 1 条日志',
    '0123456789ab · 2 份', '未记录 · 4 份', 'https://heijinwangchao.de5.net/admin/feedback',
  ]) expect(text).toContain(line);
  for (const privateValue of [secret, build, recipient, 'private ', 'privateFieldPath', report.text!]) {
    expect(text).not.toContain(privateValue);
  }
  expect(sqlite.prepare('SELECT * FROM feedback ORDER BY id').all()).toEqual(before);
  await worker.scheduled({ scheduledTime: end }, runtime);
  await worker.scheduled({ scheduledTime: end - halfDay }, runtime);
  expect(send).toHaveBeenCalledTimes(1);
  await worker.scheduled({ scheduledTime: end + halfDay }, runtime);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][0].text).toContain('新增反馈 1 份');
});

it('空窗口不发送邮件并推进检查点，重复及过期定时事件保持幂等', async () => {
  const send = mail(), runtime = configured(send);
  await worker.scheduled({ scheduledTime: end }, runtime);
  expect(send).not.toHaveBeenCalled();
  expect(checkpoint()).toMatchObject({ through_ms: end, lease_id: null });
  addReceipt(suggestion, end - 1);
  for (const scheduledTime of [end, end - halfDay]) await worker.scheduled({ scheduledTime }, runtime);
  expect(send).not.toHaveBeenCalled();
  expect(checkpoint()).toMatchObject({ through_ms: end, lease_id: null });
});

it('并发定时执行只发一次，发送中的检查点保留旧范围', async () => {
  addReceipt(suggestion, end - 1);
  let entered!: () => void, release!: () => void;
  const sending = new Promise<void>(resolve => { entered = resolve; });
  const paused = new Promise<void>(resolve => { release = resolve; });
  const send = mail().mockImplementation(async () => { entered(); await paused; });
  const runtime = configured(send);
  const first = worker.scheduled({ scheduledTime: end }, runtime);
  await sending;
  try {
    await worker.scheduled({ scheduledTime: end }, runtime);
    await worker.scheduled({ scheduledTime: end + halfDay }, runtime);
    expect(send).toHaveBeenCalledTimes(1);
    expect(checkpoint()).toMatchObject({ through_ms: end - halfDay, lease_id: expect.any(String) });
  } finally {
    release();
    await first;
  }
  expect(checkpoint()).toMatchObject({ through_ms: end, lease_id: null });
});

it('发送失败后下一时段补报，异常脱敏，反馈和公告照常服务', async () => {
  addReceipt(suggestion, end - 1);
  const send = mail().mockRejectedValueOnce(new Error('private provider error including ' + recipient));
  const runtime = configured(send);
  await expect(worker.scheduled({ scheduledTime: end }, runtime)).rejects.toThrow(/^feedback_digest_failed$/);
  expect(checkpoint()).toMatchObject({ through_ms: end - halfDay, lease_id: null });
  expect((await worker.fetch(new Request(base + '/api/announcement'), runtime)).status).toBe(200);
  addReceipt(suggestion, end + 1);
  await worker.scheduled({ scheduledTime: end + halfDay }, runtime);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][0].text).toContain('2026-11-24 08:00 至 2026-11-25 08:00');
  expect(send.mock.calls[1][0].text).toContain('新增反馈 2 份');
  expect(checkpoint()).toMatchObject({ through_ms: end + halfDay, lease_id: null });
  expect((await submit(suggestion, undefined, {}, runtime)).status).toBe(201);
});

it('上次执行中断留下的过期租约可恢复', async () => {
  sqlite.prepare('INSERT INTO feedback_digest_checkpoint VALUES (1, ?, ?, ?)').run(end - halfDay, 'expired', Date.now() - 1);
  addReceipt(suggestion, end - 1);
  const send = mail();
  await worker.scheduled({ scheduledTime: end }, configured(send));
  expect(send).toHaveBeenCalledTimes(1);
  expect(checkpoint()).toMatchObject({ through_ms: end, lease_id: null });
});

it('邮件已接收但确认写入失败时，租约到期前不重复发送', async () => {
  addReceipt(suggestion, end - 1);
  const send = mail(), runtime = configured(send);
  sqlite.exec(`CREATE TRIGGER fail_digest_confirmation BEFORE UPDATE OF through_ms ON feedback_digest_checkpoint
    BEGIN SELECT RAISE(ABORT, 'private database error'); END;`);
  await expect(worker.scheduled({ scheduledTime: end }, runtime)).rejects.toThrow(/^feedback_digest_failed$/);
  expect(checkpoint()).toMatchObject({ through_ms: end - halfDay, lease_id: expect.any(String) });
  await worker.scheduled({ scheduledTime: end }, runtime);
  expect(send).toHaveBeenCalledTimes(1);
  sqlite.exec('DROP TRIGGER fail_digest_confirmation');
  sqlite.prepare('UPDATE feedback_digest_checkpoint SET lease_until_ms = ?').run(Date.now() - 1);
  await worker.scheduled({ scheduledTime: end }, runtime);
  expect(send).toHaveBeenCalledTimes(2);
  expect(checkpoint()).toMatchObject({ through_ms: end, lease_id: null });
});

it('构建版本仅输出缩写和有界分布，其余计数仍在邮件中', async () => {
  for (let n = 0; n < 17; n++) {
    addReceipt({ ...suggestion, build: String(n).padStart(12, '0') + 'a'.repeat(28) }, end - 1);
  }
  const send = mail();
  await worker.scheduled({ scheduledTime: end }, configured(send));
  const text = send.mock.calls[0][0].text;
  expect(text).toContain('新增反馈 17 份');
  expect(text.match(/^- \d{12} · 1 份$/gm)).toHaveLength(15);
  expect(text).toContain('其余构建 · 2 份');
});

it('预览和缺少配置时不读取 D1，公开路径不能触发发信', async () => {
  const send = mail(), runtime = configured(send);
  const prepare = vi.fn(() => { throw new Error('must not touch database'); });
  for (const cfg of [
    { FEEDBACK: undefined },
    { FEEDBACK_DIGEST_ENABLED: undefined },
    { FEEDBACK_DIGEST_ENABLED: 'false' },
    { FEEDBACK_EMAIL: undefined },
    { FEEDBACK_DIGEST_TO: undefined },
    { FEEDBACK_DIGEST_TO: 'a@example.test, b@example.test' },
  ]) await worker.scheduled({ scheduledTime: end }, { ...runtime, FEEDBACK: { prepare }, ...cfg });
  await worker.scheduled({ scheduledTime: end - 1 }, { ...runtime, FEEDBACK: { prepare } });
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(checkpoint()).toBeUndefined();
  const response = await worker.fetch(new Request(base + '/api/feedback/digest', {
    method: 'POST', body: JSON.stringify({ to: 'player@example.test' }),
  }), runtime);
  expect(response.status).toBe(404);
  expect(send).not.toHaveBeenCalled();

  const parsed = parseConfigFileTextToJson('wrangler.jsonc',
    readFileSync(new URL('../../wrangler.jsonc', import.meta.url), 'utf8'));
  expect(parsed.error).toBeUndefined();
  expect(parsed.config).toMatchObject({
    triggers: { crons: ['0 0,12 * * *'] }, preview_urls: false,
    send_email: [{ name: 'FEEDBACK_EMAIL', allowed_sender_addresses: ['feedback@heijinwangchao.de5.net'] }],
    previews: { vars: { FEEDBACK_DIGEST_ENABLED: 'false' } },
  });
  for (const field of ['d1_databases', 'send_email', 'triggers']) expect(parsed.config.previews).not.toHaveProperty(field);
  expect(parsed.config.vars).not.toHaveProperty('FEEDBACK_DIGEST_TO');
});

const failure = { ref: 1, stage: 'assistant', code: 'tool_failed', classification: 'program', count: 4,
  firstAt: '2026-11-24T03:01:00.000Z', time: '2026-11-24T03:08:00.000Z' } as const;
const technical = { ...runtime, version: 'V1.5.0', kind: 'error', source: 'automatic', errors: [failure] } as const;

it('开局时间下钻只接收白名单字段，按实际原因统计且保留旧记录', async () => {
  const base = { ...failure, stage: 'variables', code: 'time_data', classification: 'model',
    domainRule: 'opening_time_unavailable', variableStep: 'simulation', protocol: 'deepseek', httpStatus: 200 };
  const openingTime = { reason: 'opening_offset', pending: true, clockSource: 'variables', clockCount: 2,
    useVariableStage: true, useWorldStage: true, storyTimeAvailable: false, savedTimeZone: 'America/Los_Angeles',
    expectedOffset: '-07:00', receivedOffset: '-08:00' };
  const diagnostic = { version: technical.version, openingTime };
  for (const source of ['assistant', 'automatic']) {
    for (const forged of [
      { ...diagnostic, upstreamError: { sample: 'private' } }, { ...diagnostic, model: 'private' },
      ...[{ reason: 'private' }, { clockSource: 'private' }, { clockCount: 100_001 }, { clockCount: -1 },
        { storyTimeAvailable: 1 }, { savedTimeZone: 'Private/Identifier' }, { savedTimeZone: 'https://private' },
        { expectedOffset: 'private' }, { receivedOffset: '-08:92' }, { saveId: 'private' }]
        .map(fields => ({ ...diagnostic, openingTime: { ...openingTime, ...fields } })),
    ]) expect((await submit({ ...technical, source, errors: [{ ...base, diagnostic: forged }] })).status).toBe(400);
    expect((await submit({ ...technical, source, errors: [{ ...base, diagnostic }] })).status).toBe(201);
  }
  const reversed = { ...diagnostic, openingTime: { ...openingTime, reason: 'opening_reversed' } };
  expect((await submit({ ...technical, errors: [base, { ...base, ref: 2, count: 3, diagnostic: reversed }] })).status).toBe(201);
  const overview = await (await adminRequest()).text();
  expect(overview).toContain('opening_offset · simulation · 累计 8 次');
  expect(overview).toContain('opening_reversed · simulation · 累计 3 次');
  expect(overview).toContain('opening_time_unavailable · simulation · 累计 4 次');
});

it.each(['automatic', 'assistant'])('%s 保留技术白名单，拒绝手动附件、诊断样本与伪装为规则或错误码的文本', async source => {
  const payload = { ...technical, source };
  for (const extra of [
    { attachments: report.attachments }, { text: '玩家聊天或剧情' }, { version: 'private' }, { build: 'custom' },
    ...[{ model: 'my-private-model' }, { fieldPath: 'private' }, { code: 'private' }, { diagnostic: {} },
      { storyRule: 'private' }, { domainRule: 'private' }, { variableStep: 'private' }, { worldRule: 'private' },
      { classification: undefined }, { count: 0 }, { firstAt: '2026-11-25T03:08:00.000Z' }]
      .map(fields => ({ errors: [{ ...failure, ...fields }] })),
  ]) expect((await submit({ ...payload, ...extra })).status).toBe(400);
  expect(sqlite.prepare('SELECT * FROM feedback').all()).toHaveLength(0);
  const errors = [
    { ...failure, stage: 'memory', code: 'MEMORY_TIMELINE_CHANGED' },
    { ...failure, ref: 2, stage: 'storage', code: 'storage' },
    { ...failure, ref: 3, stage: 'variables', code: 'data_integrity', domainRule: 'missing_person', variableStep: 'simulation' },
    { ...failure, ref: 4, stage: 'story', code: 'invalid_output', storyRule: 'tag_missing' },
    { ...failure, ref: 5, stage: 'world', code: 'data_integrity', worldRule: 'location_reference' },
  ];
  expect((await submit({ ...payload, errors })).status).toBe(201);
  expect((await submit({ ...payload, source: 'manual', errors })).status).toBe(400);
});

it('来源和版本兼容旧记录，故障分类与错误码匹配同一条日志，重发不重复累计', async () => {
  const token = crypto.randomUUID();
  const automatic = await submit(technical, token);
  expect(automatic.status).toBe(201);
  const { id } = await automatic.json();
  const duplicate = await submit(technical, token);
  expect(duplicate.status).toBe(200);
  expect(await duplicate.json()).toEqual({ id });
  const latest = '2026-11-24T03:15:00.000Z';
  const { id: delegated } = await (await submit({ ...technical, source: 'assistant', errors: [
    { ...failure, firstAt: failure.time, time: latest, count: 2 },
    { ref: 2, stage: 'entities', code: 'timeout', classification: 'channel', httpStatus: 504, time: latest },
  ] })).json();
  const { id: legacy } = await (await submit(report)).json();
  const overview = await (await adminRequest()).text();
  for (const label of ['玩家手动提交', '系统自动上报', '浮生受托提交', '累计 6 次', failure.firstAt, latest])
    expect(overview).toContain(label);
  const query = (value: string) => adminRequest(feedbackAdminPath + '/list?' + value).then(result => result.text());
  const old = await query('source=manual&version=V1.0');
  expect(old).toContain(legacy);
  expect(old).not.toContain(id);
  expect(await query('version=V1.5.0')).not.toContain(legacy);
  expect(await query('version=' + encodeURIComponent("' OR 1=1 --"))).not.toContain(id);
  const automaticList = await query('source=automatic&classification=program&code=tool_failed');
  expect(automaticList).toContain(id);
  expect(automaticList).not.toContain(delegated);
  expect(await query('source=assistant&classification=channel&code=tool_failed')).not.toContain(delegated);
  expect(await query('source=assistant&classification=channel&code=timeout')).toContain(delegated);
  const detail = await (await adminRequest(feedbackAdminPath + '/' + delegated)).text();
  for (const label of ['浮生诊断摘要', '渠道异常', 'HTTP 504', '累计 2 次', '累计 1 次']) expect(detail).toContain(label);
});

it.each(['assistant', 'automatic'])('%s 服务端独立拒绝凭证、思考、隐私结构与不匹配的原文', async source => {
  const row = { ...failure, attachmentStatus: 'attached', attachmentTime: failure.firstAt };
  const model = { errorRef: 1, content: '格式错误的合成回复' };
  const payload = { ...technical, source, errors: [row], attachments: [model] };
  const invalid = [
    'Authorization: Bearer synthetic-token', 'Cookie: session=secret', 'api_key="local-example"',
    'https://example.invalid/chat?key=private', 'ya29.secret-access-token', '{"messages":[{"role":"user","content":"聊天"}]}',
    '{"saveId":"模拟存档","protagonist":{}}', '{"worldbook":"世界书"}', '<think>公开思考</think>正文',
    'API Key：synthetic-key', 'Cookie：session=synthetic-cookie', '{"oauthToken":"synthetic-oauth-value"}',
    '{"clientSecret":"synthetic-client"}', '{"idToken":"synthetic-id"}', '{"parts":[{"thought":true,"text":"hidden"}]}',
    '{"system_prompt":"private"}', '长'.repeat(30_001),
  ];
  for (const attachment of [
    ...invalid.map(content => ({ ...model, content })),
    { ...model, errorRef: 2 }, { ...model, reasoning: '思考' }, { ...model, prompt: '完整请求' }, { ...model, truncated: true },
  ]) expect((await submit({ ...payload, attachments: [attachment] })).status).toBe(400);
  for (const edit of [
    { attachmentStatus: 'omitted' }, { attachmentStatus: 'unavailable' }, { attachmentTime: undefined },
    { stage: 'storage' }, { attachmentTime: '2026-11-24T03:00:59.999Z' }, { attachmentTime: '2026-11-24T03:08:00.001Z' },
  ]) expect((await submit({ ...payload, errors: [{ ...row, ...edit }] })).status).toBe(400);
  expect((await submit({ ...payload, attachments: [model, model] })).status).toBe(400);
  expect((await submit({ ...payload, attachments: undefined })).status).toBe(400);
  expect(sqlite.prepare('SELECT count(*) AS n FROM feedback').get()?.n).toBe(0);

  const submissionId = crypto.randomUUID();
  const first = await submit(payload, submissionId);
  expect(first.status).toBe(201);
  const { id } = await first.json();
  const repeat = await submit(payload, submissionId);
  expect(repeat.status).toBe(200);
  expect(await repeat.json()).toEqual({ id });
  expect((await submit({ ...payload, attachments: [{ ...model, content: '被替换的合成回复' }] }, submissionId)).status).toBe(409);
  const detail = await (await adminRequest(feedbackAdminPath + '/' + id)).text();
  expect(detail).toContain('已附带原文');
  expect(detail).toContain(model.content);
  expect(detail).not.toContain('被替换的合成回复');
  const overview = await feedbackOverview(db);
  expect(overview.faults).toMatchObject([{ occurrences: 4 }]);
  expect(JSON.stringify(overview)).not.toContain(model.content);
});

it('总览按日志聚合，带附件、多错、旧档与同名并列字段的四组分布均与原始 SQL 一致', async () => {
  const content = '只在详情可见'.repeat(5_000);
  const errors = [
    { ...failure, attachmentStatus: 'attached', attachmentTime: failure.firstAt },
    { ...failure, ref: 2, stage: 'variables', code: 'invalid_json', attachmentStatus: 'truncated', attachmentTime: failure.time },
    { ...failure, ref: 3, stage: 'story', code: 'server', attachmentStatus: 'unavailable' },
  ];
  const attachments = [{ errorRef: 2, content, truncated: true }, { errorRef: 1, content }];
  const payload = { ...technical, source: 'assistant', errors, attachments };
  const response = await submit(payload);
  expect(response.status).toBe(201);
  const { id } = await response.json();
  expect(JSON.parse(String(sqlite.prepare('SELECT payload FROM feedback WHERE id = ?').get(id)?.payload))).toEqual(payload);
  expect((await submit({ ...payload, attachments: [...attachments, { errorRef: 3, content: '超' }],
    errors: [...errors.slice(0, 2), { ...errors[2], attachmentStatus: 'attached', attachmentTime: failure.time }] })).status).toBe(400);
  const omitted = await submit({ ...technical, source: 'assistant', errors: [{ ...failure, attachmentStatus: 'omitted' }] });
  expect(omitted.status).toBe(201);
  expect(await (await adminRequest(feedbackAdminPath + '/' + (await omitted.json()).id)).text()).toContain('玩家取消附带');
  expect((await submit(report)).status).toBe(201);
  expect((await submit({ ...report, errors: Array.from({ length: 12 }, (_, i) =>
    ({ ...report.errors[0], ref: i + 1, code: 's_' + i, model: 'm_' + i })) })).status).toBe(201);
  const overview = await feedbackOverview(db);
  expect(overview.faults.find(row => row.code === 'tool_failed')?.occurrences).toBe(8);
  expect(overview.groups).toEqual(['code', 'model', 'stage', 'memory.task'].map(field => sqlite.prepare(`
    SELECT json_extract(err.value, '$.${field}') AS label, count(*) AS count
    FROM feedback, json_each(feedback.payload, '$.errors') AS err
    WHERE label IS NOT NULL GROUP BY label ORDER BY count DESC, label ASC LIMIT 10
  `).all()));
  expect(JSON.stringify(overview)).not.toContain('只在详情可见');
  expect(await (await adminRequest(feedbackAdminPath + '/list')).text()).not.toContain('只在详情可见');
  const send = mail();
  sqlite.prepare('UPDATE feedback SET created_at = ?').run(end - 1);
  await worker.scheduled({ scheduledTime: end }, configured(send));
  expect(send.mock.calls[0][0].text).not.toContain('只在详情可见');
});

describe('开局时间诊断和代表性原文', () => {
  type Clock = NonNullable<FailureDiagnostic['openingTime']>;
  const first: Clock = { pending: true, useVariableStage: true, useWorldStage: true, clockSource: 'variables',
    reason: 'opening_offset', clockCount: 2, savedTimeZone: 'America/Los_Angeles', expectedOffset: '-07:00', receivedOffset: '-08:00' };
  // A repeated wall time has no unique expected offset. The old value must not survive a field merge.
  const second: Clock = { pending: true, useVariableStage: true, useWorldStage: false, clockSource: 'story',
    reason: 'opening_offset', clockCount: 0, savedTimeZone: 'America/New_York', receivedOffset: '-06:00' };
  const sample = '{"startAt":"2024-11-03T01:20:00-06:00","endAt":"2024-11-03T01:40:00-06:00"}';
  const sent = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    sent.mockReset().mockImplementation(async (path, init) => {
      expect(path).toBe(feedbackPath);
      const headers = new Headers(init?.headers);
      headers.set('Origin', base);
      return worker.fetch(new Request(base + path, { ...init, headers }), env());
    });
    vi.stubGlobal('fetch', sent);
  });
  afterEach(() => {
    stageResponses.clear();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function occurrence(n: number, openingTime: Clock, text?: string) {
    const scope = { saveRef: 'example-save', turnRef: 'example-turn' };
    const failure = new AiError('time_data', undefined, { domainRule: 'opening_time_unavailable', variableStep: 'simulation' });
    attachFailureDiagnostic(failure, { openingTime, protocol: 'deepseek' });
    const link = new FeedbackCorrelation();
    link.record(runtimeLogEvent(n, 'variables', 'started', undefined, scope), 'save', 'turn');
    const id = stageResponses.begin({ saveId: 'save', turnId: 'turn', stage: 'variables', protocol: 'deepseek' });
    stageResponses.update(id, { status: 'failed', text, error: safeAiError(failure) }, [], failure);
    const entry = runtimeLogEvent(n, 'variables', 'failed', failure, scope);
    entry.timestamp = new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
    link.record(entry, 'save', 'turn', failure);
    return { entry, incident: incidentFromLog(entry)! };
  }

  async function queue(grant: string) {
    const store = await request(indexedDB.open('heijin.feedback-outbox', 1));
    try { return await request(store.transaction('queue').objectStore('queue').get(grant)); }
    finally { store.close(); }
  }

  function delivered(index: number) {
    const body = JSON.parse(String(sent.mock.calls[index][1]?.body));
    const row = sqlite.prepare('SELECT payload FROM feedback ORDER BY rowid LIMIT 1 OFFSET ?').get(index);
    expect(JSON.parse(String(row?.payload))).toEqual(body.feedback);
    return body;
  }

  it.each([false, true])('离线重开后补入首份原文时同步替换整份诊断，后续不覆盖，截断 %s', async truncated => {
    const grant = crypto.randomUUID();
    const a = occurrence(1, first).incident;
    await advanceOutbox(grant, false, a, true);
    const [initial] = await queue(grant);
    expect(initial.submission.feedback.errors[0]).toMatchObject({ attachmentStatus: 'unavailable', diagnostic: { openingTime: first } });
    expect(initial.submission.feedback.attachments).toBeUndefined();
    await advanceOutbox(grant, false, undefined, true);
    const b = occurrence(2, second, sample + (truncated ? '长'.repeat(feedbackAttachmentLimit) : '')).incident;
    await advanceOutbox(grant, false, b, true);
    const [adopted] = await queue(grant);
    await advanceOutbox(grant, false, b, true);
    const c = occurrence(3, first, '不可替换首份原文').incident;
    await advanceOutbox(grant, false, c, true);
    const tasks = await queue(grant);
    expect(tasks).toHaveLength(1);
    vi.setSystemTime(initial.due);
    const { submission } = await advanceOutbox(grant, true, undefined, true);
    expect(submission).toEqual(tasks[0].submission);
    expect(submission!.submissionId).toBe(initial.submission.submissionId);
    await postFeedback(submission!);
    expect(delivered(0)).toEqual(submission);
    const { errors, attachments } = tasks[0].submission.feedback;
    expect(errors).toMatchObject([{ count: 3, firstAt: a.time, time: c.time, attachmentTime: b.time,
      attachmentStatus: truncated ? 'truncated' : 'attached' }]);
    expect(attachments).toEqual([{ errorRef: 1, content: truncated ? expect.stringContaining(sample) : sample,
      ...(truncated && { truncated: true }) }]);
    expect(adopted.submission.feedback.attachments).toEqual(attachments);
    expect(adopted.submission.feedback.errors[0].diagnostic).toEqual(b.diagnostic);
    expect(errors[0].diagnostic).toEqual(b.diagnostic);
  });

  it.each(['opening_offset', 'opening_missing'] as const)('%s 不与后续结构化倒退原文聚合', async reason => {
    const grant = crypto.randomUUID();
    const a = occurrence(1, reason === 'opening_offset' ? first : { ...first, reason, clockSource: 'none',
      clockCount: 0, receivedOffset: undefined, expectedOffset: undefined }).incident;
    const text = '{"startAt":"1980-09-15T18:20:00-07:00","endAt":"1980-09-15T18:00:00-07:00"}';
    const b = occurrence(2, { ...second, reason: 'opening_reversed', savedTimeZone: first.savedTimeZone, receivedOffset: undefined }, text).incident;
    for (const event of [a, b]) await advanceOutbox(grant, false, event, true);
    const tasks = await queue(grant);
    expect(tasks).toHaveLength(2);
    vi.setSystemTime(tasks[1].due);
    for (const [i, expected] of [a, b].entries()) {
      const { submission } = await advanceOutbox(grant, true, undefined, true);
      await postFeedback(submission!);
      const sentReport = delivered(i);
      expect(sentReport).toEqual(tasks[i].submission);
      expect(sentReport.feedback.errors[0].diagnostic).toEqual(expected.diagnostic);
      expect(sentReport.feedback.attachments).toEqual(i ? [{ errorRef: 1, content: text }] : undefined);
    }
  });

  it('手动与委托按故障编号关联，首次取消不影响下一次委托，原文不可用与取消分开', async () => {
    const a = occurrence(1, first), b = occurrence(2, second, sample);
    await submitIncidents([b.incident], { includeContent: false });
    await submitIncidents([b.incident, a.incident]);
    const feedback = prepareErrorPayload([a.entry, b.entry], stageResponses.getSnapshot(), { content: true, reasoning: false })('');
    await postFeedback({ submissionId: crypto.randomUUID(), feedback });
    const omitted = delivered(0), allowed = delivered(1);
    expect(omitted.submissionId).not.toBe(allowed.submissionId);
    expect(omitted.feedback.errors).toMatchObject([{ attachmentStatus: 'omitted', diagnostic: b.incident.diagnostic }]);
    expect(omitted.feedback.attachments).toBeUndefined();
    expect(allowed.feedback.errors.map((row: { attachmentStatus: string }) => row.attachmentStatus)).toEqual(['unavailable', 'attached']);
    for (const report of [allowed.feedback, delivered(2).feedback]) {
      expect(report.errors).toMatchObject([{ ref: 1, diagnostic: { openingTime: first } }, { ref: 2, diagnostic: { openingTime: second } }]);
      expect(report.attachments).toEqual([{ errorRef: 2, content: sample }]);
    }
  });
});
