import { observeResponseBody, type ResponseBodyObservation } from './responseBodyObservation';
import type { LiteraryProgress } from '../../presets/literaryPreview';
import type { LiterarySession } from '../../presets/spreset/literarySession';
import { fetchWithRelay, relayAttempt, type ConfirmedTransmission } from './corsRelay';
import { relayTarget, relayUpstreamHeader } from './relayTarget';
import { observeGenerationRelayAddress, probeGenerationRelay } from './generationRelayProbe';
import { nativeFetch } from '../../presets/tavern/fetch';
import type { GenerationType } from '../../presets/tavern/events';
import { insertPlayerWorldbook, worldbookWire, type PlayerWorldbook } from '../../prompts/playerWorldbook';
import { sendTavern, type TavernHost } from '../../presets/tavern/backend';
import { readStoryJson, safeMime } from '../../presets/tavern/responseFormat';
import { newTrace, type UpstreamTrace } from '../../presets/tavern/upstream';
import type { Sampling } from '../../presets/package';
import type { OracleRequestScope } from '../../presets/meowssiah219/cache';
import { AiError, carryGenerationFailureAdvice, manualRetryOnly, postDeliveryUnknown, safeAiError, setGenerationFailureAdvice } from './errors';
import { browserCredentials } from './credentials';
import { requestInspections } from './inspection';
import type { InspectionScope } from './inspection';
import type { RequestSnapshot } from './snapshot';
import { secretFor } from './snapshot';
import { canTryModelCandidate, modelListCandidates, parseModelPage, safeModelListEndpoint } from './modelListing';
import type { ModelListDiagnostics, ModelListFailureDiagnostics } from './modelListing';
import {
  wireRequest,
  responseText,
  rejectedUpstream,
  nativeReasoning,
  usageFrom,
  authHeaders,
  endpoint,
  record,
  array,
  string,
} from './protocols';
import type { AiMessage, Usage } from './protocols';
function addUsage(first?: Usage, second?: Usage): Usage | undefined {
  if (!first) return second;
  if (!second) return first;
  const result: Usage = {};
  for (const key of ['inputTokens', 'outputTokens', 'totalTokens', 'reasoningTokens', 'cacheReadTokens', 'cacheWriteTokens'] as const) {
    if (first[key] !== undefined || second[key] !== undefined)
      result[key] = (first[key] ?? 0) + (second[key] ?? 0);
  }
  return result;
}
import { preparationSeconds } from './storyPreparation';
import { StoryClock, type TimeoutKind } from '../../presets/tavern/timing';
import { FINISH_TAIL_MS, readSse } from './sse';
import { rememberThinkingCapability, unsupportedThinkingParameter, blockThinkingCapability } from './thinking';
import { checkFinish, normalTextFinish, providerToolFinish, LeadingThink, rememberPresetSamplingRejection, rememberUnsupported, splitLeadingThink, unsupportedParameter } from './compat';
import { isGeminiCompatible, isOpenAiCompatible } from './configuration';
import type { Protocol } from './configuration';
import { vertexErrorCode } from './vertex';
import { rawResponseObservation, responseDiagnostics, mergeResponseDiagnostics, responseObservationText } from './responseContent';
import type { RawResponseObservation, ResponseDiagnostics } from './responseContent';
import { attachFailureDiagnostic, attachObservedRequest, carryFailureDiagnostic, classifyUpstreamPayload, diagnosticSecrets, failurePhase, readFailureDiagnostic } from './failureDiagnostic';

export interface RequestOptions {
  /** Assistant only. Native frames stay in the current task, outside Story delivery and inspection. */
  assistantTools?: {
    prepare: (body: Record<string, unknown>) => void;
    capture: (value: unknown, streaming: boolean) => boolean;
    readonly hasCalls: boolean;
  };
  /** In the formal workflow, a free model-list probe chooses the route before sending generation. */
  automaticRelay?: boolean;
  /** A player-authorized single POST must not be replayed on an ambiguous network failure. */
  singleTransport?: boolean;
  /** One-use dispatch gate for an explicitly confirmed, uncredited Story fragment. */
  confirmedTransmission?: ConfirmedTransmission;
  storyClock?: import('../../presets/tavern/timing').StoryClock;
  presetSampling?: Sampling;
  spresetPrototype?: boolean;
  oracleStory?: boolean;
  oracleEdition?: '2.1.9-3';
  oracleRequestScope?: OracleRequestScope;
  oracleComment?: boolean;
  tavernType?: GenerationType;
  theaterHost?: TavernHost;
  /** Frozen reference records for checking the bundled script’s final tool declaration. */
  nativeDeliveryReference?: readonly AiMessage[];
  storyDeliveryTool?: string;
  /** Internal Story-only handoff: caller must strictly validate received content. */
  validateStoryOutputLimit?: boolean;
  /** Expose received plain Story text on a transport failure for strict parsing by the runtime. */
  recoverInterruptedStory?: boolean;
  playerWorldbook?: PlayerWorldbook;
  onResponseDiagnostics?: (diagnostics: ResponseDiagnostics) => void;
  onResponseBody?: (observation: ResponseBodyObservation) => void;
  signal?: AbortSignal;
  timeoutSeconds?: number;
  streamTimeouts?: { idle: number; total: number };
  /** Only the audited built-in host can replay an original upstream transport failure. */
  retryableTavernHost?: boolean;
  stream?: boolean;
  onDelta?: (text: string) => void;
  onReasoningDelta?: (text: string) => void;
  /** Read-only observations before compatibility extraction; not a second request. */
  onRawTextDelta?: (text: string) => void;
  onNativeReasoningDelta?: (text: string) => void;
  /** Ephemeral Story reader. Only onDelta receives the final processor delivery. */
  onLiteraryPreview?: LiteraryProgress;
  onTheaterPlain?: UpstreamTrace['onTheaterPlain'];
  /** Lazily snapshot partial arguments for the diagnostic viewer. Clear after successful verification. */
  onUnverifiedTool?: (read?: () => string) => void;
  /** Read-only event observation; never used as accepted model text. */
  onRawResponse?: (event: RawResponseObservation) => void;
  /** Only public text actually extracted from a leading <think> block. */
  onCompatibilityReasoningDelta?: (text: string) => void;
  onActivity?: (kind: 'content' | 'reasoning') => void;
  inspection?: InspectionScope;
  /** Use creation-specific diagnostics without changing turn generation. */
  creationCompletion?: true;
  recordInspection?: boolean;
}
export interface ModelListOptions extends RequestOptions {
  onDiagnostics?: (diagnostics: ModelListDiagnostics) => void;
  onFailureDiagnostics?: (diagnostics: ModelListFailureDiagnostics) => void;
}
export interface AiResponse {
  text: string;
  automaticRelay?: true;
  outputLimited?: boolean;
  nativeReasoning?: string;
  usage?: Usage;
  diagnostics: string[];
  protocol: RequestSnapshot['channel']['protocol'];
  model: string;
}
async function operation<T>(
  options: RequestOptions,
  run: (signal: AbortSignal) => Promise<T>,
  clock?: StoryClock,
  limits?: RequestOptions['streamTimeouts'],
  prepareTransport?: (signal: AbortSignal) => Promise<void>,
): Promise<T> {
  if (options.signal?.aborted) throw new AiError('cancelled');
  if (
    !Number.isFinite(options.timeoutSeconds ?? 120) ||
    (options.timeoutSeconds ?? 120) <= 0 ||
    (options.timeoutSeconds ?? 120) > 3600
  )
    throw new AiError('configuration');
  if (limits && (!Number.isFinite(limits.idle) || !Number.isFinite(limits.total) ||
      limits.idle <= 0 || limits.total < limits.idle || limits.total > 7200)) throw new AiError('configuration');
  const controller = new AbortController();
  let timedOut = false;
  const cancel = () => { clock?.userCancel(); controller.abort(); };
  const expire = (kind: TimeoutKind) => {
    if (controller.signal.aborted) return;
    clock?.deadline();
    if (clock) clock.marks.timeoutKind = kind;
    timedOut = true;
    controller.abort();
  };
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  function startBudget(probeMs: number) {
    if (clock) {
      clock.marks.timeoutSeconds = options.timeoutSeconds ?? 120;
      clock.first('budgetStartMs');
    }
    const totalMs = (limits?.total ?? options.timeoutSeconds ?? 120) * 1000;
    const start = clock?.marks.preparationStartMs ?? clock?.marks.budgetStartMs;
    const elapsed = limits && clock && start !== undefined ? Math.max(0, clock.elapsed() - start - probeMs) : 0;
    timeout = setTimeout(() => expire('total'), Math.max(0, totalMs - elapsed));
    if (!limits || !clock) return;
    clock.marks.idleTimeoutSeconds = limits.idle;
    clock.marks.totalTimeoutSeconds = limits.total;
    clock.onProgress = () => {
      clearTimeout(idleTimer);
      const idleMs = (clock.idleKind() === 'preparation' ? preparationSeconds(options.timeoutSeconds ?? 120) : limits.idle) * 1000;
      // Give the SSE reader its full quiet window before the idle watchdog can expire.
      const quietTailWait = () => {
        const deadline = clock.quietTailDeadline();
        return deadline === undefined ? 0 : deadline + idleMs - performance.now();
      };
      const checkIdle = () => {
        // Incoming bytes may have moved the reader's deadline without producing a new output.
        const remaining = quietTailWait();
        if (remaining > 0) idleTimer = setTimeout(checkIdle, remaining);
        else expire(clock.idleKind());
      };
      idleTimer = setTimeout(checkIdle, Math.max(idleMs, quietTailWait()));
    };
    clock.onProgress();
  }
  options.signal?.addEventListener('abort', cancel, { once: true });
  if (options.signal?.aborted) controller.abort();
  let rejectAbort: (() => void) | undefined;
  const abort = new Promise<never>((_, reject) => {
    rejectAbort = () => reject(new AiError(timedOut ? 'timeout' : 'cancelled'));
    controller.signal.addEventListener('abort', rejectAbort, { once: true });
    if (controller.signal.aborted) rejectAbort();
  });
  try {
    const probeStarted = clock?.elapsed() ?? 0;
    if (prepareTransport) await Promise.race([prepareTransport(controller.signal), abort]);
    controller.signal.throwIfAborted();
    startBudget(prepareTransport && clock ? clock.elapsed() - probeStarted : 0);
    return await Promise.race([run(controller.signal), abort]);
  } catch (error) {
    if (controller.signal.aborted) throw new AiError(timedOut ? 'timeout' : 'cancelled');
    if (error instanceof AiError) throw error;
    throw new AiError('network');
  } finally {
    clearTimeout(timeout);
    clearTimeout(idleTimer);
    if (clock) clock.onProgress = undefined;
    options.signal?.removeEventListener('abort', cancel);
    if (rejectAbort) controller.signal.removeEventListener('abort', rejectAbort);
  }
}
/** Non-streaming Memory never saves from this observer. Only extract public provider fields. */
async function observeMemorySse(response: Response, protocol: RequestSnapshot['channel']['protocol'], signal: AbortSignal,
  options: RequestOptions): Promise<ResponseDiagnostics | undefined> {
  let complete = false;
  function rejectFrame(payload: unknown, errorEvent = false): never {
    attachFailureDiagnostic(response, classifyUpstreamPayload(payload, {
      transport: 'sse', httpStatus: response.status, errorEvent, metadataOnly: true,
    }));
    throw new AiError('rejected');
  }
  try {
    const body = response.clone().body;
    if (!body) return;
    for await (const event of readSse(body, signal)) {
      if (event.event === 'error') rejectFrame(ssePayload(event.data), true);
      if (event.data === '[DONE]' && isOpenAiCompatible(protocol)) { complete = true; break; }
      let data: Record<string, unknown>;
      try { data = record(JSON.parse(event.data)); } catch { throw new AiError('invalid_json'); }
      if (data.error || data.type === 'error' || (protocol === 'vertex' && vertexErrorCode(data))) rejectFrame(data);
      if (!signal.aborted) {
        const { raw, native } = responseObservationText(data, protocol, true);
        if (raw) options.onRawTextDelta?.(raw);
        if (native) options.onNativeReasoningDelta?.(native);
      }
      if (isOpenAiCompatible(protocol)) complete = checkFinish(record(array(data.choices)[0]).finish_reason) === true || complete;
      else if (isGeminiCompatible(protocol)) complete = checkFinish(record(array(data.candidates)[0]).finishReason, false, protocol) === true || complete;
      else {
        checkFinish(record(data.delta).stop_reason);
        complete ||= data.type === 'message_stop';
      }
    }
    return { transport: 'sse', complete, memorySseFailure: complete ? 'unexpected_transport' : 'stream_interrupted' };
  } catch (error) {
    return { transport: 'sse', complete: false, memorySseFailure: error instanceof AiError ? error.code : 'unknown' };
  }
}

function ssePayload(data: string) {
  try { return JSON.parse(data) as unknown; } catch { return data; }
}
export { manualRetryOnly } from './errors';
const quotaCodes = new Set([
  'insufficient_quota', 'insufficient_quota_error', 'billing_hard_limit_reached',
  'exceeded_current_quota_error', 'insufficient_balance', 'arrearage',
]);
function parseRetryAfter(header: string | null, now = Date.now()) {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (!trimmed || trimmed.length > 64) return undefined;
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isSafeInteger(seconds) ? seconds * 1000 : undefined;
  }
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return undefined;
  const delta = date - now;
  return Number.isFinite(delta) ? Math.max(0, delta) : undefined;
}
function quotaExhausted(body: unknown) {
  const root = record(body), nested = record(root.error);
  return [root.code, root.type, nested.code, nested.type].some((code) => typeof code === 'string' && quotaCodes.has(code.toLowerCase()));
}
function residualTool(data: unknown, delta: boolean) {
  return array(record(data).choices).some(value => {
    const choice = record(value), message = record(delta ? choice.delta : choice.message);
    return array(message.tool_calls).length > 0 || message.function_call != null || choice.finish_reason === 'tool_calls';
  });
}
function theaterResidualTool(data: unknown, protocol: Protocol, delta: boolean) {
  if (isOpenAiCompatible(protocol)) return residualTool(data, delta);
  const root = record(data);
  if (isGeminiCompatible(protocol)) return array(root.candidates).some(candidate =>
    array(record(record(candidate).content).parts).some(part => record(part).functionCall != null));
  if (delta) return record(root.content_block).type === 'tool_use' || record(root.delta).type === 'input_json_delta'
    || record(root.delta).stop_reason === 'tool_use';
  return root.stop_reason === 'tool_use' || array(root.content).some(block => record(block).type === 'tool_use');
}
/** Request-local provider text buffered by the literary wrapper when its upstream fails. */
export const interruptedTavernText = new WeakMap<AiError, string>();
export const interruptedStoryResponse = new WeakMap<AiError, { response: AiResponse; rawText?: string }>();

export class AiClient {
  constructor(private transport: typeof fetch = nativeFetch) {}
  private async response(
    url: string, init: RequestInit, signal: AbortSignal, relay: ReturnType<typeof relayAttempt>, snapshot?: RequestSnapshot,
    observe?: (value: ResponseDiagnostics) => void, presetSampling = false, trace?: UpstreamTrace, confirmed?: ConfirmedTransmission, clock = trace?.clock, onResponse?: (response: Response) => void,
    secrets: readonly string[] = [],
  ) {
    const markSent = () => {
      if (trace) { trace.calls++; trace.clock.first('sentMs'); }
    };
    const transport: typeof fetch = (target, request) => {
      markSent();
      return this.transport(target, request);
    };
    const response = await fetchWithRelay(transport, url, {
      ...init,
      signal,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    }, relay, confirmed && { transmission: confirmed, signal });
    if (signal.aborted) {
      void response.body?.cancel().catch(() => {});
      throw new AiError('cancelled');
    }
    onResponse?.(response);
    clock?.first('headersMs');
    if (trace) { trace.status = response.status; trace.contentType = safeMime(response.headers); }
    const relayError = relay.used && response.headers.get('X-Heijin-Relay-Error') === '1';
    const relayUnavailable = relay.used && !relayError && response.headers.get(relayUpstreamHeader) !== '1';
    if (!response.ok || relayUnavailable) {
      const status = response.status;
      // Only inspect JSON generation errors; list discovery handles its own status codes.
      if (!signal.aborted) observe?.({ transport: 'http', httpStatus: status, complete: false });
      if (relayUnavailable) {
        void response.body?.cancel().catch(() => {});
        const failure = new AiError('network', status, { fieldPath: 'channel.relay_unavailable' });
        attachFailureDiagnostic(failure, { phase: 'upstream_connect', ...(status >= 100 && status <= 599 ? { httpStatus: status, httpError: status < 200 || status >= 300 } : {}) });
        throw failure;
      }
      if (relayError) {
        const failure = new AiError(status >= 500 ? 'server' : 'rejected', status, { fieldPath: 'channel.relay' });
        attachFailureDiagnostic(failure, { phase: 'upstream_connect', ...(status >= 100 && status <= 599 ? { httpStatus: status, httpError: status < 200 || status >= 300 } : {}) });
        throw failure;
      }
      let parsedProvider: unknown;
      const vertex = snapshot?.channel.protocol === 'vertex';
      const metadataOnly = snapshot?.stage === 'diary' || snapshot?.stage === 'assistant';
      // Diary providers may return JSON without a JSON content type. Keep only the error category.
      if (snapshot && ([400, 422].includes(status) || (status === 404 && snapshot.channel.protocol === 'openai'))
        && (metadataOnly || ((snapshot.thinkingCapability !== 'none' || snapshot.channel.protocol === 'openai' || vertex || presetSampling)
          && response.headers.get('content-type')?.includes('application/json')))) {
        try {
          const error: unknown = await response.json();
          parsedProvider = error;
          if (!signal.aborted) observe?.({ ...responseDiagnostics(error, snapshot.channel.protocol), transport: 'http', httpStatus: status, complete: true });
          const provider = record(record(error).error);
          const note = (failure: AiError): never => {
            attachFailureDiagnostic(failure, classifyUpstreamPayload(error, { transport: 'json', httpStatus: status, metadataOnly }, secrets), secrets);
            throw failure;
          };
          if (snapshot.channel.protocol === 'openai' && typeof provider.code === 'string' && ['model_not_found', 'InvalidEndpointOrModel.NotFound', 'ModelNotFound'].includes(provider.code))
            note(new AiError('not_found', status, {fieldPath:'channel.model'}));
          if (status === 404) note(new AiError('not_found', status));
          if (!signal.aborted && snapshot.thinkingCapability !== 'none' && unsupportedThinkingParameter(error)) blockThinkingCapability(snapshot.channel, snapshot.model, snapshot.stage === 'assistant');
          const sentBody = record(typeof init.body === 'string' ? JSON.parse(init.body) : undefined);
          if (!signal.aborted && presetSampling && rememberPresetSamplingRejection(snapshot.channel, url, snapshot.model, error, sentBody))
            note(new AiError('parameter_adjusted', status));
          const parameter = snapshot.channel.protocol === 'openai' ? unsupportedParameter(error, {
            maxTokens: Object.hasOwn(sentBody, 'max_tokens'),
            temperature: !presetSampling && Object.hasOwn(sentBody, 'temperature'),
          }) : undefined;
          if (!signal.aborted && parameter) {
            rememberUnsupported(snapshot.channel, snapshot.model, parameter, snapshot.stage === 'assistant');
            note(new AiError('parameter_adjusted', status));
          }
          if (provider.code === 'unsupported_parameter' && typeof provider.param === 'string' && Object.hasOwn(sentBody, provider.param))
            note(new AiError('rejected', status, {fieldPath:'channel.parameter'}));
        } catch (error) { if (error instanceof AiError) throw error; /* 错误正文不外传，不猜测兼容能力，也不重发当前请求。 */ }
      }
      const retryAfterMs = status === 429 || status >= 500 ? parseRetryAfter(response.headers.get('retry-after')) : undefined;
      let quotaBody: unknown;
      const quota = parsedProvider === undefined && status === 429 && response.headers.get('content-type')?.toLowerCase().includes('json')
        ? await response.json().then((body) => { quotaBody = body; return quotaExhausted(body); }, () => false)
        : false;
      const vertexCode = vertex ? vertexErrorCode(parsedProvider ?? { code: status }) : undefined;
      const failureDetails = {
        ...(vertexCode === 'authorization' ? { fieldPath: 'channel.vertex.auth' } : {}),
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
        ...(quota ? { quota: true as const } : {}),
      };
      const failure = new AiError(
        vertexCode ?? (status === 401 || status === 403
          ? 'authorization'
          : status === 404
            ? 'not_found'
            : status === 429
              ? 'rate_limit'
              : status >= 500
                ? 'server'
                : 'rejected'),
        status,
        Object.keys(failureDetails).length ? failureDetails : undefined,
      );
      const body = quotaBody ?? parsedProvider;
      if (body !== undefined) attachFailureDiagnostic(failure, classifyUpstreamPayload(body, { transport: 'http', httpStatus: status, metadataOnly }, secrets), secrets);
      else if (status >= 100 && status <= 599) attachFailureDiagnostic(failure, { httpStatus: status, httpError: true });
      throw failure;
    }
    return response;
  }
  async generate(
    snapshot: RequestSnapshot,
    messages: readonly AiMessage[],
    options: RequestOptions = {},
  ): Promise<AiResponse> {
    // 私人日记只使用取消与超时控制，避免复用主线选项时带入世界书、调试回调或额外探测。
    const diary = snapshot.stage === 'diary';
    const assistant = snapshot.stage === 'assistant';
    const assistantTools = assistant ? options.assistantTools : undefined;
    if (diary)
      options = { signal: options.signal, timeoutSeconds: options.timeoutSeconds, stream: false, recordInspection: false };
    const secrets = [...diagnosticSecrets(snapshot), ...browserCredentials()];
    const theater = snapshot.stage === 'theater' || snapshot.stage === 'imagePrompt';
    const prototype = import.meta.env.DEV && options.spresetPrototype && snapshot.stage === 'story';
    const oracle = options.oracleStory && (snapshot.stage === 'story' || snapshot.stage === 'theater');
    let session: LiterarySession | undefined;
    // These operations keep their existing direct-only route.
    const directOnly = options.singleTransport || theater || snapshot.stage === 'phone' || ((prototype || oracle) && !options.confirmedTransmission);
    const relay = relayAttempt(snapshot.channel, snapshot.channel.generationRoute, directOnly);
    observeGenerationRelayAddress(snapshot.channel, assistant);
    const canProbe = options.automaticRelay === true && !options.confirmedTransmission &&
      !snapshot.channel.generationRoute && relay.origin;
    const allowOutputLimit = options.validateStoryOutputLimit === true || theater;
    const recoverInterruptedStory = options.recoverInterruptedStory === true
      && snapshot.stage === 'story' && snapshot.channel.protocol === 'openai' && options.stream === true;
    let directStoryText: string | undefined;
    let directStoryReasoning: string | undefined;
    const relayEnabled = relay.enabled;
    const started = performance.now();
    const compat = options.tavernType !== undefined &&
      (snapshot.stage === 'story' || (snapshot.stage === 'theater' && !!options.theaterHost));
    // 神域文学处理器和原型会话自行读取上游，不向本次时钟报告进度；沿用单一总时限，避免被无输出时限误判。
    const limits = (snapshot.stage === 'story' || assistant) && options.stream && !prototype && !oracle ? options.streamTimeouts : undefined;
    const clock = options.storyClock ?? (compat || limits ? new StoryClock() : undefined);
    const elapsedMs = () => clock?.elapsed() ?? Math.max(0, Math.round(performance.now() - started));
    const trace = compat ? newTrace(clock) : undefined;
    if (trace && snapshot.stage === 'theater') trace.onTheaterPlain = options.onTheaterPlain;
    let sentMs: number | undefined;
    let terminalEvidence: UpstreamTrace['boundary'];
    let readerEof = false, readError = false;
    const observeLifecycle = (target: unknown) => {
      if (!clock || (!limits && !trace)) return;
      const m = clock.marks;
      const eof = trace?.readerEof ?? readerEof;
      const boundary = trace ? trace.boundary ?? (trace.finish && !eof && !trace.readError ? 'finish_reason' : undefined) : terminalEvidence;
      attachFailureDiagnostic(target, {
        timeoutKind: m.timeoutKind, idleTimeoutSeconds: limits?.idle, totalTimeoutSeconds: limits?.total,
        firstByteMs: m.firstByteMs, firstContentMs: m.firstContentMs, firstReasoningMs: m.firstReasoningMs,
        firstArgumentsMs: m.firstArgumentsMs, lastProgressMs: m.lastProgressMs,
        readerEof: eof, readError: trace?.readError ?? readError,
        // readSse 也会在 EOF 交出缓冲中的最后一行；此时 [DONE] 没有完整的 SSE 帧边界。
        terminalEvidence: eof && boundary === 'done' ? 'eof' : boundary,
        wrapperComplete: trace ? trace.restored === true : undefined,
      }, diagnosticSecrets(snapshot));
    };
    const cleanup = compat ? new AbortController() : undefined;
    let diagnostics: string[] = [];
    let inspectionId: string | undefined;
    let inspectionUsage: Usage | undefined;
    let observedUsage: Usage | undefined;
    let outputLimited = false, unhandledTool = false, missingTheaterFinish = false;
    let lastHttp: number | undefined;
    let requestChars: number | undefined;
    let waitingForWholeResponse = options.stream !== true;
    let responseBytes: number | undefined, firstResponseByteMs: number | undefined;
    const receivedBytes = (bytes: number) => {
      if (!bytes) return;
      firstResponseByteMs ??= elapsedMs();
      responseBytes = (responseBytes ?? 0) + bytes;
    };
    let seen: ResponseDiagnostics = {};
    const finish = (reason: unknown) => {
      if (allowOutputLimit && typeof reason === 'string' && ['length', 'max_tokens'].includes(reason.toLowerCase())) outputLimited = true;
      if (trace && reason === 'tool_calls') return true;
      if (assistantTools?.hasCalls && providerToolFinish(snapshot.channel.protocol, reason)) return true;
      return checkFinish(reason, allowOutputLimit, snapshot.channel.protocol);
    };
    const observe = (value: ResponseDiagnostics) => {
      seen = mergeResponseDiagnostics(seen, value);
      if (!options.onResponseDiagnostics) return;
      try { options.onResponseDiagnostics(value); } catch { /* Observation never changes request semantics. */ }
    };
    try {
      const prepareTransport = canProbe && relayTarget(endpoint(snapshot, 'chat/completions'), canProbe, 'POST')
        ? async (signal: AbortSignal) => {
          const decision = await probeGenerationRelay(this.transport, snapshot, signal);
          signal.throwIfAborted();
          relay.route = decision.route;
          if (decision.diagnostic) observe({ relayProbe: decision.diagnostic, automaticRelay: decision.route === 'relay' });
        } : undefined;
      return await operation(options, async (signal) => {
        if (signal.aborted) throw new AiError('cancelled');
        const send = (wire: ReturnType<typeof wireRequest>, requestSignal: AbortSignal) => {
          diagnostics = wire.diagnostics;
          if (typeof wire.init.body === 'string') {
            requestChars = wire.init.body.length;
            try { options.playerWorldbook?.onWire?.(wire.init.body); }
            catch { /* Worldbook diagnostics cannot affect transport. */ }
          }
          try { if (options.recordInspection !== false) inspectionId = requestInspections.start(snapshot, wire.init.body, options.inspection, wire.presetSamplingInspection); }
          catch { /* Inspection cannot affect transport. */ }
          // 酒馆路径在真正发出时由 response() 记录；确认续写的请求也要等到实际发送。
          if (!trace) clock?.first('sentMs');
          sentMs ??= elapsedMs();
          return this.response(wire.url, wire.init, requestSignal, relay, snapshot, observe,
            wire.presetSamplingInspection !== undefined, trace, options.confirmedTransmission, clock,
            options.onResponseBody && ((response) => {
              void observeResponseBody(response, requestSignal, options.onResponseBody!, options.timeoutSeconds ?? 120,
                snapshot.channel.protocol, [...secrets, ...browserCredentials()])
                .catch(() => { /* Inspection cannot affect transport. */ });
            }), secrets).catch(error => {
            if (oracle && !options.confirmedTransmission && !requestSignal.aborted && error instanceof AiError &&
                ['channel.delivery_unknown', 'channel.http_delivery_unknown'].includes(error.details?.fieldPath ?? '')) {
              const directFailure = new AiError('network', undefined, { fieldPath: 'channel.oracle_direct_network' });
              carryGenerationFailureAdvice(error, directFailure);
              throw directFailure;
            }
            throw error;
          });
        };
        const playerWorldbook = options.playerWorldbook;
        if (oracle) {
          const { LiterarySession } = await import('../../presets/spreset/literarySession');
          session = new LiterarySession(signal, { title: '神域文学处理器',
            path: options.oracleEdition === '2.1.9-3' ? '/literature/meowssiah-219/sandbox.html' : '/literature/meowssiah/sandbox.html',
            tool: 'soliumbra_reply', field: 'game_content', optionalTextFields: options.oracleComment ? ['think_nya', 'comment'] : ['think_nya'], result: JSON.stringify({ ok:true }), recoverDelivery: true,
            useOriginalRequest: options.oracleEdition === '2.1.9-3',
            originalRequestScope: options.oracleEdition === '2.1.9-3' ? options.oracleRequestScope : undefined }, options.presetSampling);
        } else if (import.meta.env.DEV && prototype) {
          const { PrototypeSession } = await import('../../presets/spreset/session');
          session = new PrototypeSession(signal);
        }
        let response = session ? await send(await session.wire(snapshot, messages, options.stream === true, playerWorldbook), signal)
          : trace && cleanup && options.tavernType
          ? await sendTavern(snapshot, options.tavernType, [...messages], options.nativeDeliveryReference !== undefined ? undefined : options.presetSampling ?? {}, options.stream === true,
            AbortSignal.any([signal, cleanup.signal]), trace, send, options.nativeDeliveryReference, playerWorldbook, options.storyDeliveryTool, options.retryableTavernHost,
            options.onLiteraryPreview, options.onUnverifiedTool, secrets, options.theaterHost)
          : await send(worldbookWire(playerWorldbook, selection =>
              wireRequest(snapshot, insertPlayerWorldbook(messages, selection), options.stream === true, options.presetSampling, assistantTools?.prepare)), signal);
        const protocol = trace ? 'openai' : snapshot.channel.protocol;
        clock?.first('headersMs');
        lastHttp = response.status;
        if (!signal.aborted) observe({ httpStatus: response.status, complete: false });
        let text = '', reasoning = '',
          usage: Usage | undefined;
        // 部分中转忽略 stream:true 直接返回完整 JSON；按非流式读取，再一次性交给进度回调。
        const wholeJson = options.stream === true && /application\/json/i.test(response.headers.get('content-type') ?? '');
        waitingForWholeResponse ||= wholeJson;
        const streaming = trace ? safeMime(response.headers) === 'text/event-stream' : options.stream && !wholeJson;
        if (session) {
          let delivered = await session.read(response, snapshot, options, secrets);
          let priorUsage: Usage | undefined;
          while (!theater && 'continuation' in delivered && delivered.continuation) {
            signal.throwIfAborted();
            if (inspectionId) requestInspections.finish(inspectionId, delivered.usage);
            inspectionId = undefined;
            priorUsage = addUsage(priorUsage, delivered.usage);
            observe({ transport: delivered.transport, complete: true, finishReasons: [delivered.finish] });
            const next = session.continueContext(delivered.continuation);
            signal.throwIfAborted();
            response = await send(next, signal);
            signal.throwIfAborted();
            delivered = await session.read(response, snapshot, options, secrets);
          }
          if ('continuation' in delivered) throw new AiError('unsupported');
          text = delivered.text;
          reasoning = delivered.reasoning;
          inspectionUsage = delivered.usage;
          observedUsage = usage = addUsage(priorUsage, delivered.usage);
          signal.throwIfAborted();
          if (reasoning) options.onReasoningDelta?.(reasoning);
          options.onDelta?.(text);
          observe({ transport: delivered.transport, complete: true, finishReasons: [delivered.finish], deliveryRecovery: delivered.deliveryRecovery });
        } else if (!streaming) {
          // Inspect an unsolicited SSE copy without accepting it as a summary or
          // changing the ordinary JSON path (including mislabeled valid JSON).
          const memory = snapshot.stage === 'memory';
          const observedSse = memory && options.onResponseDiagnostics && safeMime(response.headers) === 'text/event-stream'
            ? observeMemorySse(response, protocol, signal, options) : undefined;
          let data: unknown;
          try {
            data = await readStoryJson(response, signal, trace ? undefined : receivedBytes);
            if (trace) trace.wrapperBodyRead = true;
          } catch (error) {
            const diagnostic = await observedSse;
            if (diagnostic && !signal.aborted) observe(diagnostic);
            let failure = new AiError('invalid_json');
            if (options.creationCompletion && !signal.aborted) {
              if (!(error instanceof SyntaxError)) failure = new AiError('stream_interrupted', undefined, { fieldPath: 'creation.transport' });
              else if (!responseBytes) failure = new AiError('empty');
            }
            carryFailureDiagnostic(response, failure);
            throw failure;
          }
          const diagnostic = responseDiagnostics(data, protocol, false, options.creationCompletion);
          if (!signal.aborted) observe({ ...diagnostic, httpStatus: response.status, complete: true });
          if (theater && responseDiagnostics(data, protocol).errorPresent) throw rejectedUpstream(protocol, record(data), 'json', secrets, response.status);
          if (theater && theaterResidualTool(data, protocol, false)) throw new AiError('invalid_output');
          if (trace && residualTool(data, false)) throw new AiError('invalid_output', undefined, { fieldPath: 'tavern.unhandled_tool' });
          usage = usageFrom(data, protocol); observedUsage = usage;
          if (!signal.aborted) {
            if (options.onRawResponse) options.onRawResponse(rawResponseObservation(data, protocol));
            const { raw, native } = responseObservationText(data, protocol);
            if (raw) options.onRawTextDelta?.(raw);
            if (native) options.onNativeReasoningDelta?.(native);
          }
          if (allowOutputLimit) {
            const d = record(data);
            const terminal = finish(isOpenAiCompatible(protocol) ? record(array(d.choices)[0]).finish_reason : isGeminiCompatible(protocol) ? record(array(d.candidates)[0]).finishReason : d.stop_reason);
            missingTheaterFinish = theater && !terminal;
          }
          if (allowOutputLimit && responseDiagnostics(data, protocol).refusal) {
            const failure = new AiError('content_filter');
            attachFailureDiagnostic(failure, { phase: 'upstream_error', upstreamClass: 'content_filter' });
            throw failure;
          }
          assistantTools?.capture(data, false);
          const creationFinish = options.creationCompletion && diagnostic.finishReasons?.[0];
          const creationLimited = Boolean(creationFinish && ['length', 'max_tokens', 'output_limit'].includes(creationFinish.toLowerCase()));
          try {
            text = responseText(data, protocol, creationLimited ? 'creation' : allowOutputLimit, secrets, diary || assistant, assistantTools?.hasCalls);
          } catch (error) {
            if (creationFinish && error instanceof AiError && ['stream_interrupted', 'invalid_output'].includes(error.code))
              throw new AiError(error.code, error.status, { fieldPath: 'creation.protocol_finish' });
            throw error;
          }
          reasoning = nativeReasoning(data, protocol);
          if (isOpenAiCompatible(protocol) || options.creationCompletion) {
            // Markdown indentation distinguishes an assistant code sample from a tool request.
            const split = splitLeadingThink(text, diary || assistant);
            text = split.content;
            if (split.reasoning && !signal.aborted) options.onCompatibilityReasoningDelta?.(split.reasoning);
            if (!reasoning) reasoning = split.reasoning;
          }
          if (options.creationCompletion) {
            const envelope = isOpenAiCompatible(protocol) ? 'choices' : isGeminiCompatible(protocol) ? 'candidates' : 'content';
            if (diagnostic.refusal) throw new AiError('content_filter');
            if (creationLimited) throw new AiError('output_limit', undefined,
              !text.trim() && (reasoning.trim() || (usage?.reasoningTokens ?? 0) > 0)
                ? { fieldPath: 'creation.reasoning_output_limit' } : undefined);
            if (diagnostic.structure?.[envelope] !== 'array') throw new AiError('invalid_json', undefined, { fieldPath: 'creation.protocol_response' });
          }
          if ((wholeJson || theater) && !signal.aborted) {
            if (reasoning) { options.onActivity?.('reasoning'); options.onReasoningDelta?.(reasoning); }
            if (text) { options.onActivity?.('content'); options.onDelta?.(text); }
          }
        } else {
          // Content-Type 不可靠（有的中转写成 text/plain），只要有响应体就按 SSE 解析；是否完整由结束标记判断。
          if (!response.body) throw new AiError('stream_interrupted');
          let terminal = false, nativeSeen = false;
          const think = isOpenAiCompatible(protocol) ? new LeadingThink(assistant) : undefined;
          let tailDeadline: number | undefined;
          let providerEnd: unknown;
          const original = !trace && snapshot.stage === 'story';
          const timedReader = original || assistant;
          for await (const event of readSse(response.body, signal, timedReader ? {
            tailDeadline: () => tailDeadline,
            onTail: incomplete => { if (!incomplete) terminalEvidence = 'finish_reason'; },
            onBytes: bytes => { clock?.bytes(); receivedBytes(bytes); },
            onEof: () => { readerEof = true; if (terminal) terminalEvidence = 'eof'; },
            onReadError: () => { readError = true; },
          } : trace ? undefined : { onBytes: receivedBytes })) {
            if (event.event === 'error') throw rejectedUpstream(protocol, ssePayload(event.data), 'sse', secrets, response.status, { errorEvent: true, metadataOnly: assistant });
            if (event.data === '[DONE]' && isOpenAiCompatible(protocol)) {
              terminal = true;
              if (timedReader) terminalEvidence = 'done';
              break;
            }
            let data: Record<string, unknown>;
            try {
              data = record(JSON.parse(event.data));
            } catch {
              throw new AiError('invalid_json');
            }
            if (!signal.aborted) observe({ ...responseDiagnostics(data, protocol, true), httpStatus: response.status, complete: false });
            if (data.error || data.type === 'error' || (protocol === 'vertex' && vertexErrorCode(data)))
              throw rejectedUpstream(protocol, data, 'sse', secrets, response.status, { metadataOnly: assistant });
            if (assistantTools?.capture(data, true)) clock?.progress('firstArgumentsMs');
            if (theater && theaterResidualTool(data, protocol, true)) throw new AiError('invalid_output');
            if (trace && residualTool(data, true)) unhandledTool = true;
            const { raw: rawDelta, native } = responseObservationText(data, protocol, true);
            if (!signal.aborted) {
              if (options.onRawResponse) options.onRawResponse(rawResponseObservation(data, protocol, true));
              if (rawDelta) options.onRawTextDelta?.(rawDelta);
              if (native) options.onNativeReasoningDelta?.(native);
            }
            if (allowOutputLimit && responseDiagnostics(data, protocol, true).refusal) {
              const failure = new AiError('content_filter');
              attachFailureDiagnostic(failure, { phase: 'upstream_error', upstreamClass: 'content_filter' });
              throw failure;
            }
            const nextUsage = usageFrom(data, protocol);
            if (nextUsage) usage = { ...usage, ...nextUsage };
            observedUsage = usage;
            let delta = '';
            let thinkReasoning = '';
            if (isOpenAiCompatible(protocol)) {
              const choice = record(array(data.choices)[0]);
              if (original && providerEnd && (rawDelta || native || residualTool(data, true) ||
                  (choice.finish_reason && choice.finish_reason !== providerEnd))) throw new AiError('invalid_output');
              if (original && residualTool(data, true)) throw new AiError('unsupported');
              if (finish(choice.finish_reason)) {
                terminal = true;
                providerEnd = choice.finish_reason;
                if (timedReader && (normalTextFinish(providerEnd) || (assistant && providerToolFinish(protocol, providerEnd))) && tailDeadline === undefined) {
                  tailDeadline = performance.now() + FINISH_TAIL_MS;
                  clock?.beginTail();
                }
              }
              const split = think!.push(string(record(choice.delta).content));
              delta = split.content; thinkReasoning = split.reasoning;
            } else if (isGeminiCompatible(protocol)) {
              if (record(data.promptFeedback).blockReason) {
                const failure = new AiError('content_filter');
                attachFailureDiagnostic(failure, { phase: 'upstream_error', upstreamClass: 'content_filter' });
                throw failure;
              }
              const candidate = record(array(data.candidates)[0]);
              if (finish(candidate.finishReason)) terminal = true;
              delta = array(record(candidate.content).parts)
                .filter((part) => record(part).thought !== true)
                .map((part) => string(record(part).text))
                .join('');
            } else {
              if (data.type === 'content_block_start' && record(data.content_block).type === 'text')
                delta = string(record(data.content_block).text);
              if (data.type === 'content_block_delta' && record(data.delta).type === 'text_delta')
                delta = string(record(data.delta).text);
              finish(record(data.delta).stop_reason);
              if (data.type === 'message_stop') {
                terminal = true;
                if (timedReader) terminalEvidence = 'message_stop';
                if (theater) break;
              }
            }
            if (timedReader) {
              if (rawDelta.trim()) clock?.progress('firstContentMs');
              if (native.trim()) clock?.progress('firstReasoningMs');
            }
            if (native) nativeSeen = true;
            // 服务已单独给出思考时，不再把正文里的 <think> 重复算进去。
            const reasoningDelta = native || (nativeSeen ? '' : thinkReasoning);
            reasoning += reasoningDelta;
            if (reasoning.length > 2_000_000) throw new AiError('invalid_output');
            if (!signal.aborted) {
              if (thinkReasoning) options.onCompatibilityReasoningDelta?.(thinkReasoning);
              if (reasoningDelta) { options.onActivity?.('reasoning'); options.onReasoningDelta?.(reasoningDelta); }
              if (delta) options.onActivity?.('content');
            }
            text += delta;
            if (text.length > 8_000_000) throw new AiError('invalid_output');
            if (recoverInterruptedStory && original) {
              directStoryText = text;
              directStoryReasoning = reasoning;
            }
            if (delta && !signal.aborted) options.onDelta?.(delta);
            if (timedReader && protocol === 'anthropic' && data.type === 'message_stop') break;
          }
          if (think) {
            const rest = think.end();
            if (rest.content) { text += rest.content; if (!signal.aborted) { options.onActivity?.('content'); options.onDelta?.(rest.content); } }
            if (rest.reasoning && !signal.aborted) options.onCompatibilityReasoningDelta?.(rest.reasoning);
            if (rest.reasoning && !nativeSeen) { reasoning += rest.reasoning; if (!signal.aborted) options.onReasoningDelta?.(rest.reasoning); }
          }
          if (trace) trace.wrapperBodyRead = true;
          if (!terminal) throw new AiError('stream_interrupted', undefined, trace ? { fieldPath: 'tavern.wrapper.missing_finish' } : undefined);
          if (!signal.aborted) observe({ transport: 'sse', complete: true });
        }
        if (text.length > 8_000_000 || reasoning.length > 2_000_000) throw new AiError('invalid_output');
        if (trace) {
          if (trace.error) throw trace.error;
          if (!trace.complete || trace.calls !== 1) throw new AiError('stream_interrupted', undefined, { fieldPath: 'tavern.upstream.incomplete' });
          if (unhandledTool) throw new AiError('invalid_output', undefined, { fieldPath: 'tavern.unhandled_tool' });
          usage = trace.usage;
          outputLimited ||= ['length', 'max_tokens'].includes(trace.finish?.toLowerCase() ?? '');
          if ((options.nativeDeliveryReference !== undefined || trace.matchesDelivery) && !trace.matchesDelivery?.(text))
            throw new AiError(outputLimited ? 'output_limit' : 'unsupported', undefined,
              outputLimited ? undefined : { fieldPath: 'tavern.native_delivery.response' });
        }
        if (!text.trim() && !assistantTools?.hasCalls) throw new AiError('empty');
        if (missingTheaterFinish) throw new AiError('stream_interrupted');
        if (trace) {
          trace.restored = true;
          trace.clock.first('restoredMs');
          if (!signal.aborted) options.onUnverifiedTool?.();
        }
        try { if (inspectionId) requestInspections.finish(inspectionId, inspectionUsage ?? usage); }
        catch { /* 诊断观察器失败不改变响应。 */ }
        const result: AiResponse = { text, ...(seen.automaticRelay ? { automaticRelay: true } : {}), ...(outputLimited ? { outputLimited: true } : {}),
          ...(reasoning ? { nativeReasoning: reasoning } : {}), usage, diagnostics, protocol: snapshot.channel.protocol, model: snapshot.model };
        if (inspectionId) requestInspections.bindResponse(result, inspectionId);
        observeLifecycle(result);
        // 成功返回后，校验失败仍要带上这次请求已经看见的事实，不能事后从原文猜。
        attachObservedRequest(result, {
          model: snapshot.model,
          protocol: snapshot.channel.protocol,
          stream: trace?.requestedStream ?? options.stream === true,
          relayEnabled, relayUsed: relay.used,
          relayProbe: seen.relayProbe, automaticRelay: seen.automaticRelay,
          httpStatus: lastHttp,
          ...(typeof options.timeoutSeconds === 'number' ? { timeoutSeconds: options.timeoutSeconds } : {}),
          elapsedMs: elapsedMs(),
          requestSentMs: sentMs,
          firstByteMs: firstResponseByteMs,
          requestChars,
          ...(trace ? { bytes: trace.bytes, complete: trace.complete } : { bytes: responseBytes, complete: seen.complete }),
          finishReason: trace?.finish ?? trace?.rawFinish ?? seen.finishReasons?.[0],
          ...(typeof seen.errorPresent === 'boolean' ? { errorInBody: seen.errorPresent } : {}),
        }, secrets);
        return result;
      }, clock, limits, prepareTransport);
    } catch (error) {
      let failure = options.signal?.aborted || (error instanceof AiError && error.code === 'timeout') ? error : trace?.error ?? error;
      if (failure instanceof AiError && failure.code === 'timeout' && relay.awaitingPostResponse) {
        const uncertain = postDeliveryUnknown('timeout', relay.used, relay.directHttp);
        carryFailureDiagnostic(failure, uncertain);
        failure = uncertain;
      }
      if (options.confirmedTransmission?.sent && failure instanceof AiError &&
          (failure.code === 'network' || failure.code === 'timeout' ||
           (failure.code === 'server' && failure.details?.fieldPath === 'channel.relay'))) {
        const uncertain = new AiError(failure.code, failure.status, { fieldPath: 'channel.continuation_delivery_unknown' });
        carryGenerationFailureAdvice(failure, uncertain);
        carryFailureDiagnostic(failure, uncertain);
        failure = uncertain;
      }
      // Relay policy follows the actual transport. The script host can only replay an eligible failed request;
      // 神域文学处理器与原型会话只允许手动重试，避免再付一笔。
      if ((relay.used || prototype || oracle) && failure instanceof AiError) manualRetryOnly.add(failure);
      if (trace && failure instanceof AiError) {
        if (failure.code === 'timeout' && trace.normalized === 'sse' && !trace.complete) trace.boundary ??= 'timeout';
        const upstreamTimeout = failure.code === 'timeout' && !trace.complete && trace.clock.marks.sentMs !== undefined &&
          (['awaiting_headers', 'awaiting_bytes', 'upstream_read'].includes(trace.clock.marks.deadlinePhase ?? ''));
        const upstreamClass = readFailureDiagnostic(failure)?.upstreamClass;
        const serviceFailure = failure.code === 'server' || (failure.code === 'rate_limit' && !failure.details?.quota) ||
          (failure.code === 'rejected' && ['overload', 'rate_limit', 'internal'].includes(upstreamClass ?? ''));
        const upstreamFailure = failure === trace.error && !trace.complete &&
          ((failure.code === 'network' && !trace.status) || serviceFailure ||
            (failure.code === 'stream_interrupted' && (trace.readError || (trace.readerEof &&
              ['tavern.upstream.missing_finish', 'tavern.upstream.message_stop'].includes(failure.details?.fieldPath ?? '')))));
        if (!trace.retryableHost || trace.calls !== 1 || !(upstreamTimeout || upstreamFailure))
          manualRetryOnly.add(failure);
        trace.cancelled = failure.code === 'cancelled' || failure.code === 'timeout';
      }
      if (trace && !trace.complete && failure instanceof AiError) {
        const timeoutText = failure.code === 'timeout' && !options.signal?.aborted &&
          (!trace.error || trace.error.code === 'cancelled') ? trace.readInterruptedToolText?.() : undefined;
        const partial = trace.bufferedPlainText?.trim() ? trace.bufferedPlainText
          : trace.interruptedToolText ?? timeoutText ?? trace.interruptedStoryText;
        if (partial) interruptedTavernText.set(failure, partial);
      }
      observeLifecycle(failure);
      const status = failure instanceof AiError && typeof failure.status === 'number' && failure.status >= 100
        ? failure.status : recoverInterruptedStory && trace?.interruptedStoryText ? trace.status : lastHttp;
      const field = failure instanceof AiError ? failure.details?.fieldPath : undefined;
      const headersSeen = trace?.clock.marks.headersMs !== undefined || lastHttp !== undefined;
      const phase = (options.creationCompletion && field === 'creation.protocol_finish' ? 'upstream_error' as const : undefined)
        ?? failurePhase(field, clock?.marks.deadlinePhase)
        ?? (failure instanceof AiError && failure.code === 'network' && !headersSeen ? 'upstream_connect' as const : undefined)
        ?? (failure instanceof AiError && failure.code === 'stream_interrupted' ? 'upstream_read' as const : undefined);
      attachObservedRequest(failure, {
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
        requestChars,
        ...(trace ? { bytes: trace.bytes, complete: trace.complete } : { bytes: responseBytes, complete: seen.complete }),
        finishReason: trace?.finish ?? trace?.rawFinish ?? seen.finishReasons?.[0],
        phase,
        ...(typeof seen.errorPresent === 'boolean' ? { errorInBody: seen.errorPresent } : {}),
      }, secrets);
      if (recoverInterruptedStory && !options.signal?.aborted && failure instanceof AiError && failure.code === 'stream_interrupted') {
        const finish = seen.finishReasons?.[0];
        const rawText = trace?.calls === 1 ? trace.interruptedStoryText : undefined;
        const direct = !trace && !outputLimited && (readError || readerEof) && (!finish || normalTextFinish(finish));
        const payload = rawText ? splitLeadingThink(rawText) : direct
          ? { content: directStoryText, reasoning: directStoryReasoning } : undefined;
        if (payload?.content?.trim()) {
          const response: AiResponse = { text: payload.content, nativeReasoning: payload.reasoning,
            diagnostics, usage: trace?.usage ?? observedUsage, protocol: snapshot.channel.protocol, model: snapshot.model };
          carryFailureDiagnostic(failure, response);
          if (inspectionId) requestInspections.bindResponse(response, inspectionId);
          interruptedStoryResponse.set(failure, { response, rawText });
        }
      }
      const upstreamClass = readFailureDiagnostic(failure)?.upstreamClass;
      if (failure instanceof AiError && failure.code === 'rejected' && !field && upstreamClass === 'content_filter') {
        setGenerationFailureAdvice(failure, 'content_filter');
      }
      if (failure instanceof AiError && failure.code === 'timeout' && !options.confirmedTransmission &&
          upstreamClass !== 'relay_timeout_suspected' && sentMs !== undefined && clock?.marks.upstreamCompleteMs === undefined) {
        const waiting = clock?.idleKind();
        if (waitingForWholeResponse || waiting === 'headers' || waiting === 'first_output' || (!clock && firstResponseByteMs === undefined)) {
          setGenerationFailureAdvice(failure, 'generation_timeout');
        }
      }
      try { if (inspectionId) requestInspections.finish(inspectionId, trace ? trace.usage : observedUsage, safeAiError(failure).code); }
      catch { /* 保留原始失败语义。 */ }
      throw failure;
    } finally {
      trace?.clock.first('clientEndMs');
      if (trace) observe({ deliveryRecovery: trace.deliveryRecovery, tavern: { timeline: { ...trace.clock.marks }, calls: trace.calls, bytes: trace.bytes, complete: trace.complete,
        upstreamStatus: trace.status, upstreamFinish: trace.finish, upstreamUsage: trace.usage, upstreamError: trace.error?.code,
        requestedStream: trace.requestedStream, contentType: trace.contentType, formatEvidence: trace.formatEvidence,
        cancelled: trace.cancelled === true, readerEof: trace.readerEof === true, readError: trace.readError === true, rawFinish: trace.rawFinish,
        wrapperFormat: trace.wrapperFormat, wrapperBodyRead: trace.wrapperBodyRead === true, restored: trace.restored === true,
        boundary: trace.boundary, normalized: trace.normalized, wrapper: trace.wrapper } });
      session?.dispose();
      cleanup?.abort();
    }
  }
  async listModels(snapshot: RequestSnapshot, options: ModelListOptions = {}): Promise<string[]> {
    // Vertex v1 has no publisher model catalog for a project's generateContent access.
    if (snapshot.channel.protocol === 'vertex') throw new AiError('unsupported');
    const relay = relayAttempt(snapshot.channel);
    let lastEndpoint: string | undefined, lastHttpStatus: number | undefined, attempts = 0, pagesRead = 0;
    try { return await operation(options, async (signal) => {
      const candidates = modelListCandidates(snapshot), protocol = snapshot.channel.protocol;
      async function read(client: AiClient, url: string, candidate = false) {
        if (signal.aborted) throw new AiError('cancelled');
        const headers = authHeaders(snapshot);
        lastEndpoint = url; lastHttpStatus = undefined;
        if (candidate) attempts++;
        let response: Response;
        try { response = await client.response(url, { headers }, signal, relay); }
        catch (error) {
          if (error instanceof AiError && error.status === 0) throw new AiError('network');
          if (!signal.aborted && error instanceof AiError) lastHttpStatus = error.status;
          throw error;
        }
        if (signal.aborted) throw new AiError('cancelled');
        lastHttpStatus = response.status;
        let data: unknown;
        try { data = await response.json(); } catch { throw new AiError('invalid_json', response.status); }
        if (signal.aborted) throw new AiError('cancelled');
        try { const page = parseModelPage(data, protocol, secretFor(snapshot)); pagesRead++; return { ...page, httpStatus: response.status }; }
        catch (error) { if (error instanceof AiError) throw new AiError(error.code, response.status); throw error; }
      }
      let first: Awaited<ReturnType<typeof read>> | undefined, selected = '';
      let failure: unknown = new AiError('not_found');
      for (const url of candidates) {
        try { first = await read(this, url, true); selected = url; break; }
        catch (error) {
          if (signal.aborted || relay.used || !canTryModelCandidate(error)) throw error;
          // 不用后续404覆盖更明确的JSON/格式/网络错误；不展示原始服务响应。
          if (!(error instanceof AiError && [404, 405].includes(error.status ?? 0))
            || (failure instanceof AiError && failure.code === 'not_found')) failure = error;
        }
      }
      if (!first) throw failure;
      const ids = new Set<string>(), seen = new Set([selected]);
      let page = first, rawEntries = 0, validEntries = 0;
      const paginationKey = first.next?.key;
      for (let number = 1; number <= 20; number++) {
        rawEntries += page.rawEntries; validEntries += page.entries.length;
        for (const item of page.entries) {
          ids.add(item.id); rememberThinkingCapability(snapshot.channel, item.id, item.source, snapshot.stage === 'assistant');
        }
        if (page.next && page.next.key !== paginationKey) throw new AiError('model_list_pagination');
        const next = new URL(selected);
        if (page.next) next.searchParams.set(page.next.key, page.next.value);
        if (page.next && seen.has(next.href)) throw new AiError('model_list_pagination');
        if (!page.next || number === 20) {
          options.onDiagnostics?.({ rawEntries, validEntries, filteredEntries: rawEntries - validEntries,
            duplicateEntries: validEntries - ids.size, uniqueModels: ids.size, pages: number,
            attemptedEndpoints: attempts, complete: !page.next,
            fullEndpointInput: /\/models\/*$/i.test(new URL(snapshot.channel.baseUrl).pathname)
              || (isOpenAiCompatible(protocol) && /\/chat\/completions\/*$/i.test(new URL(snapshot.channel.baseUrl).pathname)),
            endpoint: safeModelListEndpoint(selected, secretFor(snapshot)), httpStatus: first.httpStatus });
          return [...ids].sort();
        }
        seen.add(next.href); page = await read(this, next.href);
      }
      throw new AiError('model_list_pagination');
    }); } catch (error) {
      try { options.onFailureDiagnostics?.({ endpoint: lastEndpoint ? safeModelListEndpoint(lastEndpoint, secretFor(snapshot)) : undefined,
        attemptedEndpoints: attempts, httpStatus: lastHttpStatus, pagesRead, errorCode: error instanceof AiError ? error.code : 'unknown' }); }
      catch { /* 诊断观察器失败不能改变请求的原始错误或取消语义。 */ }
      throw error;
    }
  }
}
