import { z } from 'zod';
import { feedbackErrorStages, technicalErrorCodes } from '../services/feedback/contract';
import { incidentFromLog, incidentSummary, submitIncidents, type Incident } from '../services/feedback/incidents';
import { FeedbackRequestError } from '../services/feedback/transport';
import { operation } from './actions';
import { feedback } from './assistantKnowledge';
import type { Turn } from './chatTypes';
import { spoken } from './requestedSources';
import type { ReadHost } from './session';
import { defineTool, type ToolOutput } from './tools';

const stages: Partial<Record<Incident['stage'], RegExp>> = {
  story: /正文/u, entities: /人物|实体/u, variables: /主角|现场/u, world: /场外/u,
  memory: /记忆|总结/u, workflow: /工作流/u, commit: /结算/u, storage: /存档/u,
  assistant: /助手|工具调用|你自己/u, 'blackbook-refresh': /小黑书刷新/u,
  'blackbook-posts': /小黑书帖子/u, 'system-shop-refresh': /系统商城/u,
};
const generation = new Set(['story', 'entities', 'variables', 'world']);
const ask = '你想反馈哪次故障？请在委托中说明出错的阶段、错误码或要上报最近几次。还没有发送。';

function requestedCount(text: string) {
  const count = /([一二两三四五六七八九十几\d]+)(?:次|条|份)/u.exec(text)?.[1];
  if (!count) return;
  if (count === '几') return 3;
  if (count === '两') return 2;
  if (/^\d+$/u.test(count)) return Number(count);
  return count.length === 1 ? '一二三四五六七八九十'.indexOf(count) + 1 : 0;
}

type Selection = { records: Incident[] } | { clarify: string };

// Only the player's current unquoted words can bind a report. Never inspect character
// prompts, tool arguments, prior assistant messages, or free-form error text for intent.
export function selectFeedback(question: string, incidents: readonly Incident[]): Selection | undefined {
  const text = spoken(question).replace(/[,。!]*(?:谢谢|辛苦了)[。!]*$/u, '');
  // A feedback noun, a question about sending, or a quoted command is not a delegation.
  const direct = /(?:^|请你?|帮我|替我|代我|给我|麻烦你?|劳烦你?)(?:直接|现在|马上|顺便|重新)?(?:上报|报送|反馈(?!记录|编号|结果|详情|历史)|提交(?:一下)?(?:错误|报错|日志|报告|反馈))/u;
  const fronted = /(?:把|将).+(?:上报|反馈|报送|提交)(?:一下|下|出去)?(?:吧|了吧)?[。!]*$/u;
  const recipient = /(?:反馈|提交|上报|发|交|报|转)给(?:作者|开发者|开发组|官方)(?:吧|一下)?[。!]*$/u;
  if (!direct.test(text) && !fronted.test(text) && !recipient.test(text)) return;
  if (/(?:反馈|提交|上报|报送)给/u.test(text) && !recipient.test(text)) return;
  const discussion = /自动|开关|功能|建议|更新|怎么|如何|哪里|是否|为什么|假如|比如|例如|如果|要是|假设|指令|示例|让我|让你|写着|说过|解释|说明|评价|查询|检查|看看|查一下|帮我写|多久|多长|可否|能否|怎样|什么|哪些|多少|需要|有什么|[?吗呢]/u;
  const withheld = /勿|暂不|先不|尚未|未经|莫要|不(?:要|用|能|想|必|许|准|再|需|可以|上报|提交|反馈)|别|禁止|暂缓|取消|没让|还没|已经|已(?:经)?(?:上报|反馈)|我(?:想|会|准备|自己|打算)?(?:把|将)/u;
  if (discussion.test(text) || withheld.test(text.replace(/(?:帮|替|代|给)我/gu, ''))) return;
  if (/附件|附上|全文|原文|完整|剧情|聊天|密钥|鉴权|个人信息|截图|正文内容|提示词|思考/u.test(text))
    return { clarify: '我只能代发脱敏技术报告。需要附加材料时，请在手动反馈中预览并选择。还没有发送。' };
  // A different addressee or conditional consent cannot authorize this endpoint.
  if (/给/u.test(text.replace(/给我(?:上报|反馈|提交)|给(?:作者|开发者|开发组|官方)/gu, '')) ||
    /预览|草拟|拟一|写一|先问|征得|同意|确认|等我|等到|以后再|下次|届时|再决定/u.test(text)) return { clarify: ask };
  if (/昨天|前天|上周|第.+(?:回合|次|条)|\d+:\d+|之前那|除了|先.+再/u.test(text))
    return { clarify: ask };

  const target = Object.entries(stages).filter(([, pattern]) => pattern.test(text)).map(([stage]) => stage);
  // Never silently discard a requested code and substitute the latest unrelated error.
  const statuses = text.match(/\d+/gu)?.filter(value => /^[1-5]\d\d$/u.test(value)) ?? [];
  const tokens = text.replace(/HTTP(?=\d)/giu, '').match(/[a-zA-Z_][a-zA-Z_0-9]*/gu) ?? [];
  const codes = tokens.filter(value => !/^(?:http|bug|npc|ai)$/iu.test(value));
  if (statuses.length > 1 || codes.length > 1 || codes.some(value => !technicalErrorCodes.has(value))) return { clarify: ask };
  const httpStatus = statuses[0];
  const code = /超时/u.test(text) ? 'timeout' : /流式中断/u.test(text) ? 'stream_interrupted' : codes[0];
  const count = requestedCount(text);
  const all = /全部|所有|每次|每条/u.test(text);
  const latest = /最近|最新|刚才|刚刚|方才|上一次|这次|本次|这条/u.test(text);
  if (target.length > 1 || (count !== undefined && (!count || count > 50 || all)) ||
    (!code && !httpStatus && !/报错|错误|故障|异常|失败|冲突|中断|(?:这个|这次|刚才的|刚刚的)问题|错误日志|运行日志|bug/iu.test(text)))
    return { clarify: ask };

  const rows = incidents.filter(row =>
    (!target.length || row.stage === target[0]) &&
    (target.length || !text.includes('生成') || generation.has(row.stage)) &&
    (!code || row.code === code) && (!httpStatus || row.httpStatus === Number(httpStatus)));
  if (!rows.length) return { clarify: '本页没有找到对应的故障记录，未发送反馈。你指的是哪个阶段的报错？' };
  if (rows.length > 1 && !latest && !count && !all) return { clarify: ask };
  const limit = all ? rows.length : count ?? 1;
  if (limit > 50) return { clarify: '记录超过单份报告的容量。请指定阶段或最近 50 条以内的范围，还没有发送。' };
  // Hosts provide a chronological snapshot. New failures during a request never replace its target.
  return { records: rows.slice(-limit) };
}

const title = '匿名错误反馈';

async function submit(records: Incident[], isCurrent: () => Promise<boolean>, signal: AbortSignal) {
  try {
    if (signal.aborted || !await isCurrent() || signal.aborted)
      return operation(title, 'skipped', [], '任务已停止或当前助手、存档已切换，未发送反馈。');
  } catch {
    return operation(title, 'skipped', [], '无法核实当前助手或存档，未发送反馈。');
  }
  try {
    const { id } = await submitIncidents(records, { signal });
    const labels = [...new Set(records.map(row => feedbackErrorStages[row.stage]))].join('、');
    return operation(title, 'applied', [{ path: '反馈编号', after: id }],
      `已向开发者提交 ${records.length} 条脱敏故障记录（${labels}），未附带原文。反馈编号：${id}`,
      records.map(row => row.time + ' · ' + incidentSummary(row)));
  } catch (error) {
    if (!signal.aborted && error instanceof FeedbackRequestError && !error.retryable)
      return operation(title, 'failed', [], '未能提交脱敏报告。可在手动反馈中检查要发送的内容。');
    return operation(title, 'unknown', [], '没有收到有效的反馈回执，无法确认是否送达。可稍后重新委托提交同一批记录。');
  }
}

function bind(records: Incident[], isCurrent: () => Promise<boolean>) {
  let pending: Promise<ToolOutput> | undefined;
  return defineTool(feedback, z.strictObject({}), async (_, signal) => {
    if (!pending) return pending = submit(records, isCurrent, signal);
    const result = await pending;
    const op = result.evidence.operation!;
    return { evidence: { ...result.evidence, operation: { ...op, replayed: true } } };
  });
}

export function feedbackTool(question: string, host: ReadHost) {
  if (!host.isCurrent) return;
  const view = host.scope && host.workflow;
  const rows = host.incidents ?? (view ? view.entries.flatMap(entry => {
    if ((entry.stage === 'memory' ? entry.memorySaveRef : entry.scope?.saveRef) !== view.diagnosticScope.saveRef) return [];
    return incidentFromLog(entry) ?? [];
  }) : []);
  const selection = selectFeedback(question, rows);
  if (selection && 'records' in selection) return bind(selection.records, host.isCurrent);
}

interface LocalFeedback {
  question: string;
  incidents: readonly Incident[];
  signal: AbortSignal;
  isCurrent(): Promise<boolean>;
  update(turn: Turn): void;
  previousRun?: Turn;
}

/** The same action works before any model or credential lookup, including during an outage. */
export async function runLocalFeedback({ question, incidents, isCurrent, signal, previousRun, update }: LocalFeedback) {
  const selection = selectFeedback(question, incidents);
  if (!selection) return false;
  const turn: Turn = { question, id: crypto.randomUUID(), answer: '', receipts: [], requests: 0, status: 'running' };
  if (previousRun) {
    const prior = previousRun.receipts.find(row => row.tool === feedback.id);
    update({ ...turn, status: 'done', receipts: previousRun.receipts,
      answer: prior?.evidence.excerpt ?? '重新生成不会再次执行操作。如需反馈，请重新委托。' });
    return true;
  }
  function display(output: ToolOutput, status: Turn['status']) {
    const { evidence } = output;
    update({ ...turn, status, answer: status === 'running' ? '' : evidence.excerpt,
      receipts: [{ ref: 'K1', tool: feedback.id, evidence }] });
  }
  if ('clarify' in selection) {
    display(operation(title, 'skipped', [], selection.clarify), 'done');
    return true;
  }
  display(operation(title, 'pending', [], '正在提交脱敏技术报告。'), 'running');
  const result = await bind(selection.records, isCurrent).run({}, signal);
  display(result, signal.aborted ? 'stopped' : 'done');
  return true;
}
