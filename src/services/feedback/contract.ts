import { isSafeModelOutput } from './outputSafety';
import { auxiliaryModelOperations } from '../ai/blackbookDiagnostic';
import { aiErrorCodes, isVariableStep } from '../ai/errors';
import { isEntityDependencyReason } from '../../domain/entityDependencyError';
import { isStoryRule } from '../../domain/storyDiagnostics';
import type { OpeningTimeFailureReason } from '../../domain/openingTime';
import { isDomainRule } from '../../executors/variableText/aggregateDiagnostics';
import { isWorldRule } from '../validation/worldDiagnostics';
import { configFields, safeConfigDiagnostic } from '../ai/configDiagnostic';
import { z } from 'zod';
import { buildVersionSchema, memoryDiagnosticSchema, memoryRecordCodes } from '../../domain/memories/diagnostics';
import { ProtocolSchema } from '../ai/configuration';
import { failureDiagnosticSchema, openingTimeDiagnosticSchema } from '../ai/failureDiagnostic';

export const feedbackPath = '/api/feedback';
export const feedbackAdminPath = '/admin/feedback';
export const feedbackBytes = 512 * 1024;
export const feedbackTextLimit = 4_000;
export const feedbackAttachmentLimit = 30_000;
export const feedbackAttachmentTotal = 60_000;
export const feedbackCategories = {
  suggestion: '功能建议',
  problem: '游戏问题',
  experience: '游玩体验',
  other: '其他反馈',
} as const;
export const feedbackStatuses = {
  pending: '待处理',
  reviewing: '处理中',
  fixed: '已修复',
  closed: '已关闭',
} as const;

export const categorySchema = z.enum(Object.keys(feedbackCategories) as (keyof typeof feedbackCategories)[]);
export const statusSchema = z.enum(Object.keys(feedbackStatuses) as (keyof typeof feedbackStatuses)[]);
export const feedbackSources = { manual: '玩家手动提交', assistant: '浮生受托提交', automatic: '系统自动上报' } as const;
export const feedbackClassifications = {
  program: '游戏程序异常', model: '模型输出异常', channel: '渠道异常', configuration: '玩家配置问题',
  save: '存档或地理数据异常', environment: '浏览器兼容异常', conflict: '时间依据冲突', unknown: '证据不足',
} as const;
export const feedbackSourceSchema = z.enum(Object.keys(feedbackSources) as (keyof typeof feedbackSources)[]);
export const feedbackClassificationSchema = z.enum(Object.keys(feedbackClassifications) as (keyof typeof feedbackClassifications)[]);
export type FeedbackSource = z.infer<typeof feedbackSourceSchema>;
export type FeedbackClassification = z.infer<typeof feedbackClassificationSchema>;

const openingClassifications: Record<OpeningTimeFailureReason, FeedbackClassification> = {
  opening_missing: 'model', opening_duplicate: 'model', opening_json: 'model', opening_format: 'model',
  opening_calendar: 'model', opening_year: 'model', opening_protocol: 'model', opening_reversed: 'model', opening_gap: 'model',
  opening_start_conflict: 'conflict', opening_clock_conflict: 'conflict', opening_offset: 'conflict',
  opening_zone_missing: 'save', opening_zone_invalid: 'save', opening_geography: 'save', opening_context: 'save', opening_legacy: 'save',
  opening_zone_unsupported: 'environment', opening_candidate: 'program',
  opening_timezone: 'unknown', opening_preflight: 'unknown', opening_unknown: 'unknown', opening_unrecognized: 'unknown',
};
/** Legacy time_data and opening_time_unavailable alone do not identify the source of a fault. */
export function timeClassification(code?: string, reason?: OpeningTimeFailureReason, domainRule?: unknown, storyRule?: unknown) {
  if (reason) return openingClassifications[reason];
  if (code !== 'time_data') return;
  const rule = storyRule ?? domainRule;
  if (rule === undefined || rule === 'opening_time_unavailable') return 'unknown';
  if (typeof rule === 'string' && Object.hasOwn(openingClassifications, rule)) return openingClassifications[rule as OpeningTimeFailureReason];
}
export const technicalErrorCodes: ReadonlySet<string> = new Set([
  ...aiErrorCodes, ...memoryRecordCodes, 'ALL_UPDATES_ISOLATED', 'TURN_TIME_REQUIRED', 'MISSING_SUMMARY',
  'REVISION_CONFLICT', 'DRAFT_CONFLICT', 'unknown', 'tool_failed', 'tool_protocol',
]);
export const feedbackErrorStages = { story: '正文生成', entities: '人物与实体', variables: '主角与现场', world: '场外与网络',
  workflow: '自动工作流', commit: '正式结算', memory: '记忆总结', assistant: '智能助手', storage: '存档读写', ...auxiliaryModelOperations } as const;
export const feedbackStageSchema = z.enum(Object.keys(feedbackErrorStages) as (keyof typeof feedbackErrorStages)[]);
const code = z.string().regex(/^[a-zA-Z0-9_]{1,64}$/);
const path = z.string().regex(/^[a-zA-Z0-9_.[\]*-]{1,160}$/);
const index = z.number().int().min(1).max(100_000);
const measured = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const base = {
  version: z.string().regex(/^[a-zA-Z0-9 ._+-]{1,40}$/),
  build: buildVersionSchema.optional(),
  browser: z.enum(['chrome', 'edge', 'firefox', 'safari', 'other']),
  device: z.enum(['desktop', 'phone', 'tablet', 'other']),
};
const attachmentFields = {
  attachmentStatus: z.enum(['attached', 'truncated', 'unavailable', 'omitted']).optional(),
  attachmentTime: z.iso.datetime().optional(),
};
const errorFields = z.strictObject({
  ...attachmentFields,
  ...z.object(configFields).partial().shape,
  ref: index,
  time: z.iso.datetime(),
  stage: feedbackStageSchema,
  code,
  classification: feedbackClassificationSchema.optional(),
  count: index.optional(),
  firstAt: z.iso.datetime().optional(),
  memory: memoryDiagnosticSchema.optional(),
  model: z.string().min(1).max(200).regex(/^[^\p{Cc}\p{Cf}]+$/u).optional(),
  protocol: ProtocolSchema.optional(),
  httpStatus: z.number().int().min(100).max(599).optional(),
  fieldPath: path.optional(),
  commandIndex: index.optional(),
  commandType: code.optional(),
  relatedCommandIndices: z.array(index).max(20).optional(),
  valuePath: path.optional(),
  expectedType: code.optional(),
  actualType: code.optional(),
  validationRule: code.optional(),
  domainRule: code.optional(),
  dependencyReason: z.custom(isEntityDependencyReason).optional(),
  storyRule: code.optional(),
  storyTag: z.enum(['thinking', '正文', '短期记忆', '变量规划', '行动选项', 'think', 'judge']).optional(),
  storyIssue: code.optional(),
  guideIndex: measured.optional(),
  actualCount: measured.optional(),
  minimumCount: measured.optional(),
  maximumCount: measured.optional(),
  worldRule: code.optional(),
  variableStep: code.optional(),
  diagnostic: failureDiagnosticSchema.optional(),
});
const error = errorFields.refine(entry => (entry.configRule === undefined && entry.configStage === undefined &&
  entry.configSource === undefined && entry.routeMode === undefined) ||
  ((entry.code === 'configuration' || entry.code === 'credentials') && !!safeConfigDiagnostic(entry)));
const attachment = z.strictObject({
  errorRef: index,
  content: z.string().min(1).max(feedbackAttachmentLimit).optional(),
  reasoning: z.string().min(1).max(feedbackAttachmentLimit).optional(),
  truncated: z.literal(true).optional(),
}).refine(value => value.content !== undefined || value.reasoning !== undefined);

const suggestion = z.strictObject({
  ...base,
  kind: z.literal('suggestion'),
  category: categorySchema,
  text: z.string().trim().min(1).max(feedbackTextLimit),
});
const report = z.strictObject({
  ...base,
  kind: z.literal('error'),
  source: feedbackSourceSchema.optional(),
  text: z.string().max(feedbackTextLimit).optional(),
  errors: z.array(error).min(1).max(50),
  attachments: z.array(attachment).min(1).max(50).optional(),
});

// Explicit allowlist. Future manual fields (including optional samples) never flow into unattended reports.
export const technicalError = errorFields.pick({
  ref: true, time: true, stage: true, protocol: true, httpStatus: true, count: true, firstAt: true,
}).extend({
  code: code.refine(value => technicalErrorCodes.has(value)),
  classification: feedbackClassificationSchema,
  domainRule: z.custom<string>(isDomainRule).optional(),
  storyRule: z.custom<string>(isStoryRule).optional(),
  worldRule: z.custom<string>(isWorldRule).optional(),
  variableStep: z.custom<string>(isVariableStep).optional(),
  // Never permit the full manual diagnostic (samples, model, upstream errors) in a technical report.
  diagnostic: z.strictObject({
    version: z.string().regex(/^V\d+\.\d+\.\d+$/),
    openingTime: openingTimeDiagnosticSchema,
  }).optional(),
});
const modelAttachment = z.strictObject({
  errorRef: index,
  content: z.string().min(1).max(feedbackAttachmentLimit).refine(value => value.length <= feedbackAttachmentLimit && isSafeModelOutput(value)),
  truncated: z.literal(true).optional(),
});
const technicalReport = report.pick({
  kind: true, source: true, build: true, browser: true, device: true,
}).extend({ version: z.string().regex(/^V\d+\.\d+\.\d+$/), errors: z.array(technicalError.extend(attachmentFields)),
  attachments: z.array(modelAttachment).optional() });

export const feedbackSchema = z.discriminatedUnion('kind', [suggestion, report]).superRefine((value, ctx) => {
  if (value.kind !== 'error') return;
  if (value.source === 'automatic' || value.source === 'assistant') {
    if (!technicalReport.safeParse(value).success) ctx.addIssue({ code: 'custom', message: 'Invalid technical report' });
    for (const row of value.errors) {
      const item = value.attachments?.find(a => a.errorRef === row.ref);
      const status = row.attachmentStatus;
      const at = row.attachmentTime;
      // Historical technical-only reports have neither attachment metadata nor content.
      if (item ? status !== (item.truncated ? 'truncated' : 'attached') || !at
        || Date.parse(at) < Date.parse(row.firstAt ?? row.time) || Date.parse(at) > Date.parse(row.time)
        || ['storage', 'workflow', 'commit'].includes(row.stage)
        : at !== undefined || status === 'attached' || status === 'truncated' || (status === 'omitted' && value.source !== 'assistant'))
        ctx.addIssue({ code: 'custom', message: 'Invalid model output reference' });
    }
  } else if ((value.attachments?.length ?? 0) > 6 || value.errors.some(error =>
    error.attachmentStatus || error.attachmentTime ||
    (error.stage === 'memory' ? !error.memory || error.memory.code !== error.code : error.memory !== undefined)))
    ctx.addIssue({ code: 'custom', message: 'Invalid memory diagnostic' });
  if (value.errors.some(error => error.firstAt && Date.parse(error.firstAt) > Date.parse(error.time)))
    ctx.addIssue({ code: 'custom', message: 'Invalid occurrence range' });
  if (value.errors.some((error, index) => error.ref !== index + 1)) ctx.addIssue({ code: 'custom', message: 'Invalid report references' });
  const refs = new Set<number>();
  let size = 0;
  for (const item of value.attachments ?? []) {
    if (refs.has(item.errorRef) || item.errorRef > value.errors.length) ctx.addIssue({ code: 'custom', message: 'Invalid attachment reference' });
    refs.add(item.errorRef);
    size += (item.content?.length ?? 0) + (item.reasoning?.length ?? 0);
  }
  if (size > feedbackAttachmentTotal) ctx.addIssue({ code: 'custom', message: 'Attachments exceed capacity' });
});
export const submissionIdSchema = z.uuid({ version: 'v4' });
export const feedbackSubmissionSchema = z.strictObject({ submissionId: submissionIdSchema, feedback: feedbackSchema });

export type FeedbackPayload = z.infer<typeof feedbackSchema>;
export type FeedbackReport = Extract<FeedbackPayload, { kind: 'error' }>;
export type FeedbackCategory = z.infer<typeof categorySchema>;
export type FeedbackStatus = z.infer<typeof statusSchema>;
