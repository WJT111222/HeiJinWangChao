import { feedbackErrorStages } from '../services/feedback/contract';
import { incidentSummary, previewIncidents, submitIncidents, type Incident } from '../services/feedback/incidents';
import { FeedbackRequestError } from '../services/feedback/transport';
import { operation } from './actions';
import type { ToolOutput } from './tools';

export interface PendingFeedback {
  seconds: number;
  paused: boolean;
  includeContent: boolean;
  attachments: number;
  count: number;
  tick(visible?: () => boolean): void;
  typing(value: boolean): void;
  omit(): void;
  cancel(): void;
}

export type PresentFeedback = (pending?: PendingFeedback) => void;
const title = '匿名错误反馈';
const skipped = (detail: string) => operation(title, 'skipped', [], detail);

// Only a mounted reminder advances the clock. Never persist the countdown, its callbacks or the response.
export function submitDelegatedFeedback(records: Incident[], isCurrent: (rows: readonly Incident[]) => Promise<boolean>,
  signal: AbortSignal, present?: PresentFeedback, includeContent = true): Promise<ToolOutput> {
  if (!present || signal.aborted) return Promise.resolve(skipped('任务已停止或无法展示提醒，未发送反馈。'));
  const attachments = previewIncidents(records, includeContent).attachments?.length ?? 0;
  return new Promise(resolve => {
    let seconds = 15, paused = false, checking = false, closed = false;
    function publish() {
      if (!closed) present?.({ seconds, paused, includeContent, attachments, count: records.length, tick, typing, omit, cancel });
    }
    function typing(value: boolean) {
      if (paused === value) return;
      paused = value;
      publish();
    }
    function omit() {
      includeContent = false;
      publish();
    }
    function close() {
      closed = true;
      signal.removeEventListener('abort', cancel);
      present?.();
    }
    function cancel() {
      if (closed) return;
      close();
      resolve(skipped('已取消本次反馈，没有发送。'));
    }
    async function tick(visible?: () => boolean) {
      if (closed || paused || checking || (visible && !visible())) return;
      if (seconds > 1) {
        seconds--;
        publish();
        return;
      }
      checking = true;
      let current = false;
      try { current = await isCurrent(records); } catch { /* Could not verify the selected save. */ }
      checking = false;
      // Input, cancellation and attachment removal still take effect during the async save/identity check.
      if (closed || paused || (visible && !visible())) return;
      if (signal.aborted || !current) {
        close();
        resolve(skipped('无法核实当前助手、存档或故障记录，未发送反馈。'));
        return;
      }
      close();
      try {
        const { id } = await submitIncidents(records, { signal, includeContent });
        const labels = [...new Set(records.map(row => feedbackErrorStages[row.stage]))].join('、');
        const summary = !includeContent ? '按你的要求未附带原文' : attachments
          ? `已附带 ${attachments} 份脱敏模型原文` : '原文不可用，仅提交诊断信息';
        resolve(operation(title, 'applied', [{ path: '反馈编号', after: id }],
          `已向开发者提交 ${records.length} 条故障记录（${labels}），${summary}。反馈编号：${id}`,
          records.map(row => row.time + ' · ' + incidentSummary(row))));
      } catch (error) {
        if (!signal.aborted && error instanceof FeedbackRequestError && !error.retryable)
          resolve(operation(title, 'failed', [], '未能提交脱敏报告。可在手动反馈中检查要发送的内容。'));
        else resolve(operation(title, 'unknown', [], '没有收到有效的反馈回执，无法确认是否送达。可稍后重新委托提交同一批记录。'));
      }
    }
    signal.addEventListener('abort', cancel, { once: true });
    publish();
  });
}
