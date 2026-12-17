import { LiteraryPreview, type LiteraryProgress } from '../literaryPreview';
import { observedToolString } from './toolObservation';
import { checkFinish, providerToolFinish } from '../../services/ai/compat';
import { isGeminiCompatible, isOpenAiCompatible, type Protocol } from '../../services/ai/configuration';
import { AiError } from '../../services/ai/errors';
import { array, record, nativeReasoning } from '../../services/ai/protocols';
import type { RequestOptions } from '../../services/ai/client';
import { rawResponseObservation, responseContent } from '../../services/ai/responseContent';
import { readSse } from '../../services/ai/sse';
import { identifyBody } from '../tavern/responseFormat';
import { newTrace, UpstreamFrames } from '../tavern/upstream';

function json(text: string): unknown {
  try { return JSON.parse(text); } catch { throw new AiError('invalid_json'); }
}

// Only completed calls enter the processor. Trace, credentials and the transport stay in the host.
export async function readLiteraryResponse(response: Response, protocol: Protocol, signal: AbortSignal,
  tool: string | undefined, contentField: string, observer: Pick<RequestOptions, 'onRawTextDelta' | 'onNativeReasoningDelta' | 'onRawResponse' | 'onUnverifiedTool' | 'onTheaterPlain'> = {}, optionalTextFields: readonly string[] = [], onProgress?: LiteraryProgress, requiredFields?: readonly string[], alternateTool?: string,
  secrets: readonly string[] = [], vertexSignatures?: WeakMap<object, string>) {
  if (!response.body) throw new AiError('stream_interrupted');
  const trace = newTrace();
  trace.status = response.status;
  const frames = new UpstreamFrames(protocol, trace, tool, contentField, optionalTextFields, requiredFields, false, alternateTool, secrets);
  const body = await identifyBody(response.body, signal, trace);
  const streaming = trace.normalized === 'sse';
  if (streaming) frames.observeTheaterPlain(observer.onTheaterPlain);
  let text = '', reasoning = '';
  let contextReasoning: string | undefined;
  let contextSignature: string | undefined;
  const preview = streaming && onProgress ? new LiteraryPreview(contentField, onProgress) : undefined;
  const toolPreview = () => observedToolString(frames.pendingArguments() ?? '', contentField);
  function accept(value: unknown) {
    const payload = record(value);
    const choice = record(array(isOpenAiCompatible(protocol) ? payload.choices : payload.candidates)[0]);
    const message = record(isOpenAiCompatible(protocol) ? (streaming ? choice.delta : choice.message) : choice.content);
    const role = protocol === 'anthropic' ? (streaming ? record(payload.message).role : payload.role) : message.role;
    if (role !== undefined && role !== (isGeminiCompatible(protocol) ? 'model' : 'assistant')) frames.rejectFrame(value, streaming, 'role');
    if (trace.finish && (Object.keys(message).length || payload.type === 'content_block_start' || payload.type === 'content_block_delta'))
      frames.rejectFrame(value, streaming, 'post_finish');
    try { frames.project(value, streaming); }
    finally {
      if (observer.onUnverifiedTool && frames.pendingArguments() !== undefined)
        observer.onUnverifiedTool(toolPreview);
    }
    const delta = responseContent(value, protocol, streaming), thought = nativeReasoning(value, protocol, streaming);
    text += delta;
    reasoning += thought;
    // The display channel also accepts aliases. Only the provider's exact
    // reasoning_content belongs to this tool call, including whitespace.
    if (alternateTool && isOpenAiCompatible(protocol) && typeof message.reasoning_content === 'string')
      contextReasoning = (contextReasoning ?? '') + message.reasoning_content;
    if (protocol === 'vertex' && alternateTool === 'context' && vertexSignatures) {
      for (const part of array(message.parts).map(record)) {
        if (record(part.functionCall).name === 'context' && typeof part.thoughtSignature === 'string')
          contextSignature = part.thoughtSignature;
      }
    }
    if (delta) observer.onRawTextDelta?.(delta);
    preview?.update(text, frames.previewArguments());
    if (thought) observer.onNativeReasoningDelta?.(thought);
    if (observer.onRawResponse) observer.onRawResponse(rawResponseObservation(value, protocol, streaming));
    if (text.length > 8_000_000 || reasoning.length > 2_000_000) throw new AiError('invalid_output');
  }
  if (streaming) {
    for await (const event of readSse(body, signal, { utf8: 'tavern.upstream.utf8', tail: 'tavern.upstream.sse_tail' })) {
      if (event.event === 'error') {
        if (protocol === 'vertex') frames.rejectEvent(event.data);
        throw new AiError('rejected');
      }
      if (isOpenAiCompatible(protocol) && event.data === '[DONE]') break;
      accept(json(event.data));
      if (frames.boundary) break;
    }
  } else {
    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let data = '';
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        if (trace.bytes > 8_000_000) throw new AiError('invalid_output');
        data += decoder.decode(part.value, { stream: true });
      }
      accept(json(data + decoder.decode()));
    } catch (error) {
      if (error instanceof TypeError) throw new AiError('invalid_json');
      throw error;
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  }
  signal.throwIfAborted();
  if (!trace.finish) throw new AiError('stream_interrupted');
  if (!providerToolFinish(protocol, trace.finish)) checkFinish(trace.finish);
  frames.finish(streaming);
  if (trace.error) throw trace.error;
  const call = frames.singleCompletedCall();
  // Keep the opaque signature off the result shared with the preset and observers.
  if (call?.name === 'context' && contextSignature) vertexSignatures?.set(call, contextSignature);
  return { ...(call?.name === alternateTool && contextReasoning !== undefined ? { contextReasoning } : {}),
    text: requiredFields && call ? '' : text, reasoning, call, deliveryRecovery: trace.deliveryRecovery,
    matchesDelivery: trace.matchesDelivery, usage: trace.usage, finish: trace.finish,
    transport: streaming ? 'sse' as const : 'json' as const };
}
