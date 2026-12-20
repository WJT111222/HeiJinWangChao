import { workflowStages } from '../../domain/drafts';
import { isOpenAiCompatible } from '../../services/ai/configuration';
import { splitLeadingThink } from '../../services/ai/compat';
import { redactDiagnosticLinks } from '../../services/ai/diagnosticSource';
import { requestInspections, type InspectionBasis, type RequestInspection } from '../../services/ai/inspection';
import { record } from '../../services/ai/protocols';
import { stageResponses, selectStageResponse, type StageResponse } from '../../services/ai/stageResponses';
import { linkedResponseId } from '../../services/feedback/report';
import { currentRuntimeLogs, runtimeLogResponseId, type RuntimeLogEntry } from '../../ui/game/runtimeLog';
import { cleanText } from '../privacy';
import type { ReadContext, ReadGame } from '../readContext';

export interface Observation {
  id: string;
  turn?: number;
  request?: RequestInspection;
  response?: StageResponse;
  candidate?: boolean;
}

function linked(entry: RuntimeLogEntry) {
  return linkedResponseId(entry) ?? runtimeLogResponseId(entry);
}

/** Never join by stage, timestamp or reuse of a save ID. Old unscoped requests are not evidence. */
export function observations(ctx: ReadContext, game: ReadGame) {
  const { state, draft, instance } = game;
  const view = ctx.workflow;
  const entries = view ? view.entries.filter(entry =>
    (entry.stage === 'memory' ? entry.memorySaveRef : entry.scope?.saveRef) === view.diagnosticScope.saveRef) : [];
  const current = new Set(view && currentRuntimeLogs(entries, view.diagnosticScope));
  const byLink = new Set(entries.map(linked).filter(Boolean));
  const matches = (basis: InspectionBasis | undefined, id: string) => basis
    ? basis.createdAt === state.createdAt && basis.instance === (instance ?? null)
    : byLink.has(id);
  const turnNumber = (turnId?: string) => {
    if (!turnId) return;
    if (draft?.turnId === turnId) return state.turnNumber + 1;
    const index = state.journal.findIndex(row => row.turnId === turnId);
    return index >= 0 ? index + 1 : undefined;
  };

  const rows = new Map<string, Observation>();
  for (const request of requestInspections.getSnapshot()) {
    const scope = request.scope;
    if (!scope || !('saveId' in scope) || scope.saveId !== state.saveId || !scope.responseId) continue;
    const basis = 'basis' in scope ? scope.basis : undefined;
    if (!matches(basis, scope.responseId)) continue;
    rows.set(scope.responseId, { id: scope.responseId, request, turn: turnNumber(basis?.turnId) });
  }
  const responses = stageResponses.getSnapshot().filter(row => row.saveId === state.saveId && matches(row.basis, row.id));
  for (const response of responses) {
    const { id, turnId } = response;
    const stage = workflowStages.find(name => name === response.stage);
    const candidate = stage && draft && turnId === draft.turnId
      ? selectStageResponse(responses, state.saveId, turnId, stage, draft)?.id === id : undefined;
    rows.set(id, { ...rows.get(id), id, response, candidate, turn: turnNumber(turnId) });
  }
  const logs = entries.filter(entry => entry.kind === 'failed' || entry.kind === 'cancelled').reverse().map(entry => {
    const id = linked(entry);
    const turn = id ? rows.get(id)?.turn : undefined;
    const now = current.has(entry) && !entry.diagnostic?.retry?.recovered;
    return { entry, id, current: now, turn: turn ?? (now && draft && workflowStages.some(s => s === entry.stage) ? state.turnNumber + 1 : undefined) };
  });
  return { requests: [...rows.values()], logs };
}

function possible(code?: string, status?: number, path?: string) {
  if (path?.endsWith('delivery_unknown')) return '请求可能已送达，不能确认上游是否生成或计费。';
  if (status === 429) return '可能为速率限制或配额不足，仅凭 HTTP 状态不能区分。';
  if (code === 'timeout') return '可能是网络、中转或上游等待过久，超时不证明请求未送达。';
  if (code === 'output_limit') return '检查模型输出上限及实际思考消耗，不能仅凭长度判定正文不可用。';
  if (code === 'stream_interrupted') return '可能是传输中断或结束标记缺失，需核对终止证据。';
}

export function logSummary({ entry: e, id, current, turn }: ReturnType<typeof observations>['logs'][number]) {
  const d = e.diagnostic;
  const httpStatus = e.httpStatus ?? d?.httpStatus;
  return {
    id, turn, current, stage: e.stage, kind: e.kind, timestamp: e.timestamp, code: e.code, httpStatus,
    model: d?.model, protocol: d?.protocol, stream: d?.stream, preset: d?.preset,
    phase: d?.phase, upstreamClass: d?.upstreamClass, upstreamCode: d?.upstreamCode,
    finishReason: d?.finishReason, terminalEvidence: d?.terminalEvidence, complete: d?.complete,
    timeoutKind: d?.timeoutKind, timeoutSeconds: d?.timeoutSeconds, idleTimeoutSeconds: d?.idleTimeoutSeconds,
    totalTimeoutSeconds: d?.totalTimeoutSeconds, elapsedMs: d?.elapsedMs, firstByteMs: d?.firstByteMs,
    firstContentMs: d?.firstContentMs, lastProgressMs: d?.lastProgressMs, bytes: d?.bytes,
    contentChars: d?.contentChars, reasoningChars: d?.reasoningChars, readError: d?.readError, readerEof: d?.readerEof,
    retry: d?.retry, recovery: d?.recovery, openingTime: d?.openingTime, memory: e.memory,
    storyRule: e.storyRule, storyTag: e.storyTag, storyIssue: e.storyIssue, actualCount: e.actualCount,
    minimumCount: e.minimumCount, maximumCount: e.maximumCount,
    parseTags: d?.parseTags?.map(({ tag, required, open, close, order, malformed }) => ({ tag, required, open, close, order, malformed })),
    variableStep: e.variableStep, domainRule: e.domainRule, validationRule: e.validationRule, worldRule: e.worldRule,
    commandType: e.commandType, commandNumber: e.commandIndex, fieldPath: e.fieldPath, valuePath: e.valuePath,
    expectedType: e.expectedType, actualType: e.actualType, dependencyReason: e.dependencyReason,
    toolParse: d?.toolParse?.reason, worldCommandBlock: d?.worldCommandBlock?.reason,
    possible: possible(e.code, httpStatus, e.fieldPath),
  };
}

export function requestSummary(row: Observation, detailed: boolean, moduleOffset: number) {
  const { id, turn, candidate, request: req, response: res } = row;
  const basis = res?.basis ?? (req?.scope && 'basis' in req.scope ? req.scope.basis : undefined);
  const d = res?.diagnostics, upstream = d?.tavern, timing = upstream?.timeline;
  const details = res?.error?.details;
  const errorCode = res?.error?.code ?? req?.errorCode;
  const httpStatus = upstream?.upstreamStatus ?? d?.httpStatus ?? res?.error?.status;
  const modules = req?.scope?.modules ?? [];
  const params = req?.body.generationConfig ? record(req.body.generationConfig) : req?.body;
  const numeric = (value: unknown) => typeof value === 'number' ? value : undefined;
  const writing = basis?.writing;
  return {
    id, turn, matchesDraftVersion: candidate, stage: res?.stage ?? req?.stage,
    createdAt: req?.createdAt ?? res?.requestedAt, revision: res?.baseSaveRevision ?? req?.scope?.revision,
    storyRevision: res?.storyRevision ?? req?.scope?.storyRevision, executionRevision: res?.executionRevision,
    hasRequest: !!req, hasResponse: !!res, responseTextAvailable: !!res?.text, truncated: res?.truncated,
    requestStatus: req?.status, status: res?.status ?? req?.status, errorCode, httpStatus,
    failureLayer: res?.failureLayer, phase: d?.phase ?? timing?.deadlinePhase, upstreamClass: d?.upstreamClass,
    protocol: req?.route.protocol ?? res?.protocol, channel: req?.route.channelName, model: req?.route.model ?? res?.model,
    stream: basis?.stream, transport: d?.transport, finishReasons: d?.finishReasons, upstreamFinish: upstream?.upstreamFinish,
    terminalEvidence: upstream?.boundary, complete: d?.complete, readError: upstream?.readError, readerEof: upstream?.readerEof,
    timeoutKind: timing?.timeoutKind, timeoutSeconds: basis?.timeoutSeconds ?? timing?.timeoutSeconds,
    idleTimeoutSeconds: timing?.idleTimeoutSeconds, totalTimeoutSeconds: timing?.totalTimeoutSeconds,
    lastProgressMs: timing?.lastProgressMs, responseChars: res?.text?.length, outputTokenLimit: req?.outputTokenLimit,
    usage: req?.statistics.actual, messageCount: req?.messages.length, requestChars: req?.statistics.characters,
    fieldPath: details?.fieldPath, storyRule: details?.storyRule, storyTag: details?.storyTag,
    storyValidated: res?.storyValidated, candidateSaved: res?.candidateSaved, variableStep: details?.variableStep,
    domainRule: details?.domainRule, worldRule: details?.worldRule, commandType: details?.commandType,
    commandNumber: details?.commandIndex === undefined ? undefined : details.commandIndex + 1,
    jsonRepaired: req?.jsonRepaired ?? d?.jsonRepaired, streamRecovery: d?.storyStreamRecovery,
    worldCommandBlock: d?.worldCommandBlock?.reason, toolParse: d?.toolParse?.reason,
    preset: writing?.source === 'preset' ? { id: writing.id, version: writing.version } : writing?.source,
    moduleCount: req ? modules.length : undefined, possible: possible(errorCode, httpStatus, details?.fieldPath),
    ...(detailed && req && {
      temperature: numeric(params?.temperature), topP: numeric(params?.top_p ?? params?.topP),
      topK: numeric(params?.top_k ?? params?.topK), presetSampling: req.presetSampling,
      modules: modules.slice(moduleOffset, moduleOffset + 16).map(({ id, version, customized, order, characters }) =>
        ({ id, version, customized: customized === true, order, characters })),
      nextModuleOffset: moduleOffset + 16 < modules.length ? moduleOffset + 16 : undefined,
    }),
  };
}

/** Inspect only parsed request messages / public output. Never copy headers, wire bodies or provider reasoning. */
export function contentPage(ctx: ReadContext, row: Observation, part: 'request' | 'response', message: number, offset: number) {
  const input = part === 'request' ? row.request?.messages[message] : undefined;
  const raw = part === 'request' ? input?.content : row.response?.text;
  if (!raw) return;
  const protocol = row.response?.protocol ?? row.request?.route.protocol;
  const text = !input && protocol && isOpenAiCompatible(protocol) && /^\s*<think>/.test(raw)
    ? splitLeadingThink(raw).content : raw;
  const page = textPage(ctx, text, offset);
  if (!page) return;
  return {
    part, id: row.id, message: input && message, role: input?.role, ...page,
    nextMessage: input && message + 1 < row.request!.messages.length ? message + 1 : undefined,
    truncated: part === 'response' ? row.response?.truncated : undefined,
  };
}

// Sanitize before slicing so neither side of a page boundary can disclose a credential.
export function textPage(ctx: ReadContext, text: string, offset: number) {
  const safe = redactDiagnosticLinks(cleanText(text, ctx.secrets));
  if (offset >= safe.length) return;
  let end = Math.min(offset + 1600, safe.length);
  if (end < safe.length && /[\uD800-\uDBFF]/.test(safe[end - 1])) end--;
  return { offset, text: safe.slice(offset, end), nextOffset: end < safe.length ? end : undefined, total: safe.length };
}
