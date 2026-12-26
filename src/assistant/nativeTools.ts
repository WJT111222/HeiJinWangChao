import { isGeminiCompatible, isOpenAiCompatible, type Protocol } from '../services/ai/configuration';
import { toolJson, ToolProtocolError } from './toolEnvelope';
import { AiError } from '../services/ai/errors';
import { array, record, string } from '../services/ai/protocols';
import type { ToolCall, ToolResult, ToolSpec } from './taskTypes';

type Frame = Record<string, unknown>;

function argumentsFrom(text: string) {
  try { return toolJson(text); }
  catch { throw new AiError('invalid_json'); }
}

function call(id: unknown, name: unknown, args: unknown, index: number): ToolCall {
  if (!string(name)) throw new AiError('invalid_output');
  return { id: string(id) || 'call_' + index, name: string(name), args };
}

/** Preserve provider-native context only until this task ends. Never include it in saved chat turns. */
export function nativeRound(protocol: Protocol, tools: readonly ToolSpec[], history: readonly Frame[]) {
  const openAi = isOpenAiCompatible(protocol), google = isGeminiCompatible(protocol);
  const fragments = new Map<number, { id: string; name: string; json: string; signature: string }>();
  let reasoning: string | undefined;
  const parts: Frame[] = [];
  const blocks = new Map<number, Frame>();
  const partialInputs = new Map<number, string>();
  let hasCalls = false;
  let toolFinish = false;
  let unparsedText = false;

  function prepare(body: Frame) {
    if (!tools.length) return;
    if (google) {
      body.tools = [{ functionDeclarations: tools.map(({ name, description, parameters }) =>
        ({ name, description, parametersJsonSchema: parameters })) }];
      body.contents = [...array(body.contents), ...history];
    } else {
      body.tools = openAi ? tools.map(spec => ({ type: 'function', function: spec }))
        : tools.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters }));
      body.messages = [...array(body.messages), ...history];
    }
  }

  function captureChat(data: Frame, streaming: boolean) {
    const choice = record(array(data.choices)[0]);
    const message = record(streaming ? choice.delta : choice.message);
    // The chat SSE reader forwards string deltas only. Do not lose visible
    // text supplied as content parts when a gateway also emits native calls.
    if (streaming) unparsedText ||= array(message.content).some(part =>
      record(part).type === 'text' && !!string(record(part).text).trim());
    // DeepSeek requires the original reasoning_content together with tool calls, even if empty.
    if (typeof message.reasoning_content === 'string') reasoning = (reasoning ?? '') + message.reasoning_content;
    const calls = array(message.tool_calls);
    for (const [i, item] of calls.entries()) {
      const row = record(item), fn = record(row.function);
      const index = typeof row.index === 'number' ? row.index : i;
      const previous = fragments.get(index) ?? { id: '', name: '', json: '', signature: '' };
      // Gemini's Chat Completions endpoint may deliver this in a later delta for the same index.
      const signature = string(record(record(row.extra_content).google).thought_signature);
      if (signature) previous.signature = signature;
      previous.id += string(row.id);
      previous.name += string(fn.name);
      previous.json += string(fn.arguments);
      fragments.set(index, previous);
    }
    return calls.length > 0;
  }

  function captureGoogle(data: Frame) {
    const candidate = record(array(data.candidates)[0]);
    const received = array(record(candidate.content).parts).map(record);
    // Preserve part boundaries and thoughtSignature, including signatures on text parts.
    parts.push(...received);
    return received.some(part => !!part.functionCall);
  }

  function captureClaude(data: Frame, streaming: boolean) {
    if (!streaming) {
      for (const [i, item] of array(data.content).entries()) blocks.set(i, record(item));
      return [...blocks.values()].some(block => block.type === 'tool_use');
    }
    if (typeof data.index !== 'number') return false;
    const index = data.index;
    if (data.type === 'content_block_start') {
      const block = record(data.content_block);
      blocks.set(index, { ...block });
      return block.type === 'tool_use';
    }
    if (data.type !== 'content_block_delta') return false;
    const block = blocks.get(index), delta = record(data.delta);
    if (!block) return false;
    if (delta.type === 'input_json_delta') {
      partialInputs.set(index, (partialInputs.get(index) ?? '') + string(delta.partial_json));
      return true;
    }
    for (const field of ['text', 'thinking', 'signature']) {
      if (delta.type === field + '_delta') block[field] = string(block[field]) + string(delta[field]);
    }
    return false;
  }

  function capture(value: unknown, streaming: boolean) {
    const data = record(value);
    // Some gateways copy the stop marker but put the only calls in content.
    // Do not reinterpret Gemini STOP, a length stop, an error or a broken stream.
    if (openAi) toolFinish ||= record(array(data.choices)[0]).finish_reason === 'tool_calls';
    else if (!google) toolFinish ||= (streaming ? record(data.delta).stop_reason : data.stop_reason) === 'tool_use';
    const progress = openAi ? captureChat(data, streaming) : google ? captureGoogle(data) : captureClaude(data, streaming);
    hasCalls ||= progress;
    return progress;
  }

  // Assemble only after AiClient has checked completion, timeout and cancellation for the entire response.
  function exchange(text: string) {
    if (unparsedText) throw new ToolProtocolError(false);
    const calls: ToolCall[] = [];
    // The task checks visible text against the complete response. Never
    // carry a second copy of that text in the native exchange.
    const shadow = !!text.trim();
    let message: Frame;
    if (openAi) {
      const rows = [...fragments.entries()].sort(([a], [b]) => a - b);
      const toolCalls = rows.map(([index, row]) => {
        const item = call(row.id, row.name, argumentsFrom(row.json), index);
        calls.push(item);
        return {
          id: item.id, type: 'function', function: { name: item.name, arguments: JSON.stringify(item.args) },
          ...(row.signature && { extra_content: { google: { thought_signature: row.signature } } }),
        };
      });
      message = {
        role: 'assistant', content: shadow ? null : text || null,
        ...(reasoning !== undefined && { reasoning_content: reasoning }),
        tool_calls: toolCalls,
      };
    } else if (google) {
      for (const part of parts) {
        if (!part.functionCall) continue;
        const fn = record(part.functionCall);
        if (fn.partialArgs || fn.willContinue) throw new AiError('stream_interrupted');
        calls.push(call(fn.id, fn.name, fn.args ?? {}, calls.length));
      }
      // A signature on a duplicate text part does not make it a tool call.
      // Preserve actual function parts (including their signatures) and thoughts.
      message = { role: 'model', parts: shadow ? parts.flatMap(part => {
        if (part.thought || !part.text) return [part];
        if (!part.functionCall) return [];
        const callPart = { ...part };
        delete callPart.text;
        return [callPart];
      }) : parts };
    } else {
      const content = [...blocks.entries()].sort(([a], [b]) => a - b).map(([i, block]) => {
        if (block.type !== 'tool_use') return block;
        const json = partialInputs.get(i);
        const item = call(block.id, block.name, json ? argumentsFrom(json) : block.input, i);
        calls.push(item);
        return { type: 'tool_use', id: item.id, name: item.name, input: item.args };
      });
      message = { role: 'assistant', content: shadow ? content.filter(block => block.type !== 'text') : content };
    }
    if (!calls.length) throw new AiError('invalid_output');
    return { calls, message };
  }
  return {
    prepare, capture, exchange,
    get hasCalls() { return hasCalls || toolFinish; },
    get needsEnvelope() { return toolFinish && !hasCalls; },
  };
}

export function resultMessages(protocol: Protocol, results: readonly ToolResult[], previous: Frame): Frame[] {
  if (isOpenAiCompatible(protocol))
    return results.map(({ id, content }) => ({ role: 'tool', tool_call_id: id, content }));
  if (isGeminiCompatible(protocol)) {
    const ids = new Set(array(previous.parts).map(part => record(record(part).functionCall).id));
    return [{ role: 'user', parts: results.map(({ name, content, id }) => ({
      functionResponse: { name, ...(ids.has(id) && { id }), response: { output: content } },
    })) }];
  }
  return [{ role: 'user', content: results.map(({ id, content }) => ({ type: 'tool_result', tool_use_id: id, content })) }];
}
