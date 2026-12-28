import { safeMime } from '../../presets/tavern/responseFormat';
import type { StoryClock, TimeoutKind } from '../../presets/tavern/timing';
import type { UpstreamTrace } from '../../presets/tavern/upstream';
import { rememberPresetSamplingRejection, rememberUnsupported, unsupportedParameter } from './compat';
import { fetchWithRelay, type ConfirmedTransmission, type relayAttempt } from './corsRelay';
import { AiError } from './errors';
import { attachFailureDiagnostic, classifyUpstreamPayload } from './failureDiagnostic';
import { record } from './protocols';
import { relayUpstreamHeader } from './relayTarget';
import { responseDiagnostics, type ResponseDiagnostics } from './responseContent';
import type { RequestSnapshot } from './snapshot';
import { preparationSeconds } from './storyPreparation';
import { blockThinkingCapability, unsupportedThinkingParameter } from './thinking';
import { vertexErrorCode } from './vertex';

export interface TransportOptions {
  signal?: AbortSignal;
  timeoutSeconds?: number;
  streamTimeouts?: { idle: number; total: number };
}

// The operation covers preparation, sending and consumption, including model-list pagination.
export async function runTransport<T>(
  options: TransportOptions,
  run: (signal: AbortSignal) => Promise<T>,
  clock?: StoryClock,
  limits?: TransportOptions['streamTimeouts'],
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

interface GenerationTransport {
  snapshot: RequestSnapshot;
  observe: (value: ResponseDiagnostics) => void;
  presetSampling: boolean;
  trace?: UpstreamTrace;
  confirmed?: ConfirmedTransmission;
  clock?: StoryClock;
  onResponse?: (response: Response) => void;
  secrets: readonly string[];
}

/** Model discovery shares the HTTP path but does not process generation-specific error bodies. */
export async function sendRequest(
  send: typeof fetch, url: string, init: RequestInit, signal: AbortSignal,
  relay: ReturnType<typeof relayAttempt>, generation?: GenerationTransport,
): Promise<Response> {
  const { snapshot, observe, presetSampling = false, trace, confirmed, clock = trace?.clock, onResponse, secrets = [] } = generation ?? {};
  const markSent = () => {
    if (trace) { trace.calls++; trace.clock.first('sentMs'); }
  };
  const transport: typeof fetch = (target, request) => {
    markSent();
    return send(target, request);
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
