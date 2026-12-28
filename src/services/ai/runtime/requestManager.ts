import { StoryClock } from '../../../presets/tavern/timing';
import { newTrace } from '../../../presets/tavern/upstream';
import { runTransport, sendRequest } from '../aiTransport';
import type { ModelListOptions, RequestOptions } from '../client';
import { relayAttempt } from '../corsRelay';
import { AiError, carryGenerationFailureAdvice, postDeliveryUnknown } from '../errors';
import { carryFailureDiagnostic } from '../failureDiagnostic';
import { observeGenerationRelayAddress, probeGenerationRelay } from '../generationRelayProbe';
import { endpoint, type AiMessage, type wireRequest } from '../protocols';
import { relayTarget } from '../relayTarget';
import type { RequestSnapshot } from '../snapshot';
import type { StreamProgress } from '../streamHandler';
import { beginObservation, generationDiagnostics } from './diagnostics';

// Record at the actual fetch call: cancellation can finish the operation before sendRequest settles.
function observedTransport(send: typeof fetch, relay: ReturnType<typeof relayAttempt>,
  metrics: ReturnType<typeof beginObservation>['metrics'], endpointFallback = false): typeof fetch {
  return (target, init) => {
    if (endpointFallback) metrics.endpointFallback = true;
    if (relay.used) {
      metrics.relayUsed = true;
      // Each list page starts direct. Only its relay GET is a replay, never a preselected POST.
      if (metrics.operation === 'listModels') metrics.retryCount++;
    }
    return send(target, init);
  };
}

// Each invocation owns its transport race, relay decision and observation. No shared queue or replay.
export function createGenerationRequest(transport: typeof fetch, owner: object, snapshot: RequestSnapshot,
  messages: readonly AiMessage[], options: RequestOptions, secrets: readonly string[],
  flags: { theater: boolean; prototype?: boolean; oracle?: boolean }) {
  const { theater, prototype, oracle } = flags;
  const assistant = snapshot.stage === 'assistant';
  // These operations keep their existing direct-only route.
  const directOnly = options.singleTransport || theater || snapshot.stage === 'phone' || ((prototype || oracle) && !options.confirmedTransmission);
  const relay = relayAttempt(snapshot.channel, snapshot.channel.generationRoute, directOnly);
  observeGenerationRelayAddress(snapshot.channel, assistant);
  const canProbe = options.automaticRelay === true && !options.confirmedTransmission &&
    !snapshot.channel.generationRoute && relay.origin;
  const started = performance.now();
  const compat = options.tavernType !== undefined &&
    (snapshot.stage === 'story' || (snapshot.stage === 'theater' && !!options.theaterHost));
  // 神域文学处理器和原型会话自行读取上游，不向本次时钟报告进度；沿用单一总时限，避免被无输出时限误判。
  const limits = (snapshot.stage === 'story' || assistant) && options.stream && !prototype && !oracle ? options.streamTimeouts : undefined;
  const clock = options.storyClock ?? (compat || limits ? new StoryClock() : undefined);
  const trace = compat ? newTrace(clock) : undefined;
  if (trace && snapshot.stage === 'theater') trace.onTheaterPlain = options.onTheaterPlain;
  const progress: StreamProgress = { readerEof: false, readError: false };
  const cleanup = compat ? new AbortController() : undefined;
  let diagnostics: string[] = [];
  const observation = beginObservation(snapshot, options, started, messages, limits);
  const report = generationDiagnostics(snapshot, options, secrets, {
    relay, started, clock, trace, limits, progress, metrics: observation.metrics,
  });

  function run<T>(execute: (signal: AbortSignal) => Promise<T>) {
    const prepareTransport = canProbe && relayTarget(endpoint(snapshot, 'chat/completions'), canProbe, 'POST')
      ? async (signal: AbortSignal) => {
        const decision = await probeGenerationRelay(transport, snapshot, signal);
        signal.throwIfAborted();
        relay.route = decision.route;
        if (decision.diagnostic) report.observe({ relayProbe: decision.diagnostic, automaticRelay: decision.route === 'relay' });
      } : undefined;
    return runTransport(options, execute, clock, limits, prepareTransport);
  }
  function send(wire: ReturnType<typeof wireRequest>, requestSignal: AbortSignal) {
    diagnostics = wire.diagnostics;
    report.sending(wire);
    const dispatch = observedTransport(transport.bind(owner), relay, observation.metrics);
    return sendRequest(dispatch, wire.url, wire.init, requestSignal, relay, {
      snapshot, observe: report.observe, presetSampling: wire.presetSamplingInspection !== undefined,
      trace, confirmed: options.confirmedTransmission, clock, secrets,
      onResponse: report.responseObserver(requestSignal),
    }).catch(error => {
      if (oracle && !options.confirmedTransmission && !requestSignal.aborted && error instanceof AiError &&
          ['channel.delivery_unknown', 'channel.http_delivery_unknown'].includes(error.details?.fieldPath ?? '')) {
        const directFailure = new AiError('network', undefined, { fieldPath: 'channel.oracle_direct_network' });
        carryGenerationFailureAdvice(error, directFailure);
        throw directFailure;
      }
      throw error;
    });
  }
  function failed(error: unknown) {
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
    observation.fail(failure);
    return failure;
  }
  function close(session?: { dispose(): void }) {
    try {
      report.close();
      session?.dispose();
      cleanup?.abort();
    } finally {
      observation.end();
    }
  }
  return { run, send, failed, close, report, clock, trace, progress, cleanup, relay, get diagnostics() { return diagnostics; } };
}

export function createModelListRequest(transport: typeof fetch, owner: object, snapshot: RequestSnapshot, options: ModelListOptions) {
  const relay = relayAttempt(snapshot.channel);
  const { metrics, fail, end } = beginObservation(snapshot, options, performance.now());
  return {
    relay, fail, end,
    run<T>(execute: (signal: AbortSignal) => Promise<T>) { return runTransport(options, execute); },
    send(url: string, headers: HeadersInit, signal: AbortSignal, endpointFallback = false) {
      const dispatch = observedTransport(transport.bind(owner), relay, metrics, endpointFallback);
      return sendRequest(dispatch, url, { headers }, signal, relay);
    },
  };
}
