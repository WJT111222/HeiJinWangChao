import { z } from 'zod';
import { incidentFromLog, type Incident } from '../services/feedback/incidents';
import { submitDelegatedFeedback, type PresentFeedback } from './feedbackDelivery';
import { operation } from './actions';
import { feedback } from './assistantKnowledge';
import type { Turn } from './chatTypes';
import { selectFeedback } from './feedbackIntent';
import type { ReadHost } from './session';
import { defineTool, type ToolOutput } from './tools';

export { selectFeedback };

const title = '匿名错误反馈';

function bind(records: Incident[], isCurrent: (records: readonly Incident[]) => Promise<boolean>,
  present?: PresentFeedback, includeContent?: boolean) {
  let pending: Promise<ToolOutput> | undefined;
  return defineTool(feedback, z.strictObject({}), async (_, signal) => {
    if (!pending) return pending = submitDelegatedFeedback(records, isCurrent, signal, present, includeContent);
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
  if (selection && 'records' in selection) return bind(selection.records, host.isCurrent, host.presentFeedback, selection.includeContent);
}

interface LocalFeedback {
  question: string;
  incidents: readonly Incident[];
  signal: AbortSignal;
  isCurrent(records: readonly Incident[]): Promise<boolean>;
  update(turn: Turn): void;
  previousRun?: Turn;
  presentFeedback?: PresentFeedback;
  name?: string;
}

/** The same action works before any model or credential lookup, including during an outage. */
export async function runLocalFeedback({ question, incidents, isCurrent, signal, previousRun, update, presentFeedback, name }: LocalFeedback) {
  const selection = selectFeedback(question, incidents, name);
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
  display(operation(title, 'pending', [], '等待发送反馈，暂未取得回执。'), 'running');
  const result = await bind(selection.records, isCurrent, presentFeedback, selection.includeContent).run({}, signal);
  display(result, signal.aborted ? 'stopped' : 'done');
  return true;
}
