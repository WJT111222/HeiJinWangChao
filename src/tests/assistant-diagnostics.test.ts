import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { diagnosticTools } from '../assistant/diagnosticTools';
import type { ReadContext, ReadGame } from '../assistant/readContext';
import { registerTools } from '../assistant/tools';
import { createTurnDraft } from '../domain/drafts';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { AiError } from '../services/ai/errors';
import { requestInspections, type InspectionBasis } from '../services/ai/inspection';
import { channelSnapshot } from '../services/ai/snapshot';
import { stageResponses } from '../services/ai/stageResponses';
import { SaveRepository } from '../services/storage/saveRepository';
import { runtimeLogEvent, type RuntimeLogEntry } from '../ui/game/runtimeLog';
import { defaultSettings } from '../ui/settings/model';
import { StoryStage } from '../workflows/storyStage';
import { game } from './fixtures/game';
import { completeDraft, submission } from './fixtures/turn';
import { worldDraft, worldResult, worldState } from './fixtures/world';

const secret = 'offline-key-not-for-sharing';
const diagnosticScope = { saveRef: 'page-save', turnRef: 'turn-ref' };
function tools(data: ReadGame, entries: RuntimeLogEntry[] = [], repository?: SaveRepository) {
  const { state, instance } = data;
  const ctx: ReadContext = {
    game: async () => data, repository,
    scope: { saveId: state.saveId, createdAt: state.createdAt, instance },
    question: '', secrets: [secret], settings: defaultSettings, allowDiary: false, allowRequestContent: false,
    workflow: { entries, diagnosticScope, busy: false, workflowLabel: '正文生成失败', diagnosticRecovery: '继续未完成阶段' },
  };
  const registered = registerTools(diagnosticTools(ctx));
  const run = (name: string, args: object = {}) => registered.find(name)!.run(args, new AbortController().signal);
  return { ctx, run, registered };
}
function setup() {
  const config = defaultAiConfig(), channel = newChannel();
  channel.defaultModel = 'mock-story-model';
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: '' };
  const values = new Map<string, string>();
  const store = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  const vault = new CredentialVault(store, store);
  vault.set(channel.id, secret);
  return { channel, config, vault };
}

beforeEach(() => { requestInspections.clear(); stageResponses.clear(); });
afterEach(() => { vi.restoreAllMocks(); requestInspections.clear(); stageResponses.clear(); });

it('通过真实正文阶段产生的 HTTP 200 解析失败记录，可按响应 ID 定位发送模型和提示词，不重试', async () => {
  const repo = await SaveRepository.open('assistant-stage', new IDBFactory());
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
    choices: [{ message: { content: '非正式回包，未包含正文标签' }, finish_reason: 'stop' }],
  }));
  const runner = new StoryStage(repo, new AiClient(send));
  try {
    const state = await repo.create(game());
    const draft = createTurnDraft(state.saveId, state.revision, 'opening-test', 'opening', '', false, true);
    await repo.saveDraft(draft, null);
    const { config, vault } = setup();
    await expect(runner.generate({ config, vault, settings: defaultSettings(), draft })).rejects.toMatchObject({ code: 'invalid_output' });
    const snapshot = await repo.loadGame(state.saveId);
    const { ctx, run } = tools(snapshot, [], repo);
    const id = stageResponses.getSnapshot()[0].id;
    const info = await run('diagnostics_get', { id });
    expect(info.data).toMatchObject({ requests: [{
      id, model: 'mock-story-model', protocol: 'openai', stage: 'story', turn: 1, status: 'failed', errorCode: 'invalid_output',
      requestStatus: 'received', httpStatus: 200, finishReasons: ['stop'], modules: expect.arrayContaining([expect.objectContaining({ id: expect.any(String) })]),
    }] });
    expect(JSON.stringify(info)).not.toContain('非正式回包');
    ctx.allowRequestContent = true;
    expect((await run('request_read', { id, part: 'response' })).data).toMatchObject({ text: '非正式回包，未包含正文标签' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await repo.loadGame(state.saveId)).toEqual(snapshot);
  } finally { runner.dispose(); repo.close(); }
});

it('区分留存的失败、过期尝试、已恢复日志及缺失的页面证据，不公开堆栈或上游样本', async () => {
  const state = game(), draft = createTurnDraft(state.saveId, 0, 'pending', 'opening', '');
  draft.stageStatus.story = 'failed';
  draft.failures = [
    { stage: 'world', attempt: 2, storyRevision: 0, errorCode: 'world-old', retryable: false },
    { stage: 'story', attempt: 3, storyRevision: 0, errorCode: 'timeout', retryable: true },
  ];
  const event = runtimeLogEvent(1, 'story', 'failed', new AiError('timeout', 200), diagnosticScope);
  event.diagnostic = {
    version: '1.4.5', phase: 'upstream_read', protocol: 'openai', model: 'prior-model', timeoutKind: 'output_idle',
    firstByteMs: 10, lastProgressMs: 91, readError: true, finishReason: 'length',
    upstreamError: { message: '未授权诊断原文' }, retry: { extended: false, eligible: true, attempt: 1, max: 2, scheduled: true, issued: true, recovered: true },
  };
  const entries = [event, { ...event, code: 'other-instance', scope: { ...diagnosticScope, saveRef: 'another' } }];
  const { registered, run, ctx } = tools({ state, draft }, entries);
  expect(registered.capabilities.every(tool => tool.kind === 'read')).toBe(true);
  expect(registered.find('workflow_resume')).toBeUndefined();
  expect(diagnosticTools({ ...ctx, scope: null })).toHaveLength(0);
  const info = await run('diagnostics_get');
  expect(info.data).toMatchObject({
    logs: [{ code: 'timeout', current: false, httpStatus: 200, phase: 'upstream_read', timeoutKind: 'output_idle', lastProgressMs: 91, finishReason: 'length' }],
    failures: [{ errorCode: 'timeout', attempt: 3, current: true }, { errorCode: 'world-old', executionRevision: 2, current: false }],
  });
  expect(JSON.stringify(info)).not.toMatch(/other-instance|未授权诊断原文/);
  expect((await run('workflow_status')).data).toMatchObject({ recovery: '继续未完成阶段', draft: { turn: 1, settled: false, stageStatus: { story: 'failed' } } });
  entries.length = 0;
  const cleared = await run('diagnostics_get', { stage: 'story' });
  expect(cleared.data).toMatchObject({ logs: [], requests: [], failures: [{ errorCode: 'timeout' }], gaps: expect.arrayContaining([expect.stringContaining('无法还原')]) });
});

it('仅明确要求才读请求和响应正文，先脱敏再分页，不回传原始包、思考、签名和认证材料', async () => {
  const state = game(), draft = createTurnDraft(state.saveId, 0, 'turn-id', 'opening', '');
  const { run, ctx } = tools({ state, draft, instance: 'owner' });
  const basis: InspectionBasis = {
    instance: 'owner', createdAt: state.createdAt, turnId: draft.turnId, stream: true, timeoutSeconds: 47,
    writing: { source: 'preset', id: 'mock-preset', version: '2.1', configuration: '0'.repeat(64) },
  };
  const id = stageResponses.begin({ basis, saveId: state.saveId, stage: 'story', protocol: 'openai', turnId: draft.turnId });
  const { channel, vault } = setup();
  const input = '一'.repeat(1596) + 'Bearer private-input\n页尾标记';
  requestInspections.start(channelSnapshot(channel, vault), JSON.stringify({
    messages: [{ role: 'user', content: input }], headers: { Authorization: 'Bearer provider-secret' },
    signature: 'private-signature', max_tokens: 8192, temperature: 0.4,
  }), { kind: 'stage', saveId: state.saveId, mode: 'opening', revision: 0, responseId: id, basis, modules: [] });
  stageResponses.update(id, {
    status: 'failed', text: '<think>兼容推理</think>答复正文 ' + secret + ' access_token=other-secret\nAuthorization: Bearer downstream-secret',
    error: { code: 'rate_limit', message: '不应透传', status: 429 }, nativeReasoning: '私有思考', wireBody: '私有原始包',
  }, []);
  expect((await run('request_read', { id, part: 'request' })).evidence.kind).toBe('missing');
  expect((await run('request_read', { id, part: 'response' })).evidence.kind).toBe('missing');
  const metadata = await run('diagnostics_get', { id });
  expect(metadata.data).toMatchObject({ requests: [{ preset: { id: 'mock-preset', version: '2.1' }, temperature: 0.4, timeoutSeconds: 47,
    outputTokenLimit: 8192, possible: expect.stringContaining('可能') }] });
  expect(JSON.stringify(metadata)).not.toMatch(/页尾标记|答复正文|不应透传/);
  ctx.allowRequestContent = 'response';
  expect((await run('request_read', { id, part: 'request' })).evidence.kind).toBe('missing');
  expect((await run('request_read', { id, part: 'response' })).evidence.kind).toBe('live');
  ctx.allowRequestContent = 'request';
  expect((await run('request_read', { id, part: 'response' })).evidence.kind).toBe('missing');
  expect((await run('request_read', { id, part: 'request' })).evidence.kind).toBe('live');
  ctx.allowRequestContent = true;
  const first = await run('request_read', { id, part: 'request' });
  expect(first.data).toMatchObject({ nextOffset: 1600 });
  const second = await run('request_read', { id, part: 'request', offset: 1600 });
  expect(second.data).toMatchObject({ text: expect.stringContaining('页尾标记') });
  const response = await run('request_read', { id, part: 'response' });
  expect(response.data).toMatchObject({ text: expect.stringContaining('答复正文') });
  expect(JSON.stringify(response.evidence)).not.toContain('答复正文');
  expect(JSON.stringify([first, second, response])).not.toMatch(/private-|other-secret|provider-secret|downstream-secret|offline-key|兼容推理|私有/);
  stageResponses.clear();
  expect((await run('diagnostics_get', { id })).data).toMatchObject({ requests: [{ hasRequest: true, hasResponse: false }] });
  expect((await run('request_read', { id, part: 'response' })).evidence.kind).toBe('missing');
  requestInspections.clear();
  expect((await run('diagnostics_get', { id })).evidence.kind).toBe('missing');
});

it('排除同名换档、未归属、其他存档请求和响应，不能用已知 ID 越界查看', async () => {
  const state = game(), draft = createTurnDraft(state.saveId, 0, 'turn-id', 'opening', '');
  const { run, ctx } = tools({ state, draft, instance: 'current' });
  ctx.allowRequestContent = true;
  const { channel, vault } = setup();
  const basis = { instance: 'current', createdAt: state.createdAt, turnId: draft.turnId, stream: false, timeoutSeconds: 30 };
  for (const [saveId, other] of [
    ['other-save', basis], [state.saveId, undefined], [state.saveId, { ...basis, instance: 'prior' }], [state.saveId, { ...basis, createdAt: 'other' }],
  ] as const) {
    const id = stageResponses.begin({ saveId, turnId: draft.turnId, stage: 'story', basis: other });
    stageResponses.update(id, { status: 'received', text: '别档回包' }, []);
    requestInspections.start(channelSnapshot(channel, vault), JSON.stringify({ messages: [{ role: 'user', content: '别档请求' }] }),
      { kind: 'stage', saveId, mode: 'opening', revision: 0, responseId: id, basis: other, modules: [] });
    expect((await run('request_read', { id, part: 'response' })).evidence.kind).toBe('missing');
    expect((await run('request_read', { id, part: 'request' })).evidence.kind).toBe('missing');
  }
  expect((await run('diagnostics_get')).data).toMatchObject({ requests: [] });
});

it('实际详情库按版本拼合候选和正式结算，保留局部更新、缺失详情和依赖关系，不进行写操作', async () => {
  const repo = await SaveRepository.open('assistant-settlement', new IDBFactory());
  try {
    await repo.create(worldState());
    const draft = await completeDraft(repo, { world: { ...worldResult(), settlement: {
      accepted: 0, skipped: [
        { commandIndex: 0, groupIndex: 0, group: 'worldCommands', category: 'person', reason: 'permission',
          detail: { action: 'edit', command: 'UpdateNpc', fields: ['lastInteractionAt'], partial: true, source: '未授权片段' } },
        { commandIndex: 1, groupIndex: 1, group: 'worldCommands', category: 'person', reason: 'dependency',
          detail: { dependsOn: 0, partial: false } },
        { commandIndex: 2, groupIndex: 2, group: 'worldCommands', category: 'person', reason: 'schema' },
      ],
    } } });
    const before = await repo.loadGame(draft.saveId);
    const put = vi.spyOn(IDBObjectStore.prototype, 'put');
    const { run } = tools(before, [], repo);
    const pending = await run('settlement_get', { candidate: true, stage: 'world' });
    expect(pending.evidence.layer).toBe('candidate');
    const expected = { stages: [{ stage: 'world', accepted: 0, skipped: [
      { command: 'UpdateNpc', partial: true }, { dependsOnCommand: 1, partial: false }, { impact: '影响范围未保留' },
    ] }] };
    expect(pending.data).toMatchObject({ ...expected, settled: false });
    expect(JSON.stringify(pending)).not.toContain('未授权片段');
    expect((await run('settlement_get', { turn: 1 })).evidence.kind).toBe('missing');
    expect(put).not.toHaveBeenCalled();
    await repo.commitTurn(submission(draft));
    put.mockClear();
    const committed = tools(await repo.loadGame(draft.saveId), [], repo);
    const result = await committed.run('settlement_get', { turn: 1, stage: 'world' });
    expect(result.evidence.layer).toBe('save');
    expect(result.data).toMatchObject({ ...expected, settled: true });
    expect(put).not.toHaveBeenCalled();
    vi.spyOn(repo, 'loadWorkflowInspection').mockRejectedValueOnce(new Error('private exception'));
    const stale = await committed.run('settlement_get', { turn: 1, stage: 'world' });
    expect(stale.data).toMatchObject({ stages: [{ skippedCount: 3, gap: expect.stringContaining('技术详情') }] });
    expect(JSON.stringify(stale)).not.toContain('private exception');
  } finally { repo.close(); }
});

it('草稿输入和正文按需提取，候选命令默认只给出操作对象和字段，可单独复查具体值', async () => {
  const state = worldState(), draft = worldDraft();
  draft.userInput = '按原计划在渡口等船' + secret;
  draft.story!.narrative = '候选计划' + '测'.repeat(1595) + '🛳末尾' + secret;
  const { run } = tools({ state, draft });
  const summary = await run('workflow_status');
  expect(JSON.stringify(summary)).not.toContain('候选计划');
  expect(JSON.stringify(summary)).not.toContain('在渡口等船');
  const input = await run('workflow_status', { inputOffset: 0 });
  expect(input.data).toMatchObject({ draft: { input: { text: expect.stringContaining('在渡口等船') } } });
  expect(JSON.stringify(input)).not.toContain(secret);
  const first = await run('workflow_status', { storyOffset: 0 });
  expect(first.data).toMatchObject({ draft: { settled: false, story: { text: expect.stringContaining('候选计划'), nextOffset: 1599 } } });
  expect(JSON.stringify(first.evidence)).not.toContain('候选计划');
  const second = await run('workflow_status', { storyOffset: 1599 });
  expect(second.data).toMatchObject({ draft: { story: { text: expect.stringContaining('🛳末尾') } } });
  expect(JSON.stringify(second)).not.toContain(secret);
  const report = await run('settlement_get', { candidate: true, stage: 'variables' });
  expect(report.data).toMatchObject({ settled: false, stages: [{ commands: [
    { command: 'SetWorldClock', target: { kind: 'scene' } },
    { command: 'SpendFunds', target: { kind: 'economy' }, fields: expect.arrayContaining(['amount']) },
  ] }] });
  expect(JSON.stringify(report)).not.toContain('主角已经用现金支付');
  const detail = await run('workflow_status', { stage: 'variables', commandNumber: 2 });
  expect(detail.evidence.layer).toBe('candidate');
  expect(detail.data).toMatchObject({ draft: { settled: false, command: {
    commandNumber: 2, stage: 'variables', page: { text: expect.stringContaining('"amount":3000') },
  } } });
  expect((await run('workflow_status', { stage: 'variables', commandNumber: 3 })).evidence.kind).toBe('missing');
  expect(state.journal).toEqual([]);
});
