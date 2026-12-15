import { isGeminiCompatible, isOpenAiCompatible } from '../../services/ai/configuration';
import { AiError } from '../../services/ai/errors';
import { array, record, wireRequest } from '../../services/ai/protocols';
import { deepseekToolThinking, officialDeepseekChat } from '../../services/ai/thinking';
import type { RequestSnapshot } from '../../services/ai/snapshot';
import type { Sampling } from '../package';

// This transport belongs only to Meowssiah 2.1.9-3. The original processor owns
// message order and content; this module only encodes its tool history per provider.
export function originalRequestWire(snapshot: RequestSnapshot, processed: unknown,
  stream: boolean, sampling?: Sampling) {
  const request = record(processed);
  const messages = array(request.messages).map(record);
  const tools = array(request.tools).map(record);
  // The base call supplies channel parameters only. Its placeholder messages are
  // replaced below by every message returned by the original script.
  const base = wireRequest(snapshot, [{ role: 'user', content: '_' }], stream, sampling);
  const body = JSON.parse(base.init.body) as Record<string, unknown>;
  const protocol = snapshot.channel.protocol;
  const system = messages.filter(message => message.role === 'system');
  const conversation = messages.filter(message => message.role !== 'system');
  const toolName = (tool: Record<string, unknown>) => String(record(tool.function).name ?? '');
  const choice = request.tool_choice;
  const selected = typeof choice === 'object' && choice ? String(record(record(choice).function).name ?? '') : '';

  if (isOpenAiCompatible(protocol)) {
    // The script synthesizes assistant/tool turns without provider reasoning.
    // Keep their exact history; change only this request, never the channel.
    const deepseek = (snapshot.stage === 'story' || snapshot.stage === 'theater') && (protocol === 'deepseek' || officialDeepseekChat(base.url));
    const thinking = deepseek && deepseekToolThinking(snapshot.model, messages, tools.length > 0);
    if (thinking) body.thinking = thinking;
    body.messages = messages.map(message => {
      if (message.role === 'tool') return { role: 'tool', tool_call_id: message.tool_call_id,
        content: message.content };
      const calls = array(message.tool_calls).map(record);
      return { role: message.role, ...(message.content !== undefined ? { content: message.content } : { content: null }),
        ...(deepseek && message.role === 'assistant' && typeof message.reasoning_content === 'string'
          ? { reasoning_content: message.reasoning_content } : {}),
        ...(calls.length ? { tool_calls: calls.map(call => ({ id: call.id, type: call.type,
          function: { name: record(call.function).name, arguments: record(call.function).arguments } })) } : {}) };
    });
    body.tools = tools;
    if (choice !== undefined) body.tool_choice = choice;
    if (request.parallel_tool_calls !== undefined) body.parallel_tool_calls = request.parallel_tool_calls;
  } else if (isGeminiCompatible(protocol)) {
    if (system.length || protocol === 'gemini')
      body.systemInstruction = { parts: system.map(message => ({ text: message.content })) };
    body.contents = conversation.map(message => {
      if (message.role === 'tool') return { role: 'user', parts: [{ functionResponse: {
        name: message.name, response: { content: message.content },
        ...(message.tool_call_id ? { id: message.tool_call_id } : {}),
      } }] };
      const parts: Record<string, unknown>[] = [];
      if (typeof message.content === 'string') parts.push({ text: message.content,
        ...(message.thoughtSignature ? { thoughtSignature: message.thoughtSignature } : {}) });
      for (const item of array(message.tool_calls).map(record)) {
        const fn = record(item.function);
        let args: unknown;
        try { args = JSON.parse(String(fn.arguments ?? '{}')); }
        catch { throw new AiError('invalid_json'); }
        parts.push({ functionCall: { name: fn.name, args, ...(item.id ? { id: item.id } : {}) },
          ...(item.signature || message.thoughtSignature ? { thoughtSignature: item.signature ?? message.thoughtSignature } : {}) });
      }
      return { role: message.role === 'assistant' ? 'model' : 'user', parts };
    });
    body.tools = [{ functionDeclarations: tools.map(tool => {
      const fn = record(tool.function);
      return { name: fn.name, description: fn.description, parametersJsonSchema: fn.parameters };
    }) }];
    const mode = selected || choice === 'required' ? 'ANY' : choice === 'none' ? 'NONE' : 'AUTO';
    body.toolConfig = request.toolConfig ?? { functionCallingConfig: { mode,
      ...(selected ? { allowedFunctionNames: [selected] } : {}) } };
  } else {
    body.system = system.map(message => message.content).join('\n\n');
    body.messages = conversation.map(message => {
      if (message.role === 'tool') return { role: 'user', content: [{ type: 'tool_result',
        tool_use_id: message.tool_call_id, content: message.content }] };
      const calls = array(message.tool_calls).map(record);
      if (!calls.length) return { role: message.role, content: message.content };
      const parts: Record<string, unknown>[] = [];
      if (typeof message.content === 'string' && message.content) parts.push({ type: 'text', text: message.content });
      for (const call of calls) {
        const fn = record(call.function);
        let parsed: unknown;
        try { parsed = JSON.parse(String(fn.arguments ?? '{}')); }
        catch { throw new AiError('invalid_json'); }
        parts.push({ type: 'tool_use', id: call.id, name: fn.name, input: parsed });
      }
      return { role: message.role, content: parts };
    });
    body.tools = tools.map(tool => { const fn = record(tool.function);
      return { name: fn.name, description: fn.description, input_schema: fn.parameters }; });
    body.tool_choice = { type: selected ? 'tool' : choice === 'required' ? 'any' : choice ?? 'auto',
      ...(selected ? { name: selected } : {}) };
  }
  return { ...base, init: { ...base.init, body: JSON.stringify(body) },
    requiredToolFields: new Map(tools.map(tool => [toolName(tool), array(record(record(tool.function).parameters).required).filter((s): s is string => typeof s === 'string')])) };
}
