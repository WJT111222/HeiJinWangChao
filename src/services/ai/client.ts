import { observeResponseBody, type ResponseBodyObservation } from './responseBodyObservation';
import type { LiteraryProgress } from '../../presets/literaryPreview';
import type { LiterarySession } from '../../presets/spreset/literarySession';
import { runTransport, sendRequest, type TransportOptions } from './aiTransport';
import { relayAttempt, type ConfirmedTransmission } from './corsRelay';
import { relayTarget } from './relayTarget';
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
import { wireRequest, authHeaders, endpoint } from './protocols';
import { parseJsonResponse, type ProtocolContext, type ResponseOptions } from './protocolParser';
import { observeMemorySse, openResponseStream, type StreamProgress } from './streamHandler';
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
import { StoryClock } from '../../presets/tavern/timing';
import { rememberThinkingCapability } from './thinking';
import { normalTextFinish, splitLeadingThink } from './compat';
import { isOpenAiCompatible } from './configuration';
import { mergeResponseDiagnostics, type ResponseDiagnostics } from './responseContent';
import { attachFailureDiagnostic, attachObservedRequest, carryFailureDiagnostic, diagnosticSecrets, failurePhase, readFailureDiagnostic } from './failureDiagnostic';

export interface RequestOptions extends TransportOptions, ResponseOptions {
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
  /** Only the audited built-in host can replay an original upstream transport failure. */
  retryableTavernHost?: boolean;
  stream?: boolean;
  /** Ephemeral Story reader. Only onDelta receives the final processor delivery. */
  onLiteraryPreview?: LiteraryProgress;
  onTheaterPlain?: UpstreamTrace['onTheaterPlain'];
  /** Lazily snapshot partial arguments for the diagnostic viewer. Clear after successful verification. */
  onUnverifiedTool?: (read?: () => string) => void;
  inspection?: InspectionScope;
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
export { manualRetryOnly } from './errors';
/** Request-local provider text buffered by the literary wrapper when its upstream fails. */
export const interruptedTavernText = new WeakMap<AiError, string>();
export const interruptedStoryResponse = new WeakMap<AiError, { response: AiResponse; rawText?: string }>();

export class AiClient {
  constructor(private transport: typeof fetch = nativeFetch) {}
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
    const progress: StreamProgress = { readerEof: false, readError: false };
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
    const cleanup = compat ? new AbortController() : undefined;
    let diagnostics: string[] = [];
    let inspectionId: string | undefined;
    let inspectionUsage: Usage | undefined;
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
      return await runTransport(options, async (signal) => {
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
          // 酒馆路径在真正发出时由 sendRequest() 记录；确认续写的请求也要等到实际发送。
          if (!trace) clock?.first('sentMs');
          sentMs ??= elapsedMs();
          return sendRequest(this.transport.bind(this), wire.url, wire.init, requestSignal, relay, {
            snapshot, observe, presetSampling: wire.presetSamplingInspection !== undefined,
            trace, confirmed: options.confirmedTransmission, clock, secrets,
            onResponse: options.onResponseBody && (response => {
              void observeResponseBody(response, requestSignal, options.onResponseBody!, options.timeoutSeconds ?? 120,
                snapshot.channel.protocol, [...secrets, ...browserCredentials()])
                .catch(() => { /* Inspection cannot affect transport. */ });
            }),
          }).catch(error => {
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
        let text: string, reasoning: string, usage: Usage | undefined;
        // 部分中转忽略 stream:true 直接返回完整 JSON；按非流式读取，再一次性交给进度回调。
        const wholeJson = options.stream === true && /application\/json/i.test(response.headers.get('content-type') ?? '');
        waitingForWholeResponse ||= wholeJson;
        const streaming = trace ? safeMime(response.headers) === 'text/event-stream' : options.stream && !wholeJson;
        const context: ProtocolContext = {
          protocol, sourceProtocol: snapshot.channel.protocol, stage: snapshot.stage, wrapped: !!trace,
          theater, allowOutputLimit, options, assistantTools, signal, secrets, status: response.status, observe, clock,
        };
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
          progress.usage = usage = addUsage(priorUsage, delivered.usage);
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
          ({ text, reasoning, usage } = parseJsonResponse(data, context, progress, wholeJson));
        } else {
          const stream = openResponseStream(response, context, progress, receivedBytes, recoverInterruptedStory, trace);
          for await (const event of stream.events) {
            if (!stream.accept(event)) break;
          }
          ({ text, reasoning, usage } = stream.finish());
        }
        if (text.length > 8_000_000 || reasoning.length > 2_000_000) throw new AiError('invalid_output');
        if (trace) {
          if (trace.error) throw trace.error;
          if (!trace.complete || trace.calls !== 1) throw new AiError('stream_interrupted', undefined, { fieldPath: 'tavern.upstream.incomplete' });
          if (progress.unhandledTool) throw new AiError('invalid_output', undefined, { fieldPath: 'tavern.unhandled_tool' });
          usage = trace.usage;
          progress.outputLimited ||= ['length', 'max_tokens'].includes(trace.finish?.toLowerCase() ?? '');
          if ((options.nativeDeliveryReference !== undefined || trace.matchesDelivery) && !trace.matchesDelivery?.(text))
            throw new AiError(progress.outputLimited ? 'output_limit' : 'unsupported', undefined,
              progress.outputLimited ? undefined : { fieldPath: 'tavern.native_delivery.response' });
        }
        if (!text.trim() && !assistantTools?.hasCalls) throw new AiError('empty');
        if (progress.missingTheaterFinish) throw new AiError('stream_interrupted');
        if (trace) {
          trace.restored = true;
          trace.clock.first('restoredMs');
          if (!signal.aborted) options.onUnverifiedTool?.();
        }
        try { if (inspectionId) requestInspections.finish(inspectionId, inspectionUsage ?? usage); }
        catch { /* 诊断观察器失败不改变响应。 */ }
        const result: AiResponse = { text, ...(seen.automaticRelay ? { automaticRelay: true } : {}), ...(progress.outputLimited ? { outputLimited: true } : {}),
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
        const direct = !trace && !progress.outputLimited && (progress.readError || progress.readerEof) && (!finish || normalTextFinish(finish));
        const payload = rawText ? splitLeadingThink(rawText) : direct
          ? { content: progress.directStoryText, reasoning: progress.directStoryReasoning } : undefined;
        if (payload?.content?.trim()) {
          const response: AiResponse = { text: payload.content, nativeReasoning: payload.reasoning,
            diagnostics, usage: trace?.usage ?? progress.usage, protocol: snapshot.channel.protocol, model: snapshot.model };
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
      try { if (inspectionId) requestInspections.finish(inspectionId, trace ? trace.usage : progress.usage, safeAiError(failure).code); }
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
    try { return await runTransport(options, async (signal) => {
      const candidates = modelListCandidates(snapshot), protocol = snapshot.channel.protocol;
      async function read(client: AiClient, url: string, candidate = false) {
        if (signal.aborted) throw new AiError('cancelled');
        const headers = authHeaders(snapshot);
        lastEndpoint = url; lastHttpStatus = undefined;
        if (candidate) attempts++;
        let response: Response;
        try { response = await sendRequest(client.transport.bind(client), url, { headers }, signal, relay); }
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
