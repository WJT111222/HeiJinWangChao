import { z } from 'zod';
import { AiError, safeAiError } from '../services/ai/errors';
import { cleanText, protectData } from './privacy';
import { conversationHistory } from './conversation';
import { StaleRead } from './readContext';
import type { AiMessage, Usage } from '../services/ai/protocols';
import type { Receipt, Turn } from './chatTypes';
import type { AssistantModel, ToolCall, ToolResult } from './taskTypes';
import { assistantPrompt } from './prompts';
import { unavailable, type ToolRegistry } from './tools';

// Never scan prose or quoted examples for executable substrings.
const envelope = z.object({
  kind: z.literal('calls'),
  calls: z.array(z.object({ id: z.string().min(1), name: z.string().min(1), args: z.unknown() })).min(1),
});

function textCalls(text: string) {
  if (!text.trimStart().startsWith('{')) return;
  let data;
  try { data = JSON.parse(text); }
  catch {
    if (/^\s*\{\s*"kind"\s*:\s*"calls"/.test(text)) throw new AiError('invalid_json');
    return;
  }
  if (data?.kind !== 'calls') return;
  const parsed = envelope.safeParse(data);
  if (!parsed.success) throw new AiError('invalid_json');
  return parsed.data.calls;
}

function addUsage(before?: Usage, next?: Usage) {
  if (!next) return before;
  const usage = { ...before };
  for (const field of Object.keys(next) as (keyof Usage)[]) {
    const count = next[field];
    if (typeof count === 'number') usage[field] = (usage[field] ?? 0) + count;
  }
  return usage;
}

export interface AssistantTask {
  model: AssistantModel;
  tools: ToolRegistry;
  native: boolean;
  inGame: boolean;
  previous: readonly Turn[];
  question: string;
  label: string;
  secrets: readonly string[];
  signal: AbortSignal;
  update(turn: Turn): void;
  refresh?(): Promise<void>;
  onRepeat?(turn: Turn): Promise<void>;
}

// The catalog can be shared by several lookups. Stop waiting without cancelling other consumers.
async function interruptible<T>(pending: Promise<T>, signal: AbortSignal) {
  let cancel: () => void;
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
  });
  try { return await Promise.race([pending, aborted]); }
  finally { signal.removeEventListener('abort', cancel!); }
}

/** Execute adjacent reads together. A dependent action, if bound in a later phase, runs alone. */
async function dispatch(calls: ToolCall[], task: AssistantTask, publish: (receipt: Receipt) => void, start: number) {
  const { tools, signal, secrets } = task;
  const results: ToolResult[] = [];
  const read = (call: ToolCall) => tools.find(call.name)?.capability.kind === 'read';
  async function run(call: ToolCall, index: number) {
    signal.throwIfAborted();
    const tool = tools.find(call.name);
    let output;
    try {
      output = tool ? await tool.run(call.args, signal) : unavailable('此能力当前不可调用。');
    } catch (error) {
      if (error instanceof StaleRead) throw error;
      output = unavailable('查询失败，当前无法取得依据。');
    }
    signal.throwIfAborted();
    const ref = 'K' + (start + index + 1);
    const { evidence, data } = protectData(output, secrets);
    publish({ ref, tool: cleanText(call.name, secrets), evidence });
    return { id: cleanText(call.id, secrets), name: cleanText(call.name, secrets), content: JSON.stringify({ ref, ...evidence, data }) };
  }
  for (let i = 0; i < calls.length;) {
    const from = i++;
    if (read(calls[from])) while (i < calls.length && read(calls[i])) i++;
    const batch = calls.slice(from, i).map((call, index) => run(call, from + index));
    results.push(...await interruptible(Promise.all(batch), signal));
  }
  return results;
}

export async function runTask(task: AssistantTask): Promise<Turn> {
  const { model, signal, tools, native, secrets } = task;
  const clean = (value: string) => cleanText(value, secrets);
  let turn: Turn = {
    id: crypto.randomUUID(), question: clean(task.question), answer: '', receipts: [],
    requests: 0, status: 'running', model: clean(task.label),
  };
  function update(patch: Partial<Turn>) {
    turn = { ...turn, ...patch };
    if (!signal.aborted) task.update(turn);
  }
  const messages: AiMessage[] = [
    { role: 'system', content: assistantPrompt(task.inGame, native, tools.specs) },
  ];
  messages.push(...conversationHistory(task.previous, turn.question, secrets));
  const seen = new Set<string>();
  messages.push({ role: 'user', content: turn.question });
  let results: ToolResult[] = [];
  try {
    for (;;) {
      signal.throwIfAborted();
      update({ requests: turn.requests + 1, answer: '' });
      let partial = '';
      const reply = await interruptible(model({
        messages: [...messages], tools: native ? tools.specs : [], results: native ? results : [], signal,
        onDelta(delta) {
          if (signal.aborted) return;
          partial += delta;
          if (native || !partial.trimStart().startsWith('{')) update({ answer: cleanText(partial, secrets, true) });
        },
      }), signal);
      signal.throwIfAborted();
      update({ usage: addUsage(turn.usage, reply.usage) });
      // Drop late completions after an undo or a same-ID replacement, even across tabs.
      if (task.refresh) await interruptible(task.refresh(), signal);
      signal.throwIfAborted();
      if (reply.outputLimited) throw new AiError('output_limit');
      const calls = native ? reply.calls : textCalls(reply.text);
      if (!calls?.length) {
        if (!reply.text.trim()) throw new AiError('empty');
        update({ answer: clean(reply.text), status: 'done' });
        break;
      }
      update({ answer: '' });
      results = await dispatch(calls, task, receipt => {
        update({ receipts: [...turn.receipts, receipt] });
      }, turn.receipts.length);
      if (task.onRepeat && calls.every(call => tools.find(call.name)?.capability.kind !== 'action')) {
        let novel = false;
        for (const result of results) {
          const payload = JSON.parse(result.content);
          delete payload.ref;
          delete payload.readAt;
          const fingerprint = result.name + JSON.stringify(payload);
          if (!seen.has(fingerprint)) novel = true;
          seen.add(fingerprint);
        }
        if (!novel) {
          await interruptible(task.onRepeat(turn), signal);
          signal.throwIfAborted();
        }
      }
      if (!native) {
        messages.push(
          { role: 'assistant', content: clean(reply.text) },
          { role: 'user', content: JSON.stringify({ kind: 'tool_results', results }) },
        );
      }
    }
  } catch (error) {
    if (signal.aborted) return { ...turn, status: 'stopped' };
    if (error instanceof StaleRead) {
      update({ status: 'stopped', answer: '', error: '存档实例或时间线数据已变化，请在最新存档中重新提问。' });
      return turn;
    }
    const failure = safeAiError(error);
    const hint = native && ['unsupported', 'rejected', 'invalid_output'].includes(failure.code)
      ? ' 可改用兼容文本后重新生成。' : '';
    update({ status: 'failed', error: clean(failure.message) + hint });
  }
  return turn;
}
