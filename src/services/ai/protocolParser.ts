import type { ModelReply, ToolCall } from '../../assistant/taskTypes';
import { checkCallIds, checkNativeText, textCalls, ToolProtocolError } from '../../assistant/toolEnvelope';
import type { StoryClock } from '../../presets/tavern/timing';
import { checkFinish, normalTextFinish, providerToolFinish, LeadingThink, splitLeadingThink } from './compat';
import { isGeminiCompatible, isOpenAiCompatible, type Protocol } from './configuration';
import { AiError } from './errors';
import { attachFailureDiagnostic } from './failureDiagnostic';
import { array, nativeReasoning, record, rejectedUpstream, responseText, string, usageFrom, type Usage } from './protocols';
import { rawResponseObservation, responseDiagnostics, responseObservationText,
  type RawResponseObservation, type ResponseDiagnostics } from './responseContent';
import type { RequestSnapshot } from './snapshot';
import { vertexErrorCode } from './vertex';

export interface ResponseOptions {
  /** Assistant only. Native frames stay in the current task, outside Story delivery and inspection. */
  assistantTools?: {
    prepare: (body: Record<string, unknown>) => void;
    capture: (value: unknown, streaming: boolean) => boolean;
    readonly hasCalls: boolean;
  };
  onDelta?: (text: string) => void;
  onReasoningDelta?: (text: string) => void;
  /** Read-only observations before compatibility extraction; not a second request. */
  onRawTextDelta?: (text: string) => void;
  onNativeReasoningDelta?: (text: string) => void;
  /** Read-only event observation; never used as accepted model text. */
  onRawResponse?: (event: RawResponseObservation) => void;
  /** Only public text actually extracted from a leading <think> block. */
  onCompatibilityReasoningDelta?: (text: string) => void;
  onActivity?: (kind: 'content' | 'reasoning') => void;
  /** Use creation-specific diagnostics without changing turn generation. */
  creationCompletion?: true;
}

export interface ProtocolContext {
  stage: RequestSnapshot['stage'];
  // Tavern normalizes the wire format to OpenAI. Finish policy still uses the provider.
  protocol: Protocol;
  sourceProtocol: Protocol;
  wrapped: boolean;
  theater: boolean;
  allowOutputLimit: boolean;
  options: ResponseOptions;
  assistantTools?: ResponseOptions['assistantTools'];
  signal: AbortSignal;
  secrets: readonly string[];
  status: number;
  observe: (value: ResponseDiagnostics) => void;
  clock?: StoryClock;
}

// Retain partial usage and finish evidence even if a later frame or callback fails.
export interface ProtocolProgress {
  usage?: Usage;
  outputLimited?: boolean;
  unhandledTool?: boolean;
  missingTheaterFinish?: boolean;
}

export function checkAssistantReply(reply: ModelReply, partial: string, isAction: (call: ToolCall) => boolean) {
  if (reply.outputLimited) throw new AiError('output_limit');
  // Check native calls before the task's correction boundary, including streamed-only prose.
  if (reply.calls?.length) {
    checkCallIds(reply.calls);
    checkNativeText(reply.text, reply.calls, isAction);
    if (partial && partial !== reply.text) checkNativeText(partial, reply.calls, isAction);
  }
}

export function parseAssistantCalls(reply: ModelReply, native: boolean) {
  const structured = Boolean(reply.calls?.length);
  const calls = structured ? reply.calls : textCalls(reply.text);
  // A tool stop cannot turn display-only text into permission to retry.
  if (!calls && reply.toolFinish) throw new ToolProtocolError(!reply.text.trim());
  const recovered = structured !== native || !structured && reply.text.trimStart().startsWith('<');
  return { calls, structured, recovered };
}

export function ssePayload(data: string) {
  try { return JSON.parse(data) as unknown; } catch { return data; }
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

function checkTermination(reason: unknown, context: ProtocolContext, progress: ProtocolProgress) {
  const { allowOutputLimit, wrapped, assistantTools, sourceProtocol } = context;
  if (allowOutputLimit && typeof reason === 'string' && ['length', 'max_tokens'].includes(reason.toLowerCase())) progress.outputLimited = true;
  if (wrapped && reason === 'tool_calls') return true;
  if (assistantTools?.hasCalls && providerToolFinish(sourceProtocol, reason)) return true;
  return checkFinish(reason, allowOutputLimit, sourceProtocol);
}

function rejectContent(): never {
  const failure = new AiError('content_filter');
  attachFailureDiagnostic(failure, { phase: 'upstream_error', upstreamClass: 'content_filter' });
  throw failure;
}

export function parseJsonResponse(data: unknown, context: ProtocolContext, progress: ProtocolProgress, wholeJson: boolean) {
  const { protocol, options, signal, observe, status, theater, secrets, wrapped, allowOutputLimit, assistantTools, stage } = context;
  const diary = stage === 'diary', assistant = stage === 'assistant';
  let text: string;
  const diagnostic = responseDiagnostics(data, protocol, false, options.creationCompletion);
  if (!signal.aborted) observe({ ...diagnostic, httpStatus: status, complete: true });
  if (theater && responseDiagnostics(data, protocol).errorPresent) throw rejectedUpstream(protocol, record(data), 'json', secrets, status);
  if (theater && theaterResidualTool(data, protocol, false)) throw new AiError('invalid_output');
  if (wrapped && residualTool(data, false)) throw new AiError('invalid_output', undefined, { fieldPath: 'tavern.unhandled_tool' });
  const usage = progress.usage = usageFrom(data, protocol);
  if (!signal.aborted) {
    if (options.onRawResponse) options.onRawResponse(rawResponseObservation(data, protocol));
    const { raw, native } = responseObservationText(data, protocol);
    if (raw) options.onRawTextDelta?.(raw);
    if (native) options.onNativeReasoningDelta?.(native);
  }
  if (allowOutputLimit) {
    const d = record(data);
    const reason = isOpenAiCompatible(protocol) ? record(array(d.choices)[0]).finish_reason
      : isGeminiCompatible(protocol) ? record(array(d.candidates)[0]).finishReason : d.stop_reason;
    const terminal = checkTermination(reason, context, progress);
    progress.missingTheaterFinish = theater && !terminal;
  }
  if (allowOutputLimit && responseDiagnostics(data, protocol).refusal) rejectContent();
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
  let reasoning = nativeReasoning(data, protocol);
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
  return { text, reasoning, usage };
}

/** One parser per response. A DONE sentinel has no content or callbacks. */
export function createStreamParser(context: ProtocolContext, progress: ProtocolProgress, beginTail: () => void) {
  const { protocol, options, signal, observe, status, theater, secrets, wrapped, allowOutputLimit, assistantTools, stage, clock } = context;
  const assistant = stage === 'assistant';
  const original = !wrapped && stage === 'story';
  const think = isOpenAiCompatible(protocol) ? new LeadingThink(assistant) : undefined;
  let providerEnd: unknown;
  const finish = (reason: unknown) => checkTermination(reason, context, progress);

  function parse(event: { event: string; data: string }) {
    if (event.event === 'error') throw rejectedUpstream(protocol, ssePayload(event.data), 'sse', secrets, status, { errorEvent: true, metadataOnly: assistant });
    if (event.data === '[DONE]' && isOpenAiCompatible(protocol)) return;
    let terminal = false, messageStop = false;
    let data: Record<string, unknown>;
    try {
      data = record(JSON.parse(event.data));
    } catch {
      throw new AiError('invalid_json');
    }
    if (!signal.aborted) observe({ ...responseDiagnostics(data, protocol, true), httpStatus: status, complete: false });
    if (data.error || data.type === 'error' || (protocol === 'vertex' && vertexErrorCode(data)))
      throw rejectedUpstream(protocol, data, 'sse', secrets, status, { metadataOnly: assistant });
    if (assistantTools?.capture(data, true)) clock?.progress('firstArgumentsMs');
    if (theater && theaterResidualTool(data, protocol, true)) throw new AiError('invalid_output');
    if (wrapped && residualTool(data, true)) progress.unhandledTool = true;
    const { raw: rawDelta, native } = responseObservationText(data, protocol, true);
    if (!signal.aborted) {
      if (options.onRawResponse) options.onRawResponse(rawResponseObservation(data, protocol, true));
      if (rawDelta) options.onRawTextDelta?.(rawDelta);
      if (native) options.onNativeReasoningDelta?.(native);
    }
    if (allowOutputLimit && responseDiagnostics(data, protocol, true).refusal) rejectContent();
    const nextUsage = usageFrom(data, protocol);
    if (nextUsage) progress.usage = { ...progress.usage, ...nextUsage };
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
        if (normalTextFinish(providerEnd) || (assistant && providerToolFinish(protocol, providerEnd))) beginTail();
      }
      const split = think!.push(string(record(choice.delta).content));
      delta = split.content; thinkReasoning = split.reasoning;
    } else if (isGeminiCompatible(protocol)) {
      if (record(data.promptFeedback).blockReason) rejectContent();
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
        messageStop = true;
      }
    }
    return { rawDelta, native, delta, thinkReasoning, terminal, messageStop };
  }
  return { parse, end: () => think?.end() };
}
