import { isOpenAiCompatible, isGeminiCompatible, type Protocol } from '../../services/ai/configuration';
import type { FailureDiagnostic } from '../../services/ai/failureDiagnostic';
import { array, record } from '../../services/ai/protocols';

type ToolParse = NonNullable<FailureDiagnostic['toolParse']>;
export type WrapperIssue = NonNullable<ToolParse['issue']>;
export type WrapperFrame = NonNullable<ToolParse['frame']>;

function shape(value: unknown): WrapperFrame['content'] {
  if (typeof value === 'string') return { type: 'string', length: value.length };
  if (Array.isArray(value)) return { type: 'array', length: value.length };
  return { type: value === undefined ? 'absent' : value === null ? 'null'
    : typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'object' };
}

function roleKind(role: unknown): WrapperFrame['role'] {
  switch (role) {
    case undefined: return 'absent';
    case null: return 'null';
    case '': return 'empty';
    case 'assistant': case 'model': case 'system': case 'user': case 'tool': return role;
    default: return 'other';
  }
}

// Snapshot only on rejection (or a deferred malformed tool). Never keep the frame, names, IDs or values.
export function describeFrame(data: Record<string, unknown>, protocol: Protocol, eventNumber: number | undefined,
  afterFinish: boolean, position?: number): WrapperFrame {
  const streaming = eventNumber !== undefined;
  const base = { eventNumber, afterFinish };
  if (protocol === 'anthropic') {
    const block = record(data.content_block ?? data.delta);
    return { ...base, role: roleKind(streaming ? record(data.message).role : data.role),
      content: shape(streaming ? block.text : data.content), reasoning: shape(block.thinking),
      hasFinish: (streaming ? block.stop_reason : data.stop_reason) != null,
      indexType: shape(data.index).type, arguments: shape(Object.hasOwn(block, 'partial_json') ? block.partial_json : block.input) };
  }
  const choices = array(isOpenAiCompatible(protocol) ? data.choices : data.candidates);
  const choice = record(choices[0]);
  if (isGeminiCompatible(protocol)) {
    const message = record(choice.content), parts = array(message.parts);
    const call = record(record(parts[position ?? 0]).functionCall);
    return { ...base, choices: choices.length, role: roleKind(message.role), content: shape(message.parts),
      reasoning: shape(record(parts.find(part => record(part).thought === true)).text),
      toolPosition: position, hasId: call.id !== undefined, hasName: call.name !== undefined,
      arguments: shape(call.args), hasFinish: choice.finishReason != null };
  }
  const msg = record(streaming ? choice.delta : choice.message);
  const thoughts = [msg.reasoning_content, msg.reasoning, msg.reasoning_text];
  const reasoning = thoughts.find(v => typeof v === 'string' && v.length > 0) ?? thoughts.find(v => v !== undefined);
  const item = record(Array.isArray(msg.tool_calls) ? msg.tool_calls[position ?? 0] : msg.tool_calls);
  const fn = record(msg.function_call ?? item.function ?? item);
  return { ...base, choices: choices.length, role: roleKind(msg.role), content: shape(msg.content),
    reasoning: shape(reasoning), toolCalls: shape(msg.tool_calls), toolPosition: position,
    indexType: shape(item.index).type, hasId: item.id !== undefined, hasName: fn.name !== undefined,
    arguments: shape(fn.arguments), hasFinish: choice.finish_reason != null };
}
