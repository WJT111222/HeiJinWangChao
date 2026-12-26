import { z } from 'zod';
import { feedbackErrorStages } from '../services/feedback/contract';
import { incidentFromLog, incidentSummary, submitIncidents, type Incident } from '../services/feedback/incidents';
import { FeedbackRequestError } from '../services/feedback/transport';
import { operation } from './actions';
import { feedback } from './assistantKnowledge';
import type { Turn } from './chatTypes';
import { selectFeedback } from './feedbackIntent';
import type { ReadHost } from './session';
import { defineTool, type ToolOutput } from './tools';

export { selectFeedback };

const title = '匿名错误反馈';

async function submit(records: Incident[], isCurrent: (records: readonly Incident[]) => Promise<boolean>, signal: AbortSignal) {
  try {
    if (signal.aborted || !await isCurrent(records) || signal.aborted)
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

function bind(records: Incident[], isCurrent: (records: readonly Incident[]) => Promise<boolean>) {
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
  isCurrent(records: readonly Incident[]): Promise<boolean>;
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
