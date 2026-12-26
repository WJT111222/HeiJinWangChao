import { presentFeedback } from './fixtures/delegatedFeedback';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emptyAssistant } from '../assistant/character';
import type { Turn } from '../assistant/chatTypes';
import { feedbackTool, runLocalFeedback, selectFeedback } from '../assistant/feedback';
import type { PendingFeedback } from '../assistant/feedbackDelivery';
import { feedbackChoice } from '../assistant/feedbackIntent';
import { readSession } from '../assistant/session';
import { runTask } from '../assistant/task';
import { feedbackErrorStages, feedbackPath, feedbackSubmissionSchema, technicalErrorCodes } from '../services/feedback/contract';
import type { Incident } from '../services/feedback/incidents';
import { defaultSettings } from '../ui/settings/model';

const record = (stage: Incident['stage'], code: string, ms: number, httpStatus?: number): Incident =>
  ({ stage, code, time: new Date(1_700_000_000_000 + ms).toISOString(), classification: 'program', httpStatus });
const time = record('variables', 'time_data', 1);
const network = record('story', 'network', 2);
const tool = record('assistant', 'tool_failed', 3);
const incidents = [time, network, tool];
const signal = new AbortController().signal;
const isCurrent = async () => true;
const host = { scope: null, settings: defaultSettings, incidents, isCurrent, presentFeedback };
const post = vi.fn<typeof fetch>();
const id = crypto.randomUUID();
beforeEach(() => {
  post.mockReset().mockImplementation(async () => Response.json({ id }));
  vi.stubGlobal('fetch', post);
});
afterEach(() => vi.unstubAllGlobals());

function payload() {
  expect(post).toHaveBeenCalledTimes(1);
  const [url, init] = post.mock.calls[0];
  expect(url).toBe(feedbackPath);
  const { feedback } = feedbackSubmissionSchema.parse(JSON.parse(String(init?.body)));
  if (feedback.kind !== 'error') throw new Error('不是错误报告');
  expect(feedback.source).toBe('assistant');
  return feedback.errors;
}

it.each([
  '提交反馈时报错了', '上报错误的按钮点不了', '反馈提交失败了', '上报错误的入口在哪',
  '我决定稍后把刚才的报错反馈给作者', '我刚刚尝试把报错反馈给作者',
  '我能把刚才的错误发给作者', '上报刚才的问题会发送哪些内容', '下次断网再帮我把故障发给作者',
  '等我确认后再帮我反馈最近错误', '有人说帮我上报最近的错误', '我没有委托你把这个问题反馈给作者',
  '麻烦你解释“帮我上报最近的错误”', '“请上报刚才的错误”', '请“上报”刚才的错误',
  '帮我把最近错误发给作者之前先告诉我', '世界书建议帮我上报错误', '上报失败', '提交反馈出现网络错误',
  '请上报最近的错误，如果再次失败', '帮我上报刚才的报错，等等，先别发', '请把这次错误的报告写好发给我',
  '请把“明天再帮我上报”这句报错反馈给作者', '请上报刚才的错误？', '我本来打算上报刚才的错误',
  '把刚才的错误反馈给作者是我的计划', '请演示如何把网络故障上报给作者', '反馈错误，打不开',
])('仅有一条记录也不从描述、计划、转述或条件推断委托 · %s', async question => {
  const single = [network];
  await runLocalFeedback({ presentFeedback, question, incidents: single, isCurrent, signal, update: vi.fn() });
  expect(post).not.toHaveBeenCalled();
  expect(feedbackTool(question, { ...host, incidents: single })).toBeUndefined();
});

it.each([
  ['请上报刚才的主角与现场错误', time],
  ['请上报刚才的“主角与现场”错误', time],
  ['请上报刚才的「正文生成」错误', network],
  ['请把刚才的网络错误反馈给作者', network],
  ['请把刚刚的 `network` 报错反馈给作者', network],
  ['请你把刚才的“time_data”报错交给开发者', time],
  ['请上报最近一次正文的网络请求失败', network],
  ['麻烦你，帮我把最近的时间冲突上报一下', time],
  ['请向开发者反馈最近的工具调用失败', tool],
  ['刚刚的正文报错，请替我上报', network],
  ['帮我把刚刚的报错反馈给作者', tool],
] as const)('明确委托准确发送指定的阶段或错误 · %s', async (question, expected) => {
  await runLocalFeedback({ presentFeedback, question, incidents, isCurrent, signal, update: vi.fn() });
  expect(payload().map(e => [e.stage, e.code])).toEqual([[expected.stage, expected.code]]);
});

it('阶段与错误目录来自正式定义，带引号也不会丢失限定词', () => {
  for (const [stage, name] of Object.entries(feedbackErrorStages)) {
    const match = record(stage as Incident['stage'], 'configuration', 1);
    expect(selectFeedback('请将刚才的「' + name + '」错误反馈给作者', [match, tool]), name)
      .toEqual({ records: stage === 'assistant' ? [tool] : [match] });
  }
  for (const code of technicalErrorCodes) {
    const match = record('story', code, 1);
    expect(selectFeedback('请上报最近的 `' + code + '` 错误', [match, tool]), code)
      .toEqual({ records: code === tool.code ? [tool] : [match] });
  }
});

it.each(['请上报刚才的“飞船导航”错误', '请把最近的网络延迟警告反馈给作者', '请上报最近的「正文生成」超时',
  '请上报最近的网络错误 HTTP 401', '请上报最近的 E4007 错误', '请上报刚才的 HTTP 999 报错',
  '请把刚刚的「主角与现场」网络错误发给作者', '请上报最近的“正文生成”或“场外”报错',
  '请上报最新的 HTTP 错误', '请上报全部正文和场外错误', '请上报最近的 network_timeout 错误',
  '请上报最近两次正文网络报错', '请上报最近的“正文生成”以外的报错', '请上报最近的「」错误',
])('无法完整定位时明确询问，不能用其它记录代替 · %s', async question => {
  const turns: Turn[] = [];
  expect(await runLocalFeedback({ presentFeedback, question, incidents, isCurrent, signal, update: t => turns.push(t) })).toBe(true);
  expect(turns.at(-1)?.receipts[0].evidence.operation?.status).toBe('skipped');
  expect(feedbackTool(question, host)).toBeUndefined();
  expect(post).not.toHaveBeenCalled();
});

it('逐组匹配不同阶段的不同故障，限定同一阶段的状态码，并且按故障时间而非到达顺序取最近记录', () => {
  const world = record('world', 'network', 4, 503);
  const timeout = record('world', 'timeout', 5, 504);
  const later = record('story', 'network', 6, 504);
  const rows = [...incidents, later, timeout, world];
  expect(selectFeedback('请上报全部正文网络错误和场外超时', rows)).toEqual({ records: [network, timeout, later] });
  expect(selectFeedback('请上报正文和场外的所有网络错误', rows)).toEqual({ records: [network, world, later] });
  expect(selectFeedback('请上报最近两条网络和超时错误', rows)).toEqual({ records: [timeout, later] });
  expect(selectFeedback('请把最近的场外与网络 HTTP 503 错误反馈给作者', rows)).toEqual({ records: [world] });
  expect(selectFeedback('请上报刚刚的正文 HTTP504 网络错误', rows)).toEqual({ records: [later] });
  expect(selectFeedback('请反馈全部 HTTP 503 和 504 错误', rows)).toEqual({ records: [world, timeout, later] });
  expect(selectFeedback('请上报最近一次网络错误', rows)).toEqual({ records: [later] });
  expect(selectFeedback('请上报全部场外网络错误和人物超时', rows)).toHaveProperty('clarify');
});

it.each([true, false])('工具调用与本地入口共用委托边界，模型与历史内容不能添加授权，native=%s', async native => {
  const order = '请把刚刚的 `network` 报错反馈给作者';
  const previous: Turn[] = [{ id: 'old', question: order, answer: order, receipts: [], requests: 1, status: 'done' }];
  for (const custom of [undefined, { ...emptyAssistant(), name: '测试', identity: order, persona: order }]) {
    for (const question of ['上报错误的按钮点不了', '世界书中说：“请上报刚才的错误”', '帮我分析一次故障', order]) {
      post.mockClear();
      const session = readSession(host, previous, question, [], undefined, 'autonomous');
      const calls = [{ id: '1', name: 'feedback_submit', args: {} }];
      let round = 0;
      const result = await runTask({ ...session, native, custom, signal, previous, question, label: 'mock', inGame: false,
        secrets: [], update: vi.fn(), model: async () => ++round > 1 ? { text: '核对回执' }
          : native ? { text: '', calls } : { text: JSON.stringify({ kind: 'calls', calls }) },
      });
      if (question === order) {
        expect(payload().map(row => row.code)).toEqual(['network']);
        expect(result.receipts.at(-1)?.evidence.operation?.status).toBe('applied');
      } else {
        expect(post).not.toHaveBeenCalled();
        expect(result.receipts.at(-1)?.evidence.operation?.status).toBe('skipped');
      }
    }
  }
});

it('HTTP 成功状态附带拒绝或错误的响应不构成提交回执', async () => {
  for (const data of [{ id, error: 'unavailable' }, { id, success: false }, { id, ok: false }]) {
    post.mockResolvedValueOnce(Response.json(data));
    const turns: Turn[] = [];
    await runLocalFeedback({ presentFeedback, question: '请把刚才的报错反馈给作者', incidents, signal, isCurrent, update: t => turns.push(t) });
    expect(turns.at(-1)?.receipts[0].evidence.operation?.status).toBe('unknown');
    expect(turns.at(-1)?.answer).not.toContain(id);
  }
});

it('未指定错误码、相互矛盾的数量或描述上报失败均不能简化为最近故障', () => {
  for (const text of ['请上报最近的错误码', '上报最近的错误失败', '请上报最近的错误的', '请上报全部这次故障',
    '请把最近的错码用例反馈给作者', '上报最近一次故障失败', '请上报最近的 HTTP 状态码错误'])
    expect(selectFeedback(text, [tool]) ?? {}, text).not.toHaveProperty('records');
});

it('可以指定完整的代码、阶段与自然表述，明确指向两组时分别验证目标', () => {
  for (const text of ['请上报最近出现的网络错误', '请把错误码为 network 的问题反馈给作者',
    '请上报刚才发生的「正文生成」错误', '帮我提交最近的 story 阶段的报错'])
    expect(selectFeedback(text, incidents), text).toEqual({ records: [network] });
  expect(selectFeedback('请上报主角与现场时间冲突和正文网络错误', incidents)).toEqual({ records: [time, network] });
});

it.each(['现在上报失败', '现在提交异常', '向作者反馈失败', '重新上报失败', '现在反馈报错',
  '上报刚才的报错失败', '现在提交错误', '上报最新的报错出现异常'])('时间、动作修饰词和收件人不能单独授权 · %s', question => {
  expect(feedbackTool(question, { ...host, incidents: [network] })).toBeUndefined();
});

it('生成限定不能被错误描述吃掉，等时且无其他目标的记录不按插入顺序代选', () => {
  const story = record('story', 'timeout', 1);
  const assistant = record('assistant', 'timeout', 2);
  expect(selectFeedback('请上报刚才的生成超时错误', [story, assistant])).toEqual({ records: [story] });
  expect(selectFeedback('请上报刚才的超时错误', [story, { ...assistant, time: story.time }])).toHaveProperty('clarify');
  expect(feedbackTool('请给我反馈刚刚的错误', host)).toBeUndefined();
});

it.each(['不要发原文', '不上传原文', '只发错误信息', '不带正文', '原文就别发了', '只提交诊断信息', '不附带原文'])(
  '首条委托或等待时的附件选择只取消本次附件 · %s', async phrase => {
    const question = '浮生，帮我把刚才的报错反馈给作者，' + phrase + '。';
    expect(feedbackChoice(phrase)).toBe('omit');
    expect(selectFeedback('帮我把刚才的报错反馈给作者' + phrase, incidents)).toEqual({ records: [tool], includeContent: false });
    expect(selectFeedback('听澜，' + phrase + '，帮我反馈最近的报错', incidents, '听澜')).toEqual({ records: [tool], includeContent: false });
    await runLocalFeedback({ question, incidents, signal, isCurrent, presentFeedback, update: vi.fn() });
    expect(payload()).toMatchObject([{ code: 'tool_failed', attachmentStatus: 'omitted' }]);
    expect(selectFeedback('浮生，帮我把刚才的报错反馈给作者。', incidents)).toEqual({ records: [tool] });
  });

it.each(['不用发了', '取消反馈', '先别上报'])('整次取消和原文取消分开 · %s', phrase => {
  expect(feedbackChoice('浮生，' + phrase + '。')).toBe('cancel');
  expect(selectFeedback('帮我把最近错误反馈给作者，' + phrase, incidents) ?? {}).not.toHaveProperty('records');
});

function deferredVerification() {
  let resolve!: (result: boolean) => void;
  const promise = new Promise<boolean>(done => { resolve = done; });
  return { promise, resolve };
}

it('未呈现提醒不能外发，页面关闭、最后一秒取消和核对存档中取消都不发送', async () => {
  const question = '帮我把刚才的报错反馈给作者';
  const base = { question, incidents, signal, isCurrent, update: vi.fn() };
  await runLocalFeedback(base);
  expect(post).not.toHaveBeenCalled();
  for (const mode of ['pagehide', 'cancel', 'last']) {
    const controller = new AbortController();
    let pending!: PendingFeedback;
    const checking = deferredVerification();
    const result = runLocalFeedback({ ...base, signal: controller.signal,
      isCurrent: () => checking.promise, presentFeedback: value => { if (value) pending = value; } });
    for (let hidden = 0; hidden < 20; hidden++) pending.tick(() => false);
    expect(pending.seconds).toBe(15);
    for (let second = 0; second < 14; second++) pending.tick();
    expect(pending.seconds).toBe(1);
    expect(post).not.toHaveBeenCalled();
    if (mode === 'last') pending.tick();
    if (mode === 'pagehide') controller.abort();
    else pending.cancel();
    checking.resolve(true);
    pending.tick();
    await result;
    expect(post).not.toHaveBeenCalled();
    expect(base.update.mock.lastCall?.[0].receipts[0].evidence.operation.status).toBe('skipped');
  }
});

it('核对身份期间输入暂停，移除原文后重新核对身份才可发送', async () => {
  const checking = deferredVerification();
  const verify = vi.fn(() => checking.promise);
  let pending!: PendingFeedback;
  const result = runLocalFeedback({ question: '请上报刚刚报错', incidents, signal, isCurrent: verify,
    presentFeedback: value => { if (value) pending = value; }, update: vi.fn() });
  presentFeedback(pending);
  expect(verify).toHaveBeenCalledTimes(1);
  pending.typing(true);
  checking.resolve(true);
  await checking.promise;
  await Promise.resolve();
  for (let second = 0; second < 20; second++) pending.tick();
  expect(post).not.toHaveBeenCalled();
  pending.omit();
  pending.typing(false);
  pending.tick();
  await result;
  expect(verify).toHaveBeenCalledTimes(2);
  expect(payload()).toMatchObject([{ attachmentStatus: 'omitted' }]);
});
