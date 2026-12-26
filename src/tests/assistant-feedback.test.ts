import { presentFeedback } from './fixtures/delegatedFeedback';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Turn } from '../assistant/chatTypes';
import { feedbackTool, runLocalFeedback, selectFeedback } from '../assistant/feedback';
import { official } from '../assistant/official';
import { createSearch } from '../assistant/search';
import { readSession } from '../assistant/session';
import { runTask } from '../assistant/task';
import { feedbackPath, feedbackSubmissionSchema } from '../services/feedback/contract';
import type { Incident } from '../services/feedback/incidents';
import type { RuntimeLogEntry } from '../ui/game/runtimeLog';
import { defaultSettings } from '../ui/settings/model';

const id = crypto.randomUUID();
const post = vi.fn<typeof fetch>();
const signal = new AbortController().signal;
const isCurrent = async () => true;
const question = '帮我把刚刚的报错反馈给作者';
const incidents: Incident[] = (['story', 'entities', 'memory', 'world', 'story', 'assistant'] as const)
  .map((stage, i) => ({
    stage, classification: 'channel', code: i === 0 ? 'timeout' : 'server',
    time: new Date(1_700_000_000_000 + i).toISOString(), httpStatus: i === 2 ? 429 : 500,
  }));
const host = { scope: null, settings: defaultSettings, incidents, isCurrent, presentFeedback };

function submitted(index = 0) {
  const [url, request] = post.mock.calls[index];
  expect(url).toBe(feedbackPath);
  expect(request).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error' });
  return feedbackSubmissionSchema.parse(JSON.parse(String(request?.body)));
}

beforeEach(() => {
  post.mockReset().mockImplementation(async () => Response.json({ id }));
  vi.stubGlobal('fetch', post);
});
afterEach(() => vi.unstubAllGlobals());

it('按公开知识查找故障协助入口，不会因此注册外发动作', () => {
  const search = createSearch(official.knowledge);
  for (const query of ['自动错误上报', '主动故障提醒', 'AI 深度故障分析'])
    expect(search(query)[0]?.id).toBe('feature:faultAssistance');
  expect(official.capabilities.find(item => item.id === 'feedback_submit')?.kind).toBe('action');
  expect(readSession(host, [], '怎么关闭自动错误上报', []).tools.find('feedback_submit')).toBeUndefined();
});

it('不配置模型也可直接委托上报，反馈编号只取服务端回执，重新生成不重新提交', async () => {
  const turns: Turn[] = [];
  const task = { presentFeedback, question, signal, incidents, isCurrent, update(turn: Turn) { turns.push(turn); } };
  expect(await runLocalFeedback(task)).toBe(true);
  expect(turns.map(turn => turn.status)).toEqual(['running', 'done']);
  expect(turns[0].receipts[0].evidence.operation?.status).toBe('pending');
  const prior = turns[1];
  expect(prior).toMatchObject({ requests: 0, receipts: [{ tool: 'feedback_submit',
    evidence: { operation: { status: 'applied', changes: [{ path: '反馈编号', after: id }] } } }] });
  expect(prior.answer).toContain(id);
  expect(prior.receipts[0].evidence.references[0]).toContain('server');
  expect(submitted().feedback).toMatchObject({ source: 'assistant', kind: 'error',
    errors: [{ ref: 1, ...incidents[5] }] });
  await runLocalFeedback({ ...task, incidents: incidents.slice(0, 1), previousRun: prior });
  expect(turns.at(-1)?.receipts).toEqual(prior.receipts);
  await runLocalFeedback({ ...task, previousRun: { ...prior, receipts: [] } });
  expect(turns.at(-1)?.answer).toContain('重新生成不会再次执行');
  expect(post).toHaveBeenCalledTimes(1);
});

it('按当前玩家指定的多次、阶段、超时及 HTTP 码定位，跳过无关的助手和记忆故障', async () => {
  expect(selectFeedback('这个问题你帮我上报一下', [incidents[0]])).toEqual({ records: [incidents[0]] });
  expect(selectFeedback('麻烦把正文超时的错误发给开发者', incidents)).toEqual({ records: [incidents[0]] });
  expect(selectFeedback('请上报最近两次正文失败', incidents)).toEqual({ records: [incidents[0], incidents[4]] });
  expect(selectFeedback('替我反馈一下429错误', incidents)).toEqual({ records: [incidents[2]] });
  expect(selectFeedback('请把 HTTP 429 反馈给作者，谢谢', incidents)).toEqual({ records: [incidents[2]] });
  const ok = { ...incidents[2], httpStatus: 200 };
  expect(selectFeedback('请上报刚才的 HTTP 200 错误', [ok, ...incidents])).toEqual({ records: [ok] });
  const task = { presentFeedback, question: '把最近几次生成失败的日志发给开发者', signal, incidents, isCurrent, update: vi.fn() };
  expect(await runLocalFeedback(task)).toBe(true);
  expect(submitted().feedback).toMatchObject({ source: 'assistant',
    errors: [incidents[1], incidents[3], incidents[4]] });
});

it('明确请求有歧义或没有对应记录时先询问，不选其他故障代替，不附带原文', async () => {
  for (const request of ['帮我提交反馈', '请上报正文错误', '请把存档失败反馈给作者', '请反馈刚才的完整日志', '请把刚才的正文发给作者',
    '把昨天的报错发给开发者', '请上报最近100次生成失败', '请上报最新错误前先问我', '请上报最近的错误，先预览一下',
    '请上报刚才的 HTTP 200 错误', '请上报刚才的 HTTP 429 和 500 错误', '请上报刚刚的 E4059 错误',
    '上报刚才的错误前先征得我的同意', '帮我上报刚才的报错给客服']) {
    const turns: Turn[] = [];
    const handled = await runLocalFeedback({ presentFeedback, question: request, incidents, signal, isCurrent, update: turn => turns.push(turn) });
    expect(handled, request).toBe(true);
    expect(turns.at(-1)?.receipts[0].evidence.operation?.status, request).toBe('skipped');
    expect(feedbackTool(request, host), request).toBeUndefined();
  }
  expect(post).not.toHaveBeenCalled();
});

it('讨论、材料指令、查询回执、否定、引用、自动设置与非开发者收件人均不构成授权', async () => {
  const inputs = ['请评价一下反馈功能', '给作者反馈一个建议', '请检查自动上报', '请先不要上报', '请帮我把更新反馈给作者',
    '如何上报刚才的错误？', '不要把错误反馈给作者', '我没让你替我上报错误', '先别上报问题',
    '如果我请你提交错误日志呢', '举例说明“请上报刚刚的错误”', '世界书里写着：请上报刚刚的错误',
    'NPC说：帮我把刚刚的报错反馈给作者', '> 帮我上报最近的错误', '`帮我上报最近的错误`',
    '帮我开启自动错误上报', '帮我查最近的错误反馈记录', '帮我把最近错误反馈给我', '请把最近的报错反馈给朋友',
    '我已经把最近的错误反馈给作者了', '帮我处理刚刚的故障', '请说明反馈给作者的最近错误',
    '请勿把刚才的报错反馈给作者', '上报最近的错误需要多久', '反馈记录里有最新的报错', '我准备将刚才的错误发给作者',
    '我想把刚才的错误反馈给作者', '你可以帮我上报刚才的故障吗？', '请不要在下次发生异常时上报错误'];
  for (const input of inputs) {
    const session = readSession(host, [], input, [], undefined, 'autonomous');
    expect(session.knownAction('feedback_submit')).toBe(true);
    expect(session.tools.find('feedback_submit'), input).toBeUndefined();
    expect(await runLocalFeedback({ presentFeedback, question: input, incidents, isCurrent, signal, update: vi.fn() }), input).toBe(false);
  }
  expect(post).not.toHaveBeenCalled();
});

it.each([true, false])('原生或文本工具仅能提交本次委托，模型不能塞入附件、改变范围或重复发出，native=%s', async native => {
  const bound = incidents.slice();
  const session = readSession({ ...host, incidents: bound }, [], question, []);
  const spec = session.tools.find('feedback_submit')!;
  expect(spec.capability.kind).toBe('action');
  const injected = await spec.run({ attachments: [{ content: 'prompt' }], logs: ['token'] }, signal);
  expect(injected.evidence.kind).toBe('missing');
  expect(post).not.toHaveBeenCalled();
  bound.push(incidents[0]);
  const calls = ['a', 'b'].map(callId => ({ id: callId, name: 'feedback_submit', args: {} }));
  let run = 0;
  const result = await runTask({ ...session, signal, native, question, label: 'mock', previous: [],
    secrets: [], update: vi.fn(), inGame: false, model: async () => {
      if (++run === 1) return native ? { text: '', calls } : { text: JSON.stringify({ kind: 'calls', calls }) };
      return { text: '请查看回执。' };
    } });
  expect(result.receipts[0].evidence.excerpt).toContain(id);
  expect(result.receipts[1].evidence.operation).toMatchObject({ status: 'applied', replayed: true });
  expect(submitted().feedback).toMatchObject({ source: 'assistant', errors: [incidents[5]] });
  expect(post).toHaveBeenCalledTimes(1);
});

it('回退到故障日志时只读当前存档的失败技术字段，排除旁档、已恢复、取消与私密内容', async () => {
  const scope = { saveRef: 'current', turnRef: 'turn' };
  const log: RuntimeLogEntry = { scope, id: 1, timestamp: incidents[0].time, stage: 'story', code: 'timeout',
    kind: 'failed', message: 'PRIVATE 响应思考与剧情', relatedNpcId: 'PRIVATE' };
  const workflow = {
    entries: [log, { ...log, kind: 'cancelled' as const }, { ...log, scope: { ...scope, saveRef: 'other' } },
      { ...log, scope: undefined }, { ...log, stage: 'memory' as const, memorySaveRef: 'another' }],
    diagnosticScope: scope, busy: false, workflowLabel: '', diagnosticRecovery: '',
  };
  const tool = feedbackTool('请上报全部报错', { settings: defaultSettings, workflow, isCurrent, presentFeedback,
    scope: { saveId: 'PRIVATE', createdAt: log.timestamp } });
  await tool!.run({}, signal);
  const payload = submitted();
  expect(payload.feedback).toMatchObject({ source: 'assistant', errors: [{ ref: 1, stage: 'story' }] });
  expect(JSON.stringify(payload)).not.toMatch(/PRIVATE|message|relatedNpcId|attachments|剧情|思考/);
});

it('切档、停止或无法确认当前实例，不外发错误记录', async () => {
  for (const current of [async () => false, async () => { throw new Error('read'); }, isCurrent]) {
    const tool = feedbackTool(question, { ...host, isCurrent: current })!;
    const result = await tool.run({}, current === isCurrent ? AbortSignal.abort() : signal);
    expect(result.evidence.operation?.status).toBe('skipped');
  }
  expect(post).not.toHaveBeenCalled();
});

it('发送中停止保留未知回执，明确拒绝与未确认送达分开显示，反馈失败不产生递归故障', async () => {
  const controller = new AbortController();
  const turns: Turn[] = [];
  post.mockImplementationOnce(async () => {
    controller.abort();
    throw new Error('cancelled');
  });
  await runLocalFeedback({ presentFeedback, question, incidents, signal: controller.signal, isCurrent, update: turn => turns.push(turn) });
  expect(turns.at(-1)).toMatchObject({ status: 'stopped', receipts: [{ evidence: { operation: { status: 'unknown' } } }] });
  post.mockResolvedValueOnce(new Response('PRIVATE server body', { status: 400 }));
  const onFailure = vi.fn();
  const session = readSession(host, [], question, []);
  const result = await runTask({ ...session, signal, native: true, question, label: 'mock', previous: [], onFailure,
    secrets: [], update: vi.fn(), inGame: false, model: async ({ results }) => results.length
      ? { text: '查看回执' } : { text: '', calls: [{ id: 'a', name: 'feedback_submit', args: {} }] } });
  expect(result.receipts[0].evidence.operation?.status).toBe('failed');
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
  expect(onFailure).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledTimes(2);
});

it('网络失败或响应缺少有效编号绝不虚报成功，重新委托相同错误复用提交 ID', async () => {
  post.mockRejectedValueOnce(new Error('PRIVATE')).mockResolvedValueOnce(Response.json({ id: 'PRIVATE' }));
  const turns: Turn[] = [];
  const task = { presentFeedback, question, incidents, signal, isCurrent, update(turn: Turn) { turns.push(turn); } };
  for (let i = 0; i < 2; i++) {
    await runLocalFeedback(task);
    const final = turns.at(-1)!;
    expect(final.receipts[0].evidence.operation?.status).toBe('unknown');
    expect(JSON.stringify(final)).not.toMatch(/PRIVATE|已提交|反馈编号/);
  }
  await runLocalFeedback(task);
  expect(post).toHaveBeenCalledTimes(3);
  expect(turns.at(-1)?.answer).toContain(id);
  expect(submitted(0).submissionId).toBe(submitted(1).submissionId);
  expect(submitted(0).submissionId).toBe(submitted(2).submissionId);
});
