import type { StoryClock } from '../../../presets/tavern/timing';
import type { UpstreamTrace } from '../../../presets/tavern/upstream';
import type { RequestOptions } from '../client';
import { routeDefaults } from '../configuration';
import type { relayAttempt } from '../corsRelay';
import { browserCredentials } from '../credentials';
import { AiError, aiErrorCodes, safeAiError, type AiErrorCode } from '../errors';
import { attachFailureDiagnostic, attachObservedRequest, diagnosticSecrets, failurePhase, publishDiagnosticModel } from '../failureDiagnostic';
import { requestInspections } from '../inspection';
import type { AiMessage, Usage, wireRequest } from '../protocols';
import { observeResponseBody } from '../responseBodyObservation';
import { mergeResponseDiagnostics, type ResponseDiagnostics } from '../responseContent';
import type { RequestSnapshot } from '../snapshot';
import type { StreamProgress } from '../streamHandler';

interface RequestMetrics {
  id: number;
  operation: 'generate' | 'listModels';
  stage?: RequestSnapshot['stage'];
  model?: string;
  startedMs: number;
  endedMs?: number;
  elapsedMs: number;
  timeoutSeconds?: number;
  idleTimeoutSeconds?: number;
  totalTimeoutSeconds?: number;
  contextChars?: number;
  requestChars?: number;
  responseBytes?: number;
  retryCount: number;
  relayUsed: boolean;
  wholeJsonFallback: boolean;
  endpointFallback: boolean;
  status: 'active' | 'completed' | 'cancelled' | 'timeout' | 'failed';
  errorCode?: AiErrorCode | 'unknown';
  cancellation?: 'external' | 'deadline' | 'cancelled';
}

// Only scalar observations. No request objects, raw abort reasons, wire data or history.
let sequence = 0;
const active = new Map<number, RequestMetrics>();
let latest: RequestMetrics | undefined;
let lastFailure: RequestMetrics | undefined;
let lastCancellation: RequestMetrics | undefined;

export function readRuntimeDiagnostics() {
  return {
    active: Array.from(active.values(), item => ({ ...item, elapsedMs: performance.now() - item.startedMs })),
    latest: latest && { ...latest },
    lastFailure: lastFailure && { ...lastFailure },
    lastCancellation: lastCancellation && { ...lastCancellation },
  };
}

function contextLength(messages?: readonly AiMessage[]) {
  if (!Array.isArray(messages)) return;
  let total = 0;
  for (const message of messages) {
    const content = message?.content;
    if (typeof content !== 'string') return;
    total += content.length;
  }
  return Number.isSafeInteger(total) ? total : undefined;
}

export function beginObservation(snapshot: RequestSnapshot, options: RequestOptions, startedMs: number,
  messages?: readonly AiMessage[], limits?: RequestOptions['streamTimeouts']) {
  const metrics: RequestMetrics = {
    id: ++sequence, operation: messages ? 'generate' : 'listModels', startedMs, elapsedMs: 0,
    retryCount: 0, relayUsed: false, wholeJsonFallback: false, endpointFallback: false, status: 'active',
  };
  try {
    if (snapshot.stage === 'story' || (typeof snapshot.stage === 'string' && Object.hasOwn(routeDefaults, snapshot.stage)))
      metrics.stage = snapshot.stage;
    const timeout = options.timeoutSeconds ?? 120;
    if (Number.isFinite(timeout)) metrics.timeoutSeconds = timeout;
    if (Number.isFinite(limits?.idle)) metrics.idleTimeoutSeconds = limits?.idle;
    if (Number.isFinite(limits?.total)) metrics.totalTimeoutSeconds = limits?.total;
    const chars = contextLength(messages);
    if (chars !== undefined) metrics.contextChars = chars;
    const ids = [options.inspection?.saveId, options.inspection?.responseId];
    metrics.model = publishDiagnosticModel(snapshot.model,
      value => ids.some(id => id && value.includes(id)) ? undefined : value, diagnosticSecrets(snapshot));
  } catch { /* Unavailable metadata never blocks dispatch. */ }
  active.set(metrics.id, metrics);
  function fail(error: unknown) {
    const code = error instanceof AiError && aiErrorCodes.includes(error.code) ? error.code : 'unknown';
    metrics.errorCode = code;
    metrics.status = code === 'cancelled' || code === 'timeout' ? code : 'failed';
    if (code === 'cancelled') metrics.cancellation = options.signal?.aborted ? 'external' : 'cancelled';
    if (code === 'timeout') metrics.cancellation = 'deadline';
  }
  function end() {
    if (!active.delete(metrics.id)) return;
    metrics.endedMs = performance.now();
    metrics.elapsedMs = metrics.endedMs - startedMs;
    if (metrics.status === 'active') metrics.status = 'completed';
    // A late response may still update its local counters after the transport race.
    latest = { ...metrics };
    if (metrics.status === 'cancelled') lastCancellation = latest;
    else if (metrics.status !== 'completed') lastFailure = latest;
  }
  return { metrics, fail, end };
}

export function generationDiagnostics(snapshot: RequestSnapshot, options: RequestOptions, secrets: readonly string[],
  runtime: { started: number; relay: ReturnType<typeof relayAttempt>; trace?: UpstreamTrace; clock?: StoryClock;
    limits?: RequestOptions['streamTimeouts']; progress: StreamProgress; metrics: RequestMetrics }) {
  const { started, relay, trace, clock, limits, progress, metrics } = runtime;
  const relayEnabled = relay.enabled;
  const elapsedMs = () => clock?.elapsed() ?? Math.max(0, Math.round(performance.now() - started));
  let sentMs: number | undefined;
  const observeLifecycle = (target: unknown) => {
    if (!clock || (!limits && !trace)) return;
    const m = clock.marks;
    const eof = trace?.readerEof ?? progress.readerEof;
    const boundary = trace ? trace.boundary ?? (trace.finish && !eof && !trace.readError ? 'finish_reason' : undefined) : progress.terminalEvidence;
    attachFailureDiagnostic(target, {
      timeoutKind: m.timeoutKind, idleTimeoutSeconds: limits?.idle, totalTimeoutSeconds: limits?.total,
      firstByteMs: m.firstByteMs, firstContentMs: m.firstContentMs, firstReasoningMs: m.firstReasoningMs,
      firstArgumentsMs: m.firstArgumentsMs, lastProgressMs: m.lastProgressMs,
      readerEof: eof, readError: trace?.readError ?? progress.readError,
      // readSse 也会在 EOF 交出缓冲中的最后一行；此时 [DONE] 没有完整的 SSE 帧边界。
      terminalEvidence: eof && boundary === 'done' ? 'eof' : boundary,
      wrapperComplete: trace ? trace.restored === true : undefined,
    }, diagnosticSecrets(snapshot));
  };
  let inspectionId: string | undefined;
  let inspectionUsage: Usage | undefined;
  let lastHttp: number | undefined;
  let firstResponseByteMs: number | undefined;
  const receivedBytes = (bytes: number) => {
    if (!bytes) return;
    firstResponseByteMs ??= elapsedMs();
    metrics.responseBytes = (metrics.responseBytes ?? 0) + bytes;
  };
  let seen: ResponseDiagnostics = {};
  const observe = (value: ResponseDiagnostics) => {
    seen = mergeResponseDiagnostics(seen, value);
    if (!options.onResponseDiagnostics) return;
    try { options.onResponseDiagnostics(value); } catch { /* Observation never changes request semantics. */ }
  };

  function sending(wire: ReturnType<typeof wireRequest>) {
    if (typeof wire.init.body === 'string') {
      metrics.requestChars = wire.init.body.length;
      try { options.playerWorldbook?.onWire?.(wire.init.body); }
      catch { /* Worldbook diagnostics cannot affect transport. */ }
    }
    try { if (options.recordInspection !== false) inspectionId = requestInspections.start(snapshot, wire.init.body, options.inspection, wire.presetSamplingInspection); }
    catch { /* Inspection cannot affect transport. */ }
    // 酒馆路径在真正发出时由 sendRequest() 记录；确认续写的请求也要等到实际发送。
    if (!trace) clock?.first('sentMs');
    sentMs ??= elapsedMs();
  }
  function responseObserver(requestSignal: AbortSignal) {
    return options.onResponseBody && ((response: Response) => {
      void observeResponseBody(response, requestSignal, options.onResponseBody!, options.timeoutSeconds ?? 120,
        snapshot.channel.protocol, [...secrets, ...browserCredentials()])
        .catch(() => { /* Inspection cannot affect transport. */ });
    });
  }
  function headers(response: Response, signal: AbortSignal) {
    clock?.first('headersMs');
    lastHttp = response.status;
    if (!signal.aborted) observe({ httpStatus: response.status, complete: false });
  }
  function continuation(usage?: Usage) {
    if (inspectionId) requestInspections.finish(inspectionId, usage);
    inspectionId = undefined;
  }
  function finish(usage?: Usage) {
    try { if (inspectionId) requestInspections.finish(inspectionId, inspectionUsage ?? usage); }
    catch { /* 诊断观察器失败不改变响应。 */ }
  }
  function bind(target: object) {
    if (inspectionId) requestInspections.bindResponse(target, inspectionId);
  }
  function attach(target: unknown, status?: number, phase?: ReturnType<typeof failurePhase>) {
    attachObservedRequest(target, {
      model: snapshot.model,
      protocol: snapshot.channel.protocol,
      stream: trace?.requestedStream ?? options.stream === true,
      relayEnabled, relayUsed: relay.used,
      relayProbe: seen.relayProbe, automaticRelay: seen.automaticRelay,
      httpStatus: status,
      ...(typeof options.timeoutSeconds === 'number' ? { timeoutSeconds: options.timeoutSeconds } : {}),
      elapsedMs: elapsedMs(),
      requestSentMs: sentMs,
      firstByteMs: firstResponseByteMs,
      requestChars: metrics.requestChars,
      ...(trace ? { bytes: trace.bytes, complete: trace.complete } : { bytes: metrics.responseBytes, complete: seen.complete }),
      finishReason: trace?.finish ?? trace?.rawFinish ?? seen.finishReasons?.[0],
      ...(phase ? { phase } : {}),
      ...(typeof seen.errorPresent === 'boolean' ? { errorInBody: seen.errorPresent } : {}),
    }, secrets);
  }
  function success(result: object) {
    bind(result);
    observeLifecycle(result);
    attach(result, lastHttp);
  }
  function failure(failure: unknown, recoverInterruptedStory: boolean) {
    observeLifecycle(failure);
    const status = failure instanceof AiError && typeof failure.status === 'number' && failure.status >= 100
      ? failure.status : recoverInterruptedStory && trace?.interruptedStoryText ? trace.status : lastHttp;
    const field = failure instanceof AiError ? failure.details?.fieldPath : undefined;
    const headersSeen = trace?.clock.marks.headersMs !== undefined || lastHttp !== undefined;
    const phase = (options.creationCompletion && field === 'creation.protocol_finish' ? 'upstream_error' as const : undefined)
      ?? failurePhase(field, clock?.marks.deadlinePhase)
      ?? (failure instanceof AiError && failure.code === 'network' && !headersSeen ? 'upstream_connect' as const : undefined)
      ?? (failure instanceof AiError && failure.code === 'stream_interrupted' ? 'upstream_read' as const : undefined);
    attach(failure, status, phase);
    return field;
  }
  function finishFailure(failure: unknown) {
    try { if (inspectionId) requestInspections.finish(inspectionId, trace ? trace.usage : progress.usage, safeAiError(failure).code); }
    catch { /* 保留原始失败语义。 */ }
  }
  function close() {
    if (trace) metrics.responseBytes = trace.bytes;
    trace?.clock.first('clientEndMs');
    if (trace) observe({ deliveryRecovery: trace.deliveryRecovery, tavern: { timeline: { ...trace.clock.marks }, calls: trace.calls, bytes: trace.bytes, complete: trace.complete,
      upstreamStatus: trace.status, upstreamFinish: trace.finish, upstreamUsage: trace.usage, upstreamError: trace.error?.code,
      requestedStream: trace.requestedStream, contentType: trace.contentType, formatEvidence: trace.formatEvidence,
      cancelled: trace.cancelled === true, readerEof: trace.readerEof === true, readError: trace.readError === true, rawFinish: trace.rawFinish,
      wrapperFormat: trace.wrapperFormat, wrapperBodyRead: trace.wrapperBodyRead === true, restored: trace.restored === true,
      boundary: trace.boundary, normalized: trace.normalized, wrapper: trace.wrapper } });
  }
  return {
    sending, responseObserver, headers, continuation, finish, bind, success, failure, finishFailure, close, observe, receivedBytes,
    set inspectionUsage(value: Usage | undefined) { inspectionUsage = value; },
    get automaticRelay() { return seen.automaticRelay; },
    get finishReason() { return seen.finishReasons?.[0]; },
    get sentMs() { return sentMs; },
    get firstResponseByteMs() { return firstResponseByteMs; },
    get responseBytes() { return metrics.responseBytes; },
    wholeJsonFallback() { metrics.wholeJsonFallback = true; },
  };
}
