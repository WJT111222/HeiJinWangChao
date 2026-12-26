import type { z } from 'zod';
import type { RuntimeLogEntry } from '../../ui/game/runtimeLog';
import { safeAiError } from '../ai/errors';
import { openingTimeDiagnosticSchema, safeFailureDiagnostic } from '../ai/failureDiagnostic';
import { PRODUCT_VERSION } from '../../app/product';
import {
  feedbackAttachmentTotal, feedbackClassifications, feedbackErrorStages, feedbackSchema, submissionIdSchema, technicalError, technicalErrorCodes, timeClassification,
} from './contract';
import type { FeedbackClassification, FeedbackReport } from './contract';
import { fitModelOutput, linkedModelOutput, runtimeInfo } from './report';
import { isSafeModelOutput } from './outputSafety';
import { FeedbackRequestError, postFeedback } from './transport';

const incidentSchema = technicalError.omit({ ref: true });
export type Incident = z.infer<typeof incidentSchema>;

function classify(code: string, status?: number): FeedbackClassification {
  if (code === 'unknown' && status) {
    if (status >= 500 || status === 408 || status === 429) return 'channel';
    if (status === 401 || status === 403) return 'configuration';
  }
  if (['configuration', 'credentials', 'authorization', 'not_found', 'unsupported', 'parameter_adjusted',
    'rejected', 'MEMORY_BUDGET'].includes(code)) return 'configuration';
  if (['network', 'timeout', 'stream_interrupted', 'rate_limit', 'server', 'content_filter',
    'model_list_format', 'model_list_pagination'].includes(code)) return 'channel';
  if (['tool_protocol', 'empty', 'output_limit', 'schema_fields', 'data_integrity', 'amount_balance', 'time_data', 'invalid_json',
    'variable_text_syntax', 'invalid_output', 'event_entry', 'time_preflight', 'money_unit', 'permission',
    'MEMORY_OUTPUT', 'MISSING_SUMMARY', 'TURN_TIME_REQUIRED', 'ALL_UPDATES_ISOLATED'].includes(code)) return 'model';
  return 'program';
}

// Do not sanitize free text into a report. Only select finite enums and bounded technical data.
// Output is associated separately by object identity. Enumerating an incident never reveals its contents.
function project(stage: Incident['stage'], time: string, rawCode: unknown, status: unknown, protocol: unknown,
  details?: Partial<RuntimeLogEntry>): Incident | undefined {
  if (rawCode === 'cancelled') return;
  const fields = incidentSchema.shape;
  const code = typeof rawCode === 'string' && technicalErrorCodes.has(rawCode) ? rawCode : 'unknown';
  const timestamp = fields.time.safeParse(time);
  if (!timestamp.success) return;
  const httpStatus = fields.httpStatus.safeParse(status).data;
  const domainRule = fields.domainRule.safeParse(details?.domainRule).data;
  const storyRule = fields.storyRule.safeParse(details?.storyRule).data;
  const openingTime = openingTimeDiagnosticSchema.safeParse(details?.diagnostic?.openingTime).data;
  return incidentSchema.safeParse({
    stage, time: new Date(timestamp.data).toISOString(), code,
    classification: timeClassification(code, openingTime?.reason, domainRule, storyRule) ?? classify(code, httpStatus),
    httpStatus,
    protocol: fields.protocol.safeParse(protocol).data,
    storyRule, domainRule,
    ...(openingTime && { diagnostic: { version: PRODUCT_VERSION, openingTime } }),
    worldRule: fields.worldRule.safeParse(details?.worldRule).data,
    variableStep: fields.variableStep.safeParse(details?.variableStep).data,
  }).data;
}

const evidence = new WeakMap<Incident, NonNullable<ReturnType<typeof linkedModelOutput>>>();
function associate(incident: Incident | undefined, source: unknown) {
  const output = linkedModelOutput(source);
  if (incident && output) evidence.set(incident, output);
  return incident;
}

export function incidentFromLog(entry: RuntimeLogEntry): Incident | undefined {
  if (entry.kind !== 'failed' || entry.diagnostic?.retry?.recovered) return;
  return associate(project(entry.stage, entry.timestamp, entry.code ?? entry.memory?.code,
    entry.httpStatus ?? entry.memory?.httpStatus ?? entry.diagnostic?.httpStatus,
    entry.memory?.protocol ?? entry.diagnostic?.protocol, entry), entry);
}

export function incidentFromError(stage: 'assistant' | 'storage', failure: unknown): Incident | undefined {
  if (failure instanceof FeedbackRequestError || (failure instanceof Error && failure.name === 'AbortError')) return;
  const safe = safeAiError(failure);
  const diagnostic = safeFailureDiagnostic(failure);
  const raw = failure && typeof failure === 'object' ? failure as { code?: unknown; status?: unknown; httpStatus?: unknown } : {};
  return associate(project(stage, new Date().toISOString(), raw.code ?? safe.code,
    safe.status ?? raw.status ?? raw.httpStatus ?? diagnostic?.httpStatus, diagnostic?.protocol, { ...safe.details, diagnostic }), failure);
}

export function incidentSummary(item: Incident): string {
  return [feedbackErrorStages[item.stage], feedbackClassifications[item.classification], item.code,
    item.httpStatus && 'HTTP ' + item.httpStatus, item.protocol, item.storyRule, item.domainRule,
    item.diagnostic?.openingTime.reason, item.worldRule, item.variableStep].filter(Boolean).join(' · ');
}

export function incidentKey(item: Incident): string {
  return [item.stage, item.code, item.httpStatus, item.protocol, item.storyRule, item.domainRule,
    item.worldRule, item.variableStep, item.diagnostic?.openingTime.reason].join('|');
}

export function previewIncidents(incidents: readonly Incident[], includeContent = true): FeedbackReport {
  const rows = [...incidents].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  const attachments: NonNullable<FeedbackReport['attachments']> = [];
  const errors = rows.map((item, index): FeedbackReport['errors'][number] => {
    if (!incidentSchema.safeParse(item).success) throw new FeedbackRequestError(false, '没有可安全提交的技术报告。');
    return { ...item, ref: index + 1, attachmentStatus: includeContent ? 'unavailable' : 'omitted' };
  });
  if (includeContent) {
    // Allocate short replies first so they don't unnecessarily truncate a longer failure.
    const available = rows.flatMap((item, index) => {
      const output = evidence.get(item);
      return output ? [{ output, row: errors[index] }] : [];
    }).sort((a, b) => a.output.content.length - b.output.content.length);
    let remaining = feedbackAttachmentTotal;
    available.forEach(({ output, row }, index) => {
      const { content, truncated } = fitModelOutput(output, Math.floor(remaining / (available.length - index)));
      if (!isSafeModelOutput(content)) return;
      remaining -= content.length;
      row.attachmentStatus = truncated ? 'truncated' : 'attached';
      row.attachmentTime = row.time;
      attachments.push({ errorRef: row.ref, content, ...(truncated && { truncated }) });
    });
    attachments.sort((a, b) => a.errorRef - b.errorRef);
  }
  const report = feedbackSchema.safeParse({ ...runtimeInfo(), kind: 'error', source: 'assistant', errors,
    ...(attachments.length && { attachments }) });
  if (!report.success || report.data.kind !== 'error') throw new FeedbackRequestError(false, '没有可安全提交的技术报告。');
  return report.data;
}

// Repeating a delegation after an ambiguous response must return the same receipt.
const submissionIds = new Map<string, string>();
export async function submitIncidents(incidents: readonly Incident[], options: { signal?: AbortSignal; submissionId?: string; includeContent?: boolean } = {}) {
  const feedback = previewIncidents(incidents, options.includeContent);
  const key = JSON.stringify(feedback);
  const submissionId = options.submissionId ?? submissionIds.get(key) ?? crypto.randomUUID();
  if (!submissionIdSchema.safeParse(submissionId).success) throw new FeedbackRequestError(false, '提交标识无效。');
  if (options.signal?.aborted) throw new FeedbackRequestError(false, '已取消提交。');
  if (submissionIds.size >= 50 && !submissionIds.has(key)) submissionIds.delete(submissionIds.keys().next().value!);
  submissionIds.set(key, submissionId);
  return postFeedback({ submissionId, feedback }, options.signal);
}
