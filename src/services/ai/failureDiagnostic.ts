import { blackbookDiagnosticSchema, blackbookSteps } from './blackbookDiagnostic';
import { unexpectedExceptionSchema } from './unexpectedException';
import { variableContextDiagnosticSchema } from './variableContextDiagnostic';
import { timeoutKinds } from '../../presets/tavern/timing';
import { z } from 'zod';
import { openingTimeMessage } from '../../domain/openingTimeDiagnostic';
import { openingTimeFailureReasons } from '../../domain/openingTime';
import { TimeZoneIdSchema } from '../../domain/cities/international';
import { isSupportedTimeZone } from '../../domain/localTime';
import { envelopeTreatments } from '../../domain/envelopeDiagnostics';
import { PRODUCT_VERSION } from '../../app/product';
import { modelIdSchema, ProtocolSchema } from './configuration';
import { browserCredentials } from './credentials';
import { manualRetryOnly, AiError, programFailureCodes } from './errors';
import type { AiErrorCode } from './errors';
import { redactInspection, requestInspections } from './inspection';
import { secretFor, type RequestSnapshot } from './snapshot';
import { failureResponseId, linkFailureResponse } from '../feedback/responseLink';
import { cleanFeedbackText, containsPrivateDump } from '../feedback/textSafety';
import { diagnosticSource, redactDiagnosticLinks } from './diagnosticSource';
import { responseErrorFields } from './responseContent';
import type { Settings } from '../../ui/settings/model';

/** 只记录实际看见的结构化标记。对不上白名单就是无法识别，没有字段就是未知。 */
export const upstreamClasses = [
  'overload', 'rate_limit', 'quota', 'authorization', 'model_missing', 'invalid_parameter', 'context_limit',
  'tool_incompatible', 'content_filter', 'internal', 'relay_timeout_suspected', 'unrecognized', 'unknown',
] as const;
export const failurePhases = [
  'request_build', 'preset_init', 'upstream_connect', 'awaiting_headers', 'awaiting_bytes',
  'upstream_read', 'upstream_error', 'tool_parse', 'wrapper_restore', 'story_validation',
  'candidate_save', 'commit_validation', 'unknown',
] as const;
export const retryStops = [
  'disabled', 'budget', 'cancelled', 'quota', 'relay_timeout', 'relay_manual', 'tavern_manual', 'program',
  'retry_after', 'not_retryable',
] as const;
const storyTagNames = ['thinking', '正文', '短期记忆', '变量规划', '行动选项'] as const;
const token = /^[A-Za-z0-9_.:-]{1,64}$/;
export const finishToken = /^(?:stop|end_turn|stop_sequence|eos|eos_token|length|output_limit|max_tokens|content_filter|sensitive|safety|refusal|prohibited_content|blocklist|spii|recitation|image_safety|model_armor|malformed_function_call|unexpected_tool_call|too_many_tool_calls|malformed_response|tool_calls|tool_use|unrecognized)$/;
const classByToken: Record<string, (typeof upstreamClasses)[number]> = {
  overloaded: 'overload', overloaded_error: 'overload', over_capacity: 'overload', server_overloaded: 'overload',
  rate_limit: 'rate_limit', rate_limit_exceeded: 'rate_limit', rate_limit_error: 'rate_limit', too_many_requests: 'rate_limit',
  insufficient_quota: 'quota', insufficient_quota_error: 'quota', billing_hard_limit_reached: 'quota',
  exceeded_current_quota_error: 'quota', insufficient_balance: 'quota', arrearage: 'quota',
  invalid_api_key: 'authorization', authentication_error: 'authorization', permission_error: 'authorization',
  model_not_found: 'model_missing', modelnotfound: 'model_missing', 'invalidendpointormodel.notfound': 'model_missing',
  invalid_parameter: 'invalid_parameter', unsupported_parameter: 'invalid_parameter',
  content_filter: 'content_filter', content_filter_error: 'content_filter',
  internal_error: 'internal', internal_server_error: 'internal', api_error: 'internal',
};
const programCodes = new Set<AiErrorCode>(programFailureCodes);
const timeoutNames: Record<(typeof timeoutKinds)[number], string> = {
    preparation: '请求准备', headers: '等待响应头', first_output: '等待首个有效输出',
    output_idle: '等待下一段有效输出', terminal_tail: '读取结束尾帧', wrapper_restore: '脚本恢复', total: '整次请求',
};
const phaseNames: Record<(typeof failurePhases)[number], string> = {
  request_build: '请求构建', preset_init: '预设脚本初始化', upstream_connect: '上游连接',
  awaiting_headers: '等待响应头', awaiting_bytes: '等待首个响应数据', upstream_read: '上游响应读取',
  upstream_error: '上游错误对象或 SSE 错误事件', tool_parse: '工具调用结果解析',
  wrapper_restore: '预设包装与正文还原', story_validation: '正文结构校验', candidate_save: '候选保存',
  commit_validation: '正式结算校验', unknown: '未知',
};
const classNames: Record<(typeof upstreamClasses)[number], string> = {
  overload: '服务过载', rate_limit: '临时限流', quota: '明确额度不足', authorization: '鉴权失败',
  model_missing: '模型不存在', invalid_parameter: '请求参数不合法', context_limit: '上下文超限', tool_incompatible: '工具调用不兼容',
  content_filter: '内容过滤', internal: '上游内部异常', relay_timeout_suspected: '疑似中转站超时',
  unrecognized: '无法识别的上游错误', unknown: '未知',
};
const stopNames: Record<(typeof retryStops)[number], string> = {
  disabled: '扩展自动重试未开启', budget: '自动重试次数已用完', cancelled: '玩家取消',
  quota: '明确额度不足', relay_timeout: '疑似中转超时，不自动重试',
  relay_manual: '必须手动处理的中转异常', tavern_manual: '必须手动处理的酒馆异常',
  program: '配置、权限或存档异常', retry_after: 'Retry-After 等待时间过长', not_retryable: '不符合自动重试条件',
};

const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const fieldKind = z.enum(['absent', 'null', 'string', 'array', 'object', 'number', 'boolean']);
const fieldShape = z.strictObject({ type: fieldKind, length: count.optional() });
// Only fixed categories, counts and presence flags may leave the parser. No provider strings.
const wrapperFrame = z.strictObject({
  eventNumber: count.positive().optional(), choices: count.optional(),
  role: z.enum(['absent', 'null', 'assistant', 'model', 'system', 'user', 'tool', 'empty', 'other']),
  content: fieldShape, reasoning: fieldShape, toolCalls: fieldShape.optional(),
  toolPosition: count.optional(), indexType: fieldKind.optional(),
  hasId: z.boolean().optional(), hasName: z.boolean().optional(), arguments: fieldShape.optional(),
  hasFinish: z.boolean(), afterFinish: z.boolean(),
});
const sample = z.string().max(80).optional();
const tagScan = z.strictObject({
  tag: z.enum(storyTagNames),
  required: z.boolean(),
  open: z.boolean(),
  close: z.boolean(),
  duplicate: z.boolean(),
  malformed: z.boolean(),
  nested: z.boolean().optional(),
  tagSample: sample,
  reasoningSample: z.literal(true).optional(),
  order: z.enum(['ok', 'early', 'missing', 'unknown']),
});
// No dates, location IDs, model-declared zones or free text. Reused at the anonymous feedback boundary.
const offset = z.string().regex(/^[+-](?:[01]\d|2[0-3]):[0-5]\d$/);
export const openingTimeDiagnosticSchema = z.strictObject({
  pending: z.boolean(),
  useVariableStage: z.boolean(),
  useWorldStage: z.boolean(),
  clockSource: z.enum(['story', 'variables', 'none']),
  reason: z.enum(openingTimeFailureReasons),
  clockCount: z.int().min(0).max(100_000).optional(),
  storyTimeAvailable: z.boolean().optional(),
  savedTimeZone: TimeZoneIdSchema.refine(isSupportedTimeZone).optional(),
  expectedOffset: offset.optional(),
  receivedOffset: offset.optional(),
});
export const failureDiagnosticSchema = z.strictObject({
  systemShopStep: z.enum(['preparation', 'request', 'json', 'products', 'save']).optional(),
  blackbook: blackbookDiagnosticSchema.optional(),
  exception: unexpectedExceptionSchema.optional(),
  variableContext: variableContextDiagnosticSchema.optional(),
  version: z.string().regex(/^[A-Za-z0-9 ._+-]{1,40}$/),
  build: z.union([z.string().regex(/^[0-9a-f]{40}$/), z.enum(['development', 'unavailable', 'unknown'])]).optional(),
  model: z.union([modelIdSchema, z.literal('unknown')]).optional(),
  protocol: ProtocolSchema.optional(),
  stream: z.boolean().optional(),
  preset: z.enum(['off', 'native', 'script']).optional(),
  relayEnabled: z.boolean().optional(),
  relayUsed: z.boolean().optional(),
  relayProbe: z.enum(['cors_blocked', 'reachable', 'timeout', 'cached']).optional(),
  automaticRelay: z.boolean().optional(),
  httpStatus: z.number().int().min(100).max(599).optional(),
  httpError: z.boolean().optional(),
  errorInBody: z.boolean().optional(),
  upstreamError: z.strictObject({
    code: z.union([z.string().max(80), z.number().int()]).optional(),
    type: z.string().max(80).optional(),
    status: z.union([z.string().max(80), z.number().int()]).optional(),
    message: z.string().max(300).optional(),
    sample: z.string().max(300).optional(),
  }).optional(),
  timeoutSeconds: count.optional(),
  timeoutKind: z.enum(timeoutKinds).optional(),
  idleTimeoutSeconds: count.optional(), totalTimeoutSeconds: count.optional(),
  firstByteMs: count.optional(), firstContentMs: count.optional(), firstReasoningMs: count.optional(),
  requestSentMs: count.optional(),
  firstArgumentsMs: count.optional(), lastProgressMs: count.optional(),
  readerEof: z.boolean().optional(), readError: z.boolean().optional(), wrapperComplete: z.boolean().optional(),
  terminalEvidence: z.enum(['json', 'done', 'eof', 'message_stop', 'finish_reason', 'quiet_after_finish', 'timeout']).optional(),
  elapsedMs: count.optional(),
  bodyWaitMs: count.optional(),
  requestChars: count.optional(),
  bytes: count.optional(),
  finishReason: z.string().regex(finishToken).optional(),
  jsonRepaired: z.literal(true).optional(),
  contentChars: count.optional(),
  reasoningChars: count.optional(),
  extractedChars: count.optional(),
  parseInputChars: count.optional(),
  removedActionLines: count.optional(),
  complete: z.boolean().optional(),
  phase: z.enum(failurePhases).optional(),
  openingTime: openingTimeDiagnosticSchema.optional(),
  upstreamClass: z.enum(upstreamClasses).optional(),
  upstreamCode: z.string().regex(token).optional(),
  upstreamType: z.string().regex(token).optional(),
  worldCommandBlock: z.strictObject({
    reason: z.enum(['tag_missing', 'json_syntax', 'schema', 'unknown_command']).optional(),
    recovered: z.enum(['unclosed_tag', 'bare_json']).optional(),
    startSample: sample,
    errorSample: z.string().max(40).optional(),
    contentTail: z.string().max(200).optional(),
    reasoningSample: z.literal(true).optional(),
  }).optional(),
  toolParse: z.strictObject({
    reason: z.enum(['wrapper_shape', 'missing_tool', 'ambiguous_tool', 'tool_identity', 'json_syntax', 'schema']),
    issue: z.enum([
      'role', 'legacy_call', 'tools_container', 'tool_type', 'index_missing', 'index_type', 'index_range',
      'duplicate_index', 'id_shape', 'name_shape', 'arguments_shape', 'arguments_size', 'content_size',
      'post_finish', 'finish_conflict', 'deferred_shape', 'incomplete_delivery',
      'duplicate_id', 'snapshot_conflict', 'duplicate_anonymous', 'block_type', 'block_state',
      'block_delta', 'unclosed_block',
    ]).optional(),
    frame: wrapperFrame.optional(),
    argumentsSample: sample,
  }).optional(),
  storyTags: z.array(tagScan).max(5).optional(),
  extractedTags: z.array(tagScan).max(5).optional(),
  parseTags: z.array(tagScan).max(5).optional(),
  reasoningTags: z.array(z.strictObject({ tag: z.enum(storyTagNames), present: z.boolean() })).max(5).optional(),
  envelope: z.array(z.enum(envelopeTreatments)).max(envelopeTreatments.length).optional(),
  storyEnvelope: z.array(z.enum(envelopeTreatments)).max(envelopeTreatments.length).optional(),
  recovery: z.strictObject({
    attempted: z.boolean(),
    rule: z.enum(['missing_body_delimiters', 'unclosed_tags', 'unclosed_blocks']).optional(),
    succeeded: z.boolean(),
    reason: z.enum(['not_needed', 'not_applicable', 'rule_mismatch', 'unknown']).optional(),
  }).optional(),
  retry: z.strictObject({
    extended: z.boolean(),
    attempt: z.number().int().min(1).max(20),
    max: z.number().int().min(0).max(3),
    eligible: z.boolean(),
    scheduled: z.boolean(),
    issued: z.boolean().optional(),
    stop: z.enum(retryStops).optional(),
    waitMs: count.optional(),
    recovered: z.boolean().optional(),
  }).optional(),
});
export type FailureDiagnostic = z.infer<typeof failureDiagnosticSchema>;

/** Hide complete credentials before selecting a tail from the model reply. */
export function diagnosticContentTail(text: string, secrets: readonly string[] = []) {
  return diagnosticSource(text, 'world', [...browserCredentials(), ...secrets])?.slice(-200).replace(/^[\uDC00-\uDFFF]/u, '');
}

/** One budget per diagnostic or upload. Count UTF-8 bytes, including JSON escaping. */
export function diagnosticSampleBudget(sanitize: (value: string) => string | undefined) {
  let remaining = 1024;
  const encoder = new TextEncoder();
  return (value: string | undefined, limit = 80) => {
    if (!value || !remaining) return undefined;
    const safe = sanitize(value);
    if (!safe) return undefined;
    let result = '';
    for (const char of safe) {
      const bytes = encoder.encode(JSON.stringify(char).slice(1, -1)).length;
      if (result.length + char.length > limit || bytes > remaining) break;
      result += char;
      remaining -= bytes;
    }
    return result || undefined;
  };
}

type SampleFields = Pick<FailureDiagnostic, 'storyTags' | 'extractedTags' | 'parseTags' | 'worldCommandBlock' | 'toolParse'>;
function boundSamples<T extends SampleFields>(diagnostic: T, take: ReturnType<typeof diagnosticSampleBudget>, reasoning = true,
  secrets: readonly string[] = browserCredentials()): T {
  const next = { ...diagnostic };
  for (const field of ['storyTags', 'extractedTags', 'parseTags'] as const) {
    if (next[field]) next[field] = next[field].map(tag => tag.tagSample ? { ...tag,
      tagSample: reasoning || (!tag.reasoningSample && tag.tag !== 'thinking') ? take(diagnosticSource(tag.tagSample, 'story', secrets)) : undefined,
    } : tag);
  }
  const world = next.worldCommandBlock;
  if (world) next.worldCommandBlock = { ...world,
    contentTail: reasoning || !world.reasoningSample ? take(world.contentTail && diagnosticSource(world.contentTail, 'world', secrets), 200) : undefined,
    startSample: reasoning || !world.reasoningSample ? take(world.startSample && diagnosticSource(world.startSample, 'world', secrets)) : undefined,
    errorSample: reasoning || !world.reasoningSample ? take(world.errorSample && diagnosticSource(world.errorSample, 'world', secrets), 40) : undefined,
  };
  const tool = next.toolParse;
  // A malformed argument envelope cannot reliably separate prose from thinking fields.
  if (tool) next.toolParse = { ...tool, argumentsSample: reasoning && tool.reason !== 'wrapper_shape'
    ? take(tool.argumentsSample && diagnosticSource(tool.argumentsSample, 'tool', secrets)) : undefined };
  return next;
}
type RetryDecision = { action: 'wait'; ms: number; retryIndex: number; max: number; reason: string }
  | { action: 'stop'; reason: 'budget' | 'not_retryable' | 'retry_after' };

const attached = new WeakMap<object, FailureDiagnostic>();

function defined<T extends object>(patch: T): Partial<T> {
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as Partial<T>;
}
function observedBuild(): NonNullable<FailureDiagnostic['build']> {
  const value = import.meta.env.VITE_FEEDBACK_BUILD;
  if (value === 'development' || value === 'unavailable' || value === 'unknown') return value;
  return typeof value === 'string' && /^[0-9a-f]{40}$/.test(value) ? value : 'unknown';
}
const urlText = /[a-z][a-z0-9+.-]*:\/\//i;
function knownCode(token: string) {
  const key = token.toLowerCase();
  return Object.hasOwn(classByToken, key) ? key : undefined;
}
type UpstreamError = NonNullable<FailureDiagnostic['upstreamError']>;
const lacksExplicitUpstreamClass = (value: FailureDiagnostic['upstreamClass']) =>
  value === undefined || value === 'unknown' || value === 'unrecognized';
function clipChars(value: string, limit: number) {
  let result = '';
  for (const char of value) {
    if (result.length + char.length > limit) break;
    result += char;
  }
  return result;
}
function clipUtf8(value: string, limit: number) {
  const encoder = new TextEncoder();
  let result = '', bytes = 0;
  for (const char of value) {
    const size = encoder.encode(char).length;
    if (bytes + size > limit) break;
    result += char;
    bytes += size;
  }
  return result;
}
function sanitizeUpstreamText(value: string, secrets: readonly string[] = [], sanitize?: (value: string) => string | undefined) {
  const source = diagnosticSource(value, 'error', [...browserCredentials(), ...secrets]);
  if (source === undefined) return undefined;
  const cleaned = redactDiagnosticLinks(source);
  const approved = sanitize ? sanitize(cleaned) : cleaned;
  return approved === undefined ? undefined : redactDiagnosticLinks(redactInspection(cleanFeedbackText(approved), secrets));
}
function sanitizeUpstreamError(value: UpstreamError | undefined, secrets: readonly string[] = [], sanitize?: (value: string) => string | undefined) {
  if (!value) return undefined;
  const textField = (item: string | undefined, limit: number) => typeof item === 'string'
    ? clipChars(sanitizeUpstreamText(item, secrets, sanitize) ?? '', limit) || undefined : undefined;
  const scalarField = (item: string | number | undefined, limit: number) => typeof item === 'number' && Number.isSafeInteger(item)
    ? item : textField(typeof item === 'string' ? item : undefined, limit);
  const code = scalarField(value.code, 80), type = textField(value.type, 80), status = scalarField(value.status, 80);
  const message = textField(value.message, 300);
  const sample = typeof value.sample === 'string' ? clipUtf8(sanitizeUpstreamText(value.sample, secrets, sanitize) ?? '', 300) || undefined : undefined;
  return code !== undefined || type !== undefined || status !== undefined || message !== undefined || sample !== undefined
    ? { code, type, status, message, sample } : undefined;
}
/** 模型名沿用配置校验。同时对照当前本地密钥和本次请求快照里的凭证；任一命中就丢掉这一项。 */
export function publishDiagnosticModel(model: string, sanitize?: (value: string) => string | undefined, secrets?: readonly string[]) {
  if (model === 'unknown') return 'unknown';
  if (containsPrivateDump(model) || urlText.test(model) || !modelIdSchema.safeParse(model).success) return undefined;
  const cleaned = redactInspection(cleanFeedbackText(model), [...browserCredentials(), ...(secrets ?? [])]);
  if (cleaned !== model) return undefined;
  const ids = requestInspections.getSnapshot().flatMap(record => [record.scope?.saveId, record.id, record.scope?.responseId])
    .filter((id): id is string => Boolean(id && id.length >= 6));
  if (ids.some(id => model.includes(id))) return undefined;
  if (sanitize && sanitize(model) !== model) return undefined;
  return model;
}
function acceptDiagnostic(value: Record<string, unknown>) {
  const current = { ...value };
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const parsed = failureDiagnosticSchema.safeParse(current);
    if (parsed.success) return parsed.data;
    const key = parsed.error.issues[0]?.path?.[0];
    if (typeof key !== 'string' || !Object.hasOwn(current, key)) return undefined;
    delete current[key];
  }
  return undefined;
}
export function readFailureDiagnostic(error: unknown) {
  return typeof error === 'object' && error !== null ? attached.get(error) : undefined;
}
// The response inspector and retry notices read AiError.message directly.
function rememberDiagnostic(error: object, diagnostic: FailureDiagnostic) {
  attached.set(error, diagnostic);
  if (error instanceof AiError && diagnostic.openingTime) error.message = openingTimeMessage(diagnostic.openingTime);
}

export function carryFailureDiagnostic(from: unknown, to: unknown) {
  const responseId = failureResponseId(from);
  if (responseId) linkFailureResponse(to, responseId);
  const diagnostic = readFailureDiagnostic(from);
  if (!diagnostic || typeof to !== 'object' || to === null || to === from) return;
  if (!readFailureDiagnostic(to)) rememberDiagnostic(to, diagnostic);
  else attachFailureDiagnostic(to, diagnostic);
}
export function diagnosticSecrets(snapshot: RequestSnapshot) {
  try { return [secretFor(snapshot)]; }
  catch { return []; }
}
export function attachFailureDiagnostic(error: unknown, patch: Partial<FailureDiagnostic>, secrets?: readonly string[]) {
  if (typeof error !== 'object' || error === null) return;
  const previous = attached.get(error);
  const retry = patch.retry || previous?.retry ? { ...previous?.retry, ...defined(patch.retry ?? {}) } : undefined;
  const preferred = typeof patch.model === 'string' ? patch.model : previous?.model;
  const model = typeof preferred === 'string' ? publishDiagnosticModel(preferred, undefined, secrets) : undefined;
  const keptModel = model ?? (preferred !== previous?.model && previous?.model ? publishDiagnosticModel(previous.model, undefined, secrets) : undefined);
  const upstreamCode = knownCode(patch.upstreamCode ?? previous?.upstreamCode ?? '');
  const upstreamType = knownCode(patch.upstreamType ?? previous?.upstreamType ?? '');
  const candidate = {
    version: PRODUCT_VERSION,
    build: observedBuild(),
    ...previous,
    ...defined(patch),
    ...(keptModel ? { model: keptModel } : {}),
    ...(retry ? { retry } : {}),
    ...(patch.storyTags ? { storyTags: patch.storyTags } : {}),
    ...(patch.extractedTags ? { extractedTags: patch.extractedTags } : {}),
    ...(patch.parseTags ? { parseTags: patch.parseTags } : {}),
    ...(patch.reasoningTags ? { reasoningTags: patch.reasoningTags } : {}),
    ...(patch.recovery ? { recovery: patch.recovery } : {}),
    ...(upstreamCode ? { upstreamCode } : {}),
    ...(upstreamType && upstreamType !== upstreamCode ? { upstreamType } : {}),
  } as FailureDiagnostic;
  const upstreamError = sanitizeUpstreamError(candidate.upstreamError, secrets);
  if (upstreamError) candidate.upstreamError = upstreamError;
  else delete candidate.upstreamError;
  const elapsed = safeCount(candidate.elapsedMs), firstByte = safeCount(candidate.firstByteMs), bytes = safeCount(candidate.bytes);
  if (elapsed !== undefined && firstByte !== undefined && elapsed >= firstByte) candidate.bodyWaitMs = elapsed - firstByte;
  const sent = safeCount(candidate.requestSentMs);
  const firstByteWaitMs = sent !== undefined && firstByte !== undefined && firstByte >= sent ? firstByte - sent : 0;
  const responseWaitMs = Math.max(firstByteWaitMs, candidate.bodyWaitMs ?? 0);
  const suspectedRelayTimeout = lacksExplicitUpstreamClass(candidate.upstreamClass)
    && candidate.httpStatus === 200 && candidate.errorInBody === true && responseWaitMs > 120_000
    && bytes !== undefined && bytes < 2048;
  if (suspectedRelayTimeout) candidate.upstreamClass = 'relay_timeout_suspected';
  const merged = acceptDiagnostic(boundSamples(candidate, diagnosticSampleBudget(value => value), true,
    [...browserCredentials(), ...(secrets ?? [])]));
  if (!merged) return;
  if (!keptModel) delete merged.model;
  if (!upstreamCode) delete merged.upstreamCode;
  if (!upstreamType || upstreamType === upstreamCode) delete merged.upstreamType;
  const parsed = failureDiagnosticSchema.safeParse(merged);
  if (parsed.success) {
    rememberDiagnostic(error, parsed.data);
    if (suspectedRelayTimeout && error instanceof AiError) {
      const requestElapsedMs = Math.max(0, parsed.data.elapsedMs === undefined ? parsed.data.bodyWaitMs ?? 0
        : parsed.data.elapsedMs - (parsed.data.requestSentMs ?? 0));
      error.message = `中转站在约 ${Math.round(requestElapsedMs / 1000)} 秒后返回错误，疑似超时。建议开启流式传输或缩短上下文。`;
    }
  }
}
export function safeFailureDiagnostic(error: unknown) {
  const current = readFailureDiagnostic(error);
  return current && failureDiagnosticSchema.safeParse(current).success ? current : undefined;
}
/** 上报前再过一遍脱敏。某个文本字段不合格就去掉它，其余诊断保留。 */
export function presentFailureDiagnostic(diagnostic: FailureDiagnostic | undefined, sanitize?: (value: string) => string | undefined,
  take: ReturnType<typeof diagnosticSampleBudget> = () => undefined, reasoning = false) {
  if (!diagnostic) return undefined;
  const model = diagnostic.model ? publishDiagnosticModel(diagnostic.model, sanitize) : undefined;
  const upstreamCode = diagnostic.upstreamCode ? knownCode(diagnostic.upstreamCode) : undefined;
  const upstreamType = diagnostic.upstreamType ? knownCode(diagnostic.upstreamType) : undefined;
  const next = boundSamples(diagnostic, take, reasoning);
  const upstreamError = sanitizeUpstreamError(diagnostic.upstreamError, [], sanitize);
  if (upstreamError) {
    const message = upstreamError.message && (reasoning || !hasDiagnosticReasoning(upstreamError.message))
      ? take(upstreamError.message, 300) : undefined;
    const sample = upstreamError.sample && (reasoning || !hasDiagnosticReasoning(upstreamError.sample))
      ? take(upstreamError.sample, 300) : undefined;
    const bounded = { code: upstreamError.code, type: upstreamError.type, status: upstreamError.status, message, sample };
    if (Object.values(bounded).some(value => value !== undefined)) next.upstreamError = bounded;
    else delete next.upstreamError;
  } else delete next.upstreamError;
  if (model) next.model = model;
  else delete next.model;
  if (upstreamCode) next.upstreamCode = upstreamCode;
  else delete next.upstreamCode;
  if (upstreamType && upstreamType !== upstreamCode) next.upstreamType = upstreamType;
  else delete next.upstreamType;
  return failureDiagnosticSchema.safeParse(next).success ? next : acceptDiagnostic(next);
}

function tokenOf(value: unknown) {
  return typeof value === 'string' && token.test(value) ? value : undefined;
}
// Some providers report context overflow only in the error message. Never publish the message itself.
function contextLimitReported(tokens: string[], message?: string) {
  if (tokens.some(code => ['context_length_exceeded', 'context_window_exceeded', 'prompt_too_long', 'input_too_long'].includes(code.toLowerCase()))) return true;
  const note = message?.slice(0, 300).toLowerCase() ?? '';
  return note.includes('maximum context length') || note.includes('context length exceeded') ||
    note.includes('context window exceeded') || note.includes('prompt is too long') ||
    (note.includes('input token count') && note.includes('exceeds the maximum number of tokens'));
}
function classFromMessage(message: string | undefined): (typeof upstreamClasses)[number] | undefined {
  if (!message) return undefined;
  if (/\b(?:quota|insufficient balance|billing limit|out of credits)\b/i.test(message)) return 'quota';
  if (/\b(?:rate[ _-]?limit(?:ed)?|too many requests|request limit)\b/i.test(message)) return 'rate_limit';
  if (/\b(?:context[ _-]?(?:length|window)|maximum context|too many tokens)\b/i.test(message)) return 'invalid_parameter';
  if (/\b(?:safety|content[ _-]?filter|moderation|safety policy)\b/i.test(message)) return 'content_filter';
  // A message alone cannot establish a relay timeout; use the existing internal category until timing confirms it.
  if (/\b(?:timeout|timed out|time out|deadline)\b/i.test(message)) return 'internal';
  return undefined;
}
/** 从错误对象提取短字段；只有明确错误对象或错误事件才分类。 */
export function classifyUpstreamPayload(value: unknown, observed: {
  transport: 'json' | 'sse' | 'http'; httpStatus?: number; errorEvent?: boolean; metadataOnly?: boolean;
  requestSentMs?: number; firstByteMs?: number; elapsedMs?: number; bytes?: number;
}, secrets: readonly string[] = []): Partial<FailureDiagnostic> {
  let parsed = value;
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value) as unknown; } catch { parsed = undefined; }
  }
  const data = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined;
  // Classification remains available to retry decisions, even when the source
  // would be unsafe to put in the diagnostic or feedback preview.
  const error = responseErrorFields(parsed, { classificationOnly: true });
  const upstreamError = observed.metadataOnly ? undefined : sanitizeUpstreamError(responseErrorFields(parsed), secrets);
  const tokens = [error?.code, error?.type, error?.status, data?.code, data?.type].map(tokenOf).filter((item): item is string => Boolean(item));
  let upstreamClass: (typeof upstreamClasses)[number] | undefined;
  let upstreamCode: string | undefined;
  for (const item of tokens) {
    const code = knownCode(item);
    const known = code ? classByToken[code] : undefined;
    if (known) { upstreamClass = known; upstreamCode = code; break; }
  }
  const errorInBody = Boolean(data?.error || data?.errors || data?.type === 'error' || observed.errorEvent
    || Array.isArray(parsed) && error && !error.plainText);
  if (observed.metadataOnly && observed.transport !== 'sse' && (errorInBody || observed.transport === 'http') &&
      (!upstreamClass || upstreamClass === 'invalid_parameter') && contextLimitReported(tokens, error?.message))
    upstreamClass = 'context_limit';
  if (!upstreamClass && errorInBody) {
    const message = error?.message;
    const textForClassification = message && clipChars(redactDiagnosticLinks(redactInspection(cleanFeedbackText(message), browserCredentials()))
      .replace(/\bsk-[A-Za-z0-9_-]+/gi, '[凭证已隐藏]'), 300);
    upstreamClass = classFromMessage(textForClassification) ?? (tokens.length ? 'unrecognized' : 'unknown');
  }
  const upstreamType = tokens.map(item => knownCode(item)).find(code => code && code !== upstreamCode);
  const httpStatus = typeof observed.httpStatus === 'number' && observed.httpStatus >= 100 && observed.httpStatus <= 599 ? observed.httpStatus : undefined;
  const elapsed = safeCount(observed.elapsedMs), firstByte = safeCount(observed.firstByteMs);
  const bytes = safeCount(observed.bytes);
  const bodyWaitMs = elapsed !== undefined && firstByte !== undefined && elapsed >= firstByte ? elapsed - firstByte : undefined;
  const sent = safeCount(observed.requestSentMs);
  const firstByteWaitMs = sent !== undefined && firstByte !== undefined && firstByte >= sent ? firstByte - sent : 0;
  const responseWaitMs = Math.max(firstByteWaitMs, bodyWaitMs ?? 0);
  if (lacksExplicitUpstreamClass(upstreamClass) && httpStatus === 200 && errorInBody && responseWaitMs > 120_000
    && bytes !== undefined && bytes < 2048) upstreamClass = 'relay_timeout_suspected';
  return {
    ...(upstreamClass ? { upstreamClass, phase: 'upstream_error' as const } : {}),
    ...(upstreamCode ? { upstreamCode } : {}),
    ...(upstreamType ? { upstreamType } : {}),
    ...(errorInBody ? { errorInBody: true } : {}),
    ...(upstreamError && errorInBody ? { upstreamError } : {}),
    ...(bodyWaitMs !== undefined ? { bodyWaitMs } : {}),
    ...(elapsed !== undefined ? { elapsedMs: elapsed } : {}),
    ...(sent !== undefined ? { requestSentMs: sent } : {}),
    ...(firstByte !== undefined ? { firstByteMs: firstByte } : {}),
    ...(bytes !== undefined ? { bytes } : {}),
    ...(httpStatus !== undefined ? { httpStatus, httpError: httpStatus < 200 || httpStatus >= 300 } : {}),
  };
}

const safeCount = (value: number | undefined) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
/** 补上这次请求已经观察到的事实。已有的上游分类和环节不被后来的笼统信息覆盖。 */
export function attachObservedRequest(error: unknown, observed: {
  model?: string; protocol?: FailureDiagnostic['protocol']; stream?: boolean; preset?: FailureDiagnostic['preset'];
  relayEnabled?: boolean; relayUsed?: boolean; httpStatus?: number; timeoutSeconds?: number; elapsedMs?: number;
  relayProbe?: FailureDiagnostic['relayProbe']; automaticRelay?: boolean;
  requestSentMs?: number; firstByteMs?: number; bytes?: number; requestChars?: number; finishReason?: string; complete?: boolean; phase?: FailureDiagnostic['phase']; errorInBody?: boolean;
  contentChars?: number; reasoningChars?: number; parseInputChars?: number;
}, secrets?: readonly string[]) {
  const existing = readFailureDiagnostic(error);
  const finish = observed.finishReason?.toLowerCase();
  const finishReason = finish && finishToken.test(finish) ? finish : finish ? 'unrecognized' as const : undefined;
  const httpStatus = typeof observed.httpStatus === 'number' && observed.httpStatus >= 100 && observed.httpStatus <= 599
    ? Math.trunc(observed.httpStatus) : undefined;
  attachFailureDiagnostic(error, {
    ...(observed.model ? { model: observed.model } : {}),
    ...(observed.protocol ? { protocol: observed.protocol } : {}),
    ...(observed.stream !== undefined ? { stream: observed.stream } : {}),
    ...(observed.preset ? { preset: observed.preset } : {}),
    ...(observed.relayEnabled !== undefined ? { relayEnabled: observed.relayEnabled } : {}),
    ...(observed.relayUsed !== undefined ? { relayUsed: observed.relayUsed } : {}),
    ...(observed.relayProbe ? { relayProbe: observed.relayProbe } : {}),
    ...(observed.automaticRelay !== undefined ? { automaticRelay: observed.automaticRelay } : {}),
    ...(httpStatus !== undefined && existing?.httpStatus === undefined ? { httpStatus, httpError: httpStatus < 200 || httpStatus >= 300 } : {}),
    ...(safeCount(observed.timeoutSeconds) !== undefined ? { timeoutSeconds: safeCount(observed.timeoutSeconds) } : {}),
    ...(safeCount(observed.elapsedMs) !== undefined ? { elapsedMs: safeCount(observed.elapsedMs) } : {}),
    ...(safeCount(observed.requestSentMs) !== undefined ? { requestSentMs: safeCount(observed.requestSentMs) } : {}),
    ...(safeCount(observed.firstByteMs) !== undefined && existing?.firstByteMs === undefined ? { firstByteMs: safeCount(observed.firstByteMs) } : {}),
    ...(safeCount(observed.bytes) !== undefined ? { bytes: safeCount(observed.bytes) } : {}),
    ...(safeCount(observed.requestChars) !== undefined ? { requestChars: safeCount(observed.requestChars) } : {}),
    ...(finishReason && !existing?.finishReason ? { finishReason } : {}),
    ...(observed.complete !== undefined && existing?.complete === undefined ? { complete: observed.complete } : {}),
    ...(observed.phase && !existing?.phase ? { phase: observed.phase } : {}),
    ...(observed.errorInBody !== undefined && existing?.errorInBody === undefined ? { errorInBody: observed.errorInBody } : {}),
    ...(safeCount(observed.contentChars) !== undefined && existing?.contentChars === undefined ? { contentChars: safeCount(observed.contentChars) } : {}),
    ...(safeCount(observed.reasoningChars) !== undefined && existing?.reasoningChars === undefined ? { reasoningChars: safeCount(observed.reasoningChars) } : {}),
    ...(safeCount(observed.parseInputChars) !== undefined && existing?.parseInputChars === undefined ? { parseInputChars: safeCount(observed.parseInputChars) } : {}),
  }, secrets);
}

const tags = storyTagNames;
const reasoningTag = /[<＜]\s*([/／]?)\s*(thinking|think|think_nya|wave_plan|analysis|reasoning|judge)(?=[\s>＞/／]|$)/giu;

/** Check the source before clipping. A snippet may start inside a reasoning block. */
export function hasDiagnosticReasoning(text: string) {
  return text.search(reasoningTag) >= 0
    || /"(?:reasoning(?:_content)?|nativeReasoning|thinking|think_nya|analysis|wave_plan)"\s*:/iu.test(text);
}

function storyReasoningRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  const open = new Map<string, number[]>();
  const firstBody = /[<＜]\s*(?:正文|content|短期记忆|变量规划|行动选项)(?=[\s>＞]|$)/iu.exec(text);
  // The prefix can contain unwrapped planning. The story parser treats it separately.
  const prefaceEnd = firstBody?.index ?? text.length;
  if (prefaceEnd) ranges.push([0, prefaceEnd]);
  for (const match of text.matchAll(reasoningTag)) {
    const name = match[2].toLowerCase();
    const starts = open.get(name) ?? [];
    if (match[1]) {
      const start = starts.pop();
      if (start !== undefined) ranges.push([start, match.index + match[0].length]);
    } else starts.push(match.index);
    open.set(name, starts);
  }
  for (const starts of open.values()) for (const start of starts) ranges.push([start, text.length]);
  return ranges;
}

function tagFacts(text: string, tag: (typeof tags)[number], required: boolean, previous: { open: number; close: number }, thinkingEnd: number,
  reasoningRanges: readonly [number, number][], includeSample: boolean) {
  const open = text.indexOf(`<${tag}>`);
  const close = text.indexOf(`</${tag}>`);
  const nextOpen = open < 0 ? -1 : text.indexOf(`<${tag}>`, open + 1);
  const nextClose = close < 0 ? -1 : text.indexOf(`</${tag}>`, close + 1);
  const duplicate = nextOpen >= 0 || nextClose >= 0;
  const spellings = text.matchAll(new RegExp(`[<＜][^<>＜＞\\p{L}\\p{N}]*${tag}(?=[^\\p{L}\\p{N}]|$)[^<>＜＞\\r\\n]{0,24}[>＞]?`, 'giu'));
  const spelling = [...spellings].find(match => match[0] !== `<${tag}>` && match[0] !== `</${tag}>`);
  const oneSided = (open >= 0) !== (close >= 0);
  const bounded = previous.open >= 0 && previous.close > previous.open;
  const inside = bounded && open > previous.open && close > open && close < previous.close;
  const crosses = bounded && open >= 0 && close > open && open < previous.close && close > previous.open && !inside;
  const start = open >= 0 ? open : close;
  let order: 'ok' | 'early' | 'missing' | 'unknown' = 'ok';
  if (start < 0) order = 'missing';
  else if ((previous.open >= 0 && start < previous.open) || crosses || (open >= 0 && close >= 0 && close < open)) order = 'early';
  else if (previous.close >= 0 && !inside && start < previous.close) order = 'early';
  const issue = spelling ? [spelling.index, spelling[0].length]
    : duplicate ? [(nextOpen >= 0 ? nextOpen : nextClose), tag.length + (nextOpen >= 0 ? 2 : 3)]
      : oneSided || inside ? [start, tag.length + (open >= 0 ? 2 : 3)] : undefined;
  const before = issue ? Math.max(issue[0] >= thinkingEnd ? thinkingEnd : 0, issue[0] - 20) : 0;
  const after = issue ? issue[0] + issue[1] + 20 : 0;
  const tagSample = includeSample && issue ? (before ? '…' : '') + text.slice(before, after) + (after < text.length ? '…' : '') : undefined;
  const reasoningSample = Boolean(issue && reasoningRanges.some(([start, end]) => start < after && end > before));
  return { tag, required, open: open >= 0, close: close >= 0, duplicate, malformed: oneSided || Boolean(spelling), nested: inside, order, at: start, end: close >= 0 ? close : open, tagSample, reasoningSample };
}
function scanStoryTagSource(text: string, includeSample = true) {
  const previous = { open: -1, close: -1 };
  // Keep compatibility reasoning separate from adjacent story excerpts.
  const thinkingEnd = /^\s*<think>[\s\S]*?<\/think>/iu.exec(text)?.[0].length ?? 0;
  const reasoningRanges = storyReasoningRanges(text);
  return tags.map(tag => {
    const required = tag === '正文' || tag === '短期记忆';
    const fact = tagFacts(text, tag, required, previous, thinkingEnd, reasoningRanges, includeSample);
    if (fact.open && fact.close && fact.end >= previous.close) {
      previous.open = fact.at;
      previous.close = fact.end;
    } else if (!fact.nested && fact.end > previous.close) {
      previous.open = fact.at;
      previous.close = fact.end;
    }
    return {
      tag: fact.tag, required: fact.required, open: fact.open, close: fact.close,
      duplicate: fact.duplicate, malformed: fact.malformed, nested: fact.nested, order: fact.order,
      ...(fact.tagSample ? { tagSample: fact.tagSample } : {}),
      ...(fact.reasoningSample ? { reasoningSample: true as const } : {}),
    };
  });
}
export function scanStoryTags(text: string, secrets: readonly string[] = []) {
  const safe = diagnosticSource(text, 'story', [...browserCredentials(), ...secrets]);
  const tags = scanStoryTagSource(text, safe === text);
  if (safe === text) return tags;
  const sanitized = safe === undefined ? [] : scanStoryTagSource(safe);
  return tags.map((facts, index) => {
    const result = { ...facts, tagSample: sanitized[index]?.tagSample };
    if (!result.tagSample) delete result.tagSample;
    return result;
  });
}

export function reasoningTagPresence(text: string) {
  return tags.map(tag => ({ tag, present: text.includes(`<${tag}>`) || text.includes(`</${tag}>`) }));
}

export function automaticRetryLimit(error: unknown, settings: Settings) {
  if (!settings.runtime.failureAutoRetry) return 1;
  const filtered = (error instanceof AiError && error.code === 'content_filter')
    || readFailureDiagnostic(error)?.upstreamClass === 'content_filter';
  return Math.min(filtered ? 1 : 3, settings.runtime.maxAutoRetries);
}

export function noteRetryDecision(error: unknown, settings: Settings, attempt: number, plan: RetryDecision, eligible: boolean) {
  const extended = settings.runtime.failureAutoRetry === true;
  const max = automaticRetryLimit(error, settings);
  const seen = readFailureDiagnostic(error);
  const field = error instanceof AiError ? error.details?.fieldPath : undefined;
  const relayUsed = seen?.relayUsed === true;
  let stop: (typeof retryStops)[number] | undefined;
  if (plan.action === 'stop') {
    const manual = error instanceof AiError && manualRetryOnly.has(error);
    if (plan.reason === 'budget') stop = 'budget';
    else if (plan.reason === 'retry_after') stop = 'retry_after';
    else if (error instanceof AiError && error.code === 'cancelled') stop = 'cancelled';
    else if (error instanceof AiError && error.details?.quota === true) stop = 'quota';
    else if (seen?.upstreamClass === 'relay_timeout_suspected') stop = 'relay_timeout';
    else if ((field?.startsWith('tavern.') || seen?.preset === 'native' || seen?.preset === 'script') && (manual || (Boolean(field?.startsWith('tavern.')) && !field?.startsWith('tavern.upstream.')))) stop = 'tavern_manual';
    else if (manual && (Boolean(field?.startsWith('channel.relay')) || relayUsed)) stop = 'relay_manual';
    else if (error instanceof AiError && programCodes.has(error.code)) stop = 'program';
    else if (!extended) stop = 'disabled';
    else stop = 'not_retryable';
  }
  const scheduled = plan.action === 'wait';
  attachFailureDiagnostic(error, {
    retry: {
      extended, attempt, max, eligible, scheduled, ...(scheduled ? { issued: false } : {}), stop,
      ...(plan.action === 'wait' ? { waitMs: plan.ms } : {}),
    },
  });
}
/** 下一次重试尝试开始时标记。只表示尝试已经开始，不表示网络请求已经发出。取消或保存失败不会走到这里。 */
export function markRetryIssued(error: unknown) {
  const diagnostic = readFailureDiagnostic(error);
  if (!diagnostic?.retry?.scheduled || diagnostic.retry.issued === true) return;
  diagnostic.retry.issued = true;
}

export function failurePhase(fieldPath?: string, deadline?: string): (typeof failurePhases)[number] | undefined {
  if (deadline === 'request_preparation') return 'request_build';
  if (deadline === 'awaiting_headers') return 'awaiting_headers';
  if (deadline === 'awaiting_bytes') return 'awaiting_bytes';
  if (deadline === 'upstream_read' || deadline === 'upstream_incomplete') return 'upstream_read';
  if (deadline === 'wrapper_restore') return 'wrapper_restore';
  if (!fieldPath) return undefined;
  if (fieldPath.startsWith('tavern.initialization') || fieldPath === 'tavern.shouldRegister' || fieldPath === 'tavern.refresh_required') return 'preset_init';
  if (fieldPath === 'tavern.upstream.error') return 'upstream_error';
  if (fieldPath.startsWith('tavern.upstream.tool') || fieldPath === 'tavern.unhandled_tool' || fieldPath === 'tavern.upstream.tool') return 'tool_parse';
  if (fieldPath.startsWith('tavern.upstream.') || fieldPath === 'tavern.wrapper.missing_finish') return 'upstream_read';
  if (fieldPath.startsWith('tavern.wrapper') || fieldPath.startsWith('tavern.native_delivery')) return 'wrapper_restore';
  if (fieldPath.startsWith('channel.relay')) return 'upstream_connect';
  if (fieldPath.startsWith('text.') || fieldPath.startsWith('story')) return 'story_validation';
  return undefined;
}

export function failureDiagnosticSummary(diagnostic: FailureDiagnostic) {
  const relayProbeNames = { cors_blocked: '跨域探测失败', reachable: '跨域探测收到 HTTP 响应', timeout: '跨域探测超时', cached: '已使用本页的跨域探测结果' };
  const parts = [
    diagnostic.exception ? `${diagnostic.exception.name}: ${diagnostic.exception.summary}` : undefined,
    diagnostic.timeoutKind ? timeoutNames[diagnostic.timeoutKind] + '超时' : undefined,
    diagnostic.variableContext ? `变量上下文：${diagnostic.variableContext.phase} · ${diagnostic.variableContext.location} · ${diagnostic.variableContext.exception}`
      : diagnostic.blackbook ? `失败环节：${blackbookSteps[diagnostic.blackbook.step]}`
      : diagnostic.toolParse?.reason === 'wrapper_shape' ? '环节：上游响应协议检查'
      : diagnostic.phase ? `环节：${phaseNames[diagnostic.phase]}` : diagnostic.openingTime ? '环节：开局时间校验' : '环节：未知',
    diagnostic.upstreamClass ? `上游：${classNames[diagnostic.upstreamClass]}` : undefined,
    diagnostic.upstreamError?.message ? `上游说明：${diagnostic.upstreamError.message}`
      : diagnostic.upstreamError?.sample ? `错误正文片段：${diagnostic.upstreamError.sample}` : undefined,
    diagnostic.httpStatus ? `HTTP ${diagnostic.httpStatus}` : undefined,
    diagnostic.errorInBody === true && diagnostic.httpError === false ? 'HTTP 成功响应里带有错误对象' : undefined,
    diagnostic.errorInBody === true && diagnostic.httpError === true ? 'HTTP 错误响应里带有错误对象' : undefined,
    diagnostic.errorInBody === true && diagnostic.httpError === undefined ? '看到错误对象，HTTP 状态未知' : undefined,
    diagnostic.relayUsed === true ? '本次经过中转' : diagnostic.blackbook && diagnostic.relayUsed === false ? '本次未经过中转' : diagnostic.relayEnabled === true ? '允许中转，本次未经过中转' : diagnostic.relayEnabled === false ? '未开启自动中转' : undefined,
    diagnostic.relayProbe ? relayProbeNames[diagnostic.relayProbe] : undefined,
    diagnostic.automaticRelay ? '本次自动选择本站中转' : undefined,
    diagnostic.retry ? (diagnostic.retry.issued
      ? `已开始重试尝试，本次是第 ${diagnostic.retry.attempt} 次`
      : diagnostic.retry.scheduled
        ? '已计划自动重试，下一次尝试尚未开始'
        : `未再自动重试：${diagnostic.retry.stop ? stopNames[diagnostic.retry.stop] : '未知'}`) : undefined,
    diagnostic.retry?.recovered === true ? '同一次自动重试已恢复' : undefined,
  ];
  return parts.filter(Boolean).join('。') + '。';
}

export function publicDiagnosticLabels() {
  return { phaseNames, classNames, stopNames };
}
