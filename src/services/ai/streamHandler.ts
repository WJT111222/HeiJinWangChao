import type { UpstreamTrace } from '../../presets/tavern/upstream';
import { checkFinish } from './compat';
import { isGeminiCompatible, isOpenAiCompatible, type Protocol } from './configuration';
import { AiError } from './errors';
import { attachFailureDiagnostic, classifyUpstreamPayload } from './failureDiagnostic';
import { createStreamParser, ssePayload, type ProtocolContext, type ProtocolProgress, type ResponseOptions } from './protocolParser';
import { array, record } from './protocols';
import { responseObservationText, type ResponseDiagnostics } from './responseContent';
import { FINISH_TAIL_MS, readSse } from './sse';
import { vertexErrorCode } from './vertex';

/** Non-streaming Memory never saves from this observer. Only extract public provider fields. */
export async function observeMemorySse(response: Response, protocol: Protocol, signal: AbortSignal,
  options: ResponseOptions): Promise<ResponseDiagnostics | undefined> {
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

export interface StreamProgress extends ProtocolProgress {
  terminalEvidence?: UpstreamTrace['boundary'];
  readerEof: boolean;
  readError: boolean;
  directStoryText?: string;
  directStoryReasoning?: string;
}

/** Keep iteration in the caller's existing abort scope. Accept frames synchronously,
 * then flush only after the transport reader has been released. */
export function openResponseStream(response: Response, context: ProtocolContext, progress: StreamProgress,
  receivedBytes: (bytes: number) => void, recoverInterruptedStory: boolean, trace?: UpstreamTrace) {
  const { stage, signal, options, clock, theater, observe } = context;
  const original = !trace && stage === 'story';
  const timedReader = original || stage === 'assistant';
  let text = '', reasoning = '';
  // Content-Type 不可靠（有的中转写成 text/plain），只要有响应体就按 SSE 解析；是否完整由结束标记判断。
  if (!response.body) throw new AiError('stream_interrupted');
  let terminal = false, nativeSeen = false;
  let tailDeadline: number | undefined;
  const parser = createStreamParser(context, progress, () => {
    if (timedReader && tailDeadline === undefined) {
      tailDeadline = performance.now() + FINISH_TAIL_MS;
      clock?.beginTail();
    }
  });
  const events = readSse(response.body, signal, timedReader ? {
    tailDeadline: () => tailDeadline,
    onTail: incomplete => { if (!incomplete) progress.terminalEvidence = 'finish_reason'; },
    onBytes: bytes => { clock?.bytes(); receivedBytes(bytes); },
    onEof: () => { progress.readerEof = true; if (terminal) progress.terminalEvidence = 'eof'; },
    onReadError: () => { progress.readError = true; },
  } : trace ? undefined : { onBytes: receivedBytes });

  function accept(event: { event: string; data: string }) {
    const frame = parser.parse(event);
    if (!frame) {
      terminal = true;
      if (timedReader) progress.terminalEvidence = 'done';
      return false;
    }
    const { rawDelta, native, delta, thinkReasoning, messageStop } = frame;
    terminal ||= frame.terminal;
    if (messageStop) {
      if (timedReader) progress.terminalEvidence = 'message_stop';
      if (theater) return false;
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
      progress.directStoryText = text;
      progress.directStoryReasoning = reasoning;
    }
    if (delta && !signal.aborted) options.onDelta?.(delta);
    return !(timedReader && messageStop);
  }

  function finish() {
    const rest = parser.end();
    if (rest) {
      if (rest.content) { text += rest.content; if (!signal.aborted) { options.onActivity?.('content'); options.onDelta?.(rest.content); } }
      if (rest.reasoning && !signal.aborted) options.onCompatibilityReasoningDelta?.(rest.reasoning);
      if (rest.reasoning && !nativeSeen) { reasoning += rest.reasoning; if (!signal.aborted) options.onReasoningDelta?.(rest.reasoning); }
    }
    if (trace) trace.wrapperBodyRead = true;
    if (!terminal) throw new AiError('stream_interrupted', undefined, trace ? { fieldPath: 'tavern.wrapper.missing_finish' } : undefined);
    if (!signal.aborted) observe({ transport: 'sse', complete: true });
    return { text, reasoning, usage: progress.usage };
  }
  return { events, accept, finish };
}
