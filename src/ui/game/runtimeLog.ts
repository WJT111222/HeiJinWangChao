import { isEntityDependencyReason, type EntityDependencyReason } from '../../domain/entityDependencyError';
import { isStoryRule, safeStoryDiagnostic, storyDiagnosticMessage } from '../../domain/storyDiagnostics';
import { openingTimeMessage } from '../../domain/openingTimeDiagnostic';
import type { StoryDiagnostic } from '../../domain/storyDiagnostics';
import { storyFailure } from '../../services/validation/storyDiagnostics';
import { DataError, IdSchema } from '../../domain/common';
import { variableFailure } from '../../services/validation/variableDiagnostics';
import { safeConfigDiagnostic, type ConfigDiagnostic } from '../../services/ai/configDiagnostic';
import { isVariableStep } from '../../services/ai/errors';
import type { VariableStep } from '../../services/ai/errors';
import { safeAiError } from '../../services/ai/errors';
import { isSafeVariablePath } from '../../executors/variableText/diagnostics';
import { isDomainRule } from '../../executors/variableText/aggregateDiagnostics';
import type { DomainRule } from '../../executors/variableText/aggregateDiagnostics';
import type { DiagnosticType, DiagnosticRule } from '../../executors/variableText/diagnostics';
import { memoryFailureReasons } from '../../domain/memories/diagnostics';
import type { MemoryDiagnostic } from '../../domain/memories/diagnostics';
import type { MemoryFailureObservation } from '../../services/ai/memoryObservation';
import { attachFailureDiagnostic, safeFailureDiagnostic } from '../../services/ai/failureDiagnostic';
import type { FailureDiagnostic } from '../../services/ai/failureDiagnostic';
import type { AiTask } from '../../services/ai/configuration';
import { eventEntryReasonNames, isEventEntryReason, isWorldRule } from '../../services/validation/worldDiagnostics';
import type { WorldRule } from '../../services/validation/worldDiagnostics';

import { auxiliaryModelOperations, isAuxiliaryModelOperation, blackbookSteps, isBlackbookOperation, type AuxiliaryModelOperation } from '../../services/ai/blackbookDiagnostic';
import { auxiliaryFailureResponse } from '../../workflows/auxiliaryModelResponse';

export type RuntimeLogStage = AiTask | AuxiliaryModelOperation | 'workflow' | 'commit';
const responseLinks = new WeakMap<RuntimeLogEntry, string>();
export const runtimeLogResponseId = (entry: RuntimeLogEntry) => responseLinks.get(entry);
export type RuntimeLogKind = 'started' | 'completed' | 'failed' | 'cancelled';
export type RuntimeLogReporter = (
  stage: RuntimeLogStage,
  kind: RuntimeLogKind,
  failure?: unknown,
  turnId?: string,
  options?: { retain?: boolean },
) => void;

/** Anonymous, page-local correlation tokens, never actual save/turn IDs or player text. */
export interface RuntimeLogScope { saveRef: string; turnRef: string }

export interface RuntimeLogEntry extends Partial<StoryDiagnostic>, Partial<ConfigDiagnostic> {
  id: number;
  timestamp: string;
  stage: RuntimeLogStage;
  kind: RuntimeLogKind;
  message: string;
  code?: string;
  scope?: RuntimeLogScope;
  httpStatus?: number;
  fieldPath?: string;
  commandIndex?: number;
  commandType?: string;
  relatedCommandIndices?: number[];
  valuePath?: string;
  expectedType?: DiagnosticType;
  actualType?: DiagnosticType;
  validationRule?: DiagnosticRule;
  domainRule?: DomainRule;
  dependencyReason?: EntityDependencyReason;
  /** 仅 scene_location 可携带经 IdSchema 校验的 NPC ID。 */
  relatedNpcId?: string;
  worldRule?: WorldRule;
  variableStep?: VariableStep;
  memory?: MemoryDiagnostic;
  memorySaveRef?: string;
  /** 自动重试中的失败在随后成功后仍留在日志和反馈材料里。 */
  retained?: boolean;
  /** 错误发生时摘下的脱敏诊断。原文缓存淘汰后仍然保留。 */
  diagnostic?: FailureDiagnostic;
}

export const runtimeStageNames: Record<RuntimeLogStage, string> = {
  story: '正文生成',
  entities: '人物与实体', variables: '主角与现场',
  world: '场外与网络',
  workflow: '自动工作流',
  commit: '正式结算',
  memory: '记忆总结',
  ...auxiliaryModelOperations,
};

const diagnosticTypes = new Set<DiagnosticType>([
  'string', 'number', 'integer', 'boolean', 'object', 'array', 'null', 'undefined',
]);
const diagnosticRules = new Set<DiagnosticRule>([
  'invalid_type', 'required_field', 'schema_constraint', 'value_constraint',
  'reserved_field', 'path_identity', 'domain_schema',
]);

const safeCommitCodes: Record<string, string> = {
  ALL_UPDATES_ISOLATED: '本回合候选更新全部被隔离，草稿保留，可按阶段重算。',
  TURN_TIME_REQUIRED: '时间条件未满足，当前回合未正式结算。',
  MISSING_SUMMARY: '正文缺少有效摘要，当前回合未正式结算。',
  REVISION_CONFLICT: '正式存档版本发生冲突。',
  DRAFT_CONFLICT: '当前草稿已过期或被更新。',
};

// 只转换程序已经公开允许的安全字段，不接触原始响应、URL、密钥、模型正文或 NPC 私有状态。
// 不保存到 localStorage / IndexedDB；刷新页面即可清除。
export function runtimeLogEvent(
  id: number,
  stage: RuntimeLogStage,
  kind: RuntimeLogKind,
  failure?: unknown,
  scope?: RuntimeLogScope,
  options?: { retain?: boolean },
): RuntimeLogEntry {
  const label = runtimeStageNames[stage];
  const entry: RuntimeLogEntry = {
    id, timestamp: new Date().toISOString(), stage, kind,
    ...(scope ? { scope: { ...scope } } : {}),
    ...(options?.retain ? { retained: true } : {}),
    message: kind === 'started' ? `${label}已开始`
      : kind === 'completed' ? (stage === 'workflow' ? '本次自动执行已结束' : `${label}已完成`)
      : kind === 'cancelled' ? (stage === 'workflow' ? '已请求取消自动执行' : `${label}已取消`)
      : `${label}失败`,
  };
  if (kind !== 'failed') return entry;
  if (stage === 'system-shop-refresh') {
    const link = auxiliaryFailureResponse(failure);
    if (link) responseLinks.set(entry, link);
    const safe = safeAiError(failure), diagnostic = safeFailureDiagnostic(failure);
    const step = diagnostic?.systemShopStep;
    const message = step === 'json' ? '商城回包中没有可解析的 JSON。'
      : step === 'products' ? '商城回包中没有可用的商品。' : safe.message;
    return Object.assign(entry, { code: safe.code, message, diagnostic, httpStatus: safe.status ?? diagnostic?.httpStatus });
  }
  if (isBlackbookOperation(stage)) {
    const safe = safeAiError(failure);
    const id = auxiliaryFailureResponse(failure);
    if (id) responseLinks.set(entry, id);
    if (!safeFailureDiagnostic(failure)?.blackbook)
      attachFailureDiagnostic(failure, { blackbook: { step: 'preparation' } });
    if (safe.exception) attachFailureDiagnostic(failure, { exception: safe.exception });
    const diagnostic = safeFailureDiagnostic(failure);
    const step = diagnostic?.blackbook?.step;
    const storage = step === 'cache_read' || step === 'cache_save' || step === 'state_read';
    const message = step === 'json' ? '模型文本无法解析为 JSON。'
      : step === 'structure' ? '模型返回的帖子不符合现有结构要求。'
      : step === 'timeline' ? '无法确认当前存档或话题的时间线状态。'
      : storage ? `${blackbookSteps[step]}失败。`
      : safe.message;
    return Object.assign(entry, { code: storage && safe.code === 'unknown' ? 'storage' : safe.code, message, httpStatus: safe.status ?? diagnostic?.httpStatus, diagnostic });
  }
  if (failure instanceof DataError && safeCommitCodes[failure.code]) {
    if (stage === 'story' && ['DRAFT_CONFLICT', 'REVISION_CONFLICT'].includes(failure.code)) {
      const diagnostic = { storyRule: 'draft_conflict' as const };
      return { ...entry, code: failure.code, ...diagnostic, message: storyDiagnosticMessage(diagnostic) };
    }
    const diagnostic = safeFailureDiagnostic(failure);
    return { ...entry, code: failure.code, message: safeCommitCodes[failure.code], ...(diagnostic ? { diagnostic } : {}) };
  }
  const presented = stage === 'commit' ? variableFailure(failure, 'commit') : stage === 'variables' ? variableFailure(failure, 'context') : stage === 'story' ? storyFailure(failure, true) : failure;
  const safe = safeAiError(presented);
  const diagnosticTarget = presented && typeof presented === 'object' ? presented : {};
  if (safe.exception) attachFailureDiagnostic(diagnosticTarget, { exception: safe.exception });
  const diagnostic = safeFailureDiagnostic(diagnosticTarget);
  if (safe.code === 'cancelled') return { ...entry, kind: 'cancelled', code: 'cancelled', message: `${label}已取消，未计入生成失败。` };
  const { details, status } = safe;
  const config = (safe.code === 'configuration' || safe.code === 'credentials') && safeConfigDiagnostic(details);
  const path = details?.configRule ? undefined : details?.fieldPath;
  const type = details?.commandType;
  const entryReason = details?.worldRule === 'event_entry' && isEventEntryReason(details.eventEntryReason)
    ? eventEntryReasonNames[details.eventEntryReason] : undefined;
  return {
    ...entry, code: safe.code, message: diagnostic?.openingTime
      ? openingTimeMessage(diagnostic.openingTime)
      : isStoryRule(details?.storyRule) ? safe.message : safe.message.split(' 字段：')[0] + (entryReason ? ` ${entryReason}。` : ''),
    ...(config || {}),
    ...(isStoryRule(details?.storyRule) ? safeStoryDiagnostic(details) : {}),
    ...(typeof status === 'number' && status >= 100 && status < 600
      ? { httpStatus: status } : {}),
    ...(path && /^[A-Za-z0-9_.]+$/.test(path) ? { fieldPath: path } : {}),
    ...(typeof details?.commandIndex === 'number' && details.commandIndex >= 0
      ? { commandIndex: details.commandIndex + 1 } : {}),
    ...(type && /^[A-Za-z0-9_]+$/.test(type) ? { commandType: type } : {}),
    ...(details?.valuePath && isSafeVariablePath(details.valuePath) ? { valuePath: details.valuePath } : {}),
    ...(details?.expectedType && diagnosticTypes.has(details.expectedType) ? { expectedType: details.expectedType } : {}),
    ...(details?.actualType && diagnosticTypes.has(details.actualType) ? { actualType: details.actualType } : {}),
    ...(details?.validationRule && diagnosticRules.has(details.validationRule) ? { validationRule: details.validationRule } : {}),
    ...(isDomainRule(details?.domainRule) ? { domainRule: details.domainRule } : {}),
    ...(details?.domainRule === 'entity_dependency' && isEntityDependencyReason(details.dependencyReason)
      ? { dependencyReason: details.dependencyReason } : {}),
    ...(details?.relatedNpcId &&
      details.domainRule === 'scene_location' &&
      IdSchema.safeParse(details.relatedNpcId).success
      ? { relatedNpcId: details.relatedNpcId } : {}),
    ...(isWorldRule(details?.worldRule) ? { worldRule: details.worldRule } : {}),
    ...(isVariableStep(details?.variableStep) ? { variableStep: details.variableStep } : {}),
    ...(details?.relatedCommandIndices?.length
      ? { relatedCommandIndices: [...new Set(details.relatedCommandIndices
        .filter((index) => Number.isSafeInteger(index) && index > 0))].slice(0, 20) }
      : {}),
    ...(diagnostic ? { diagnostic } : {}),
  };
}

export function memoryRuntimeLogEvent(id: number, saveRef: string, failure: MemoryFailureObservation): RuntimeLogEntry {
  const { diagnostic } = failure;
  return { id, stage: 'memory', kind: 'failed', memorySaveRef: saveRef,
    timestamp: diagnostic.requestedAt, code: diagnostic.code, message: memoryFailureReasons[diagnostic.reason], memory: diagnostic,
    ...(failure.request ? { diagnostic: failure.request } : {}) };
}

function sameLogScope(entry: RuntimeLogEntry, other: RuntimeLogEntry) {
  return Boolean(entry.scope && other.scope && entry.scope.saveRef === other.scope.saveRef && entry.scope.turnRef === other.scope.turnRef);
}

/** 同一次已经开始的自动重试成功后标成已恢复。必须改原对象，否则反馈原文的 WeakMap 对不上。 */
export function markRecoveredFailures(entries: readonly RuntimeLogEntry[], completed: RuntimeLogEntry) {
  if (completed.kind !== 'completed' || !completed.scope) return entries;
  const completedAt = entries.indexOf(completed);
  return entries.map((entry, index) => {
    if (isAuxiliaryModelOperation(entry.stage)) return entry;
    const retry = entry.diagnostic?.retry;
    if (entry.kind !== 'failed' || !retry?.issued || retry.recovered || !sameLogScope(entry, completed)) return entry;
    if (!(completed.stage === entry.stage || completed.stage === 'workflow' || completed.stage === 'story')) return entry;
    const restarted = entries.some((later, laterIndex) => laterIndex > index && (completedAt < 0 || laterIndex < completedAt)
      && later.kind === 'started' && sameLogScope(later, entry)
      && (later.stage === entry.stage || later.stage === 'workflow' || later.stage === 'story'));
    if (restarted) return entry;
    retry.recovered = true;
    return entry;
  });
}

/** Retain session records in memory, but show only this turn's still-relevant events. */
export function currentRuntimeLogs(entries: readonly RuntimeLogEntry[], scope: RuntimeLogScope) {
  const scoped = entries.filter(e => e.stage === 'memory' ? e.memorySaveRef === scope.saveRef : e.scope?.saveRef === scope.saveRef && (isAuxiliaryModelOperation(e.stage) || e.scope.turnRef === scope.turnRef));
  return scoped.filter((entry, index) => {
    if (entry.kind !== 'failed' || entry.stage === 'memory' || isAuxiliaryModelOperation(entry.stage) || entry.retained) return true;
    return !scoped.slice(index + 1).some(later => later.kind === 'completed' &&
      (later.stage === entry.stage || later.stage === 'workflow' || later.stage === 'story'));
  });
}
