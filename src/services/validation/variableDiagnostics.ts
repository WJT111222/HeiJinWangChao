import { EntityDependencyError } from '../../domain/entityDependencyError';
import { z } from 'zod';
import { CommandDataError, DataError, IdSchema } from '../../domain/common';
import { aggregateDomainDiagnostic, isTimeDomainRule } from '../../executors/variableText/aggregateDiagnostics';
import { DomainCommandSchema } from '../../domain/commands';
import { manualRetryOnly, AiError, carryGenerationFailureAdvice } from '../ai/errors';
import { carryFailureDiagnostic, attachFailureDiagnostic, readFailureDiagnostic } from '../ai/failureDiagnostic';
import type { VariableStep } from '../ai/errors';
import { readVariableContextFailure } from '../ai/variableContextDiagnostic';

// 不输出校验器原文、非法值、动态实体ID或供应商响应。路径只保留白名单字段。
const fields = new Set(['commands', 'type', 'commandId', 'evidence', 'changes', 'worldClock', 'expectedRevision',
  'npcId', 'protagonistId', 'itemId', 'organizationId', 'amount', 'price', 'account', 'income', 'debt',
  'receivedAt', 'createdAtGameTime', 'lastInteractionAt', 'startAt', 'endAt', 'resolvedAt', 'dueAt',
  'quantity', 'ownerRef', 'locationId', 'memory', 'rejectedSuggestions', 'unresolved']);
const moneyCodes = new Set(['UNKNOWN_BALANCE', 'UNKNOWN_CURRENCY', 'CURRENCY_CONFLICT', 'CURRENCY_MISMATCH',
  'ACCOUNT_NOT_FOUND', 'MONEY_RANGE', 'FX_DIRECTION', 'FX_PROCEEDS', 'FX_FEE', 'FX_TRADE', 'INSUFFICIENT_FUNDS', 'DEBT_AMOUNT', 'SAME_ACCOUNT', 'FUTURE_INCOME']);
const timeCodes = new Set(['FX_TIME', 'OPENING_TIME', 'TIME_PREFLIGHT', 'TIME_REVERSED', 'NPC_TIME', 'WORK_TIME', 'EVENT_TIME']);
const conflictCodes = new Set(['ENTITY_DEPENDENCY', 'STORY_BUSY', 'REVISION_CONFLICT', 'ENTITY_CONFLICT', 'DRAFT_CONFLICT', 'COMMAND_CONFLICT', 'DUPLICATE_COMMAND']);
export function variableValidationError(error: unknown, input?: unknown): AiError {
  if (error instanceof AiError) return error;
  if (error instanceof z.ZodError) {
    const diagnostic = aggregateDomainDiagnostic(error);
    if (input === undefined && isTimeDomainRule(diagnostic.domainRule)) return new AiError('time_data', undefined, diagnostic);
    const issue = error.issues[0], path = issue?.path ?? [];
    const commandIndex = path[0] === 'commands' && typeof path[1] === 'number' ? path[1] : undefined;
    const raw = commandIndex !== undefined && input && typeof input === 'object' && 'commands' in input && Array.isArray(input.commands) ? input.commands[commandIndex] : undefined;
    const type = raw && typeof raw === 'object' && 'type' in raw && DomainCommandSchema.options.some((option) => option.shape.type.value === raw.type) ? String(raw.type) : undefined;
    const wrongType = issue?.code === 'invalid_type' && issue.expected !== 'int';
    const time = path.some((part) => typeof part === 'string' && ['worldClock', 'startAt', 'endAt', 'createdAtGameTime', 'lastInteractionAt', 'receivedAt', 'resolvedAt', 'dueAt'].includes(part));
    const money = path.some((part) => part === 'amount' || part === 'price' || part === 'principal' || part === 'outstanding');
    return new AiError(time ? 'time_data' : money && !wrongType ? 'amount_balance' : input === undefined ? 'data_integrity' : 'schema_fields', undefined, {
      fieldPath: path.map((part) => typeof part === 'number' ? part : fields.has(String(part)) ? part : 'field').join('.'),
      ...(input === undefined ? diagnostic : {}),
      ...(commandIndex === undefined ? {} : { commandIndex }), ...(type ? { commandType: type } : {}),
    });
  }
  if (error instanceof DataError) {
    const diagnostic = aggregateDomainDiagnostic(error);
    if (isTimeDomainRule(diagnostic.domainRule)) return new AiError('time_data', undefined, { ...diagnostic,
      ...(error instanceof CommandDataError ? { commandIndex: error.commandIndex, commandType: error.commandType } : {}) });
    const code = ['STAGE_PERMISSION', 'ENTITY_CONTACT_PERMISSION'].includes(error.code) ? 'permission' : moneyCodes.has(error.code) ? 'amount_balance' : timeCodes.has(error.code) ? 'time_data' : conflictCodes.has(error.code) ? 'candidate_conflict' : 'data_integrity';
    if (error.code === 'SCENE_LOCATION') {
      const match = error.message.match(/NPC（([^）]+)）/);
      const parsed = match ? IdSchema.safeParse(match[1]) : null;
      const relatedNpcId = parsed?.success ? parsed.data : undefined;
      const domainRule = 'scene_location' as const;
      return new AiError(code, undefined, { domainRule, ...(relatedNpcId ? { relatedNpcId } : {}) });
    }
    return new AiError(code, undefined, { ...diagnostic,
      ...(error instanceof EntityDependencyError && error.commandIndex !== undefined ? { commandIndex: error.commandIndex } : {}),
      ...(error.code === 'ENTITY_CONTACT_MISSING' ? { fieldPath: 'contactedNpcIds' } : {}) });
  }
  return new AiError('variable_runtime');
}

/** 阶段边界仅传递内置提示及静态步骤，不复制异常消息、堆栈或供应商数据。 */
export function variableFailure(error: unknown, step: VariableStep): AiError {
  const storage = ['load', 'draft_start', 'candidate_save', 'commit'].includes(step);
  const base = error instanceof AiError ? error
    : error instanceof DataError || error instanceof z.ZodError ? variableValidationError(error)
    : new AiError(storage || error instanceof Error && ['QuotaExceededError', 'SecurityError', 'InvalidStateError'].includes(error.name) ? 'storage' : 'variable_runtime');
  const failure = new AiError(base.code, base.status, { ...base.details,
    variableStep: base.details?.variableStep ?? (['stream_interrupted', 'output_limit', 'empty', 'invalid_json'].includes(base.code) && step === 'request' ? 'response' : step) });
  if (manualRetryOnly.has(base)) manualRetryOnly.add(failure);
  carryGenerationFailureAdvice(base, failure);
  carryFailureDiagnostic(error, failure);
  const variableContext = failure.details?.variableStep === 'context' ? readVariableContextFailure(error) : undefined;
  if (variableContext && !readFailureDiagnostic(failure)?.variableContext) attachFailureDiagnostic(failure, { variableContext });
  if (storage) attachPhase(failure);
  return failure;
}

function attachPhase(failure: AiError) {
  const step = failure.details?.variableStep;
  if (step === 'load' || step === 'draft_start' || step === 'candidate_save')
    attachFailureDiagnostic(failure, { phase: 'candidate_save' });
}
