import { checkCallIds, checkNativeText, streamingText, textCalls, ToolProtocolError } from './toolEnvelope';
import { AiError, safeAiError } from '../services/ai/errors';
import { cleanText, protectData } from './privacy';
import { conversationHistory } from './conversation';
import { linkModelFeedback } from '../services/feedback/report';
import { StaleRead } from './readContext';
import type { AiMessage, Usage } from '../services/ai/protocols';
import type { CustomAssistant } from './character';
import type { Receipt, Turn } from './chatTypes';
import type { AssistantModel, ToolCall, ToolResult } from './taskTypes';
import { operation } from './actions';
import type { FushengPermission } from './permissions';
import { assistantPrompt } from './prompts';
import { unavailable, type ToolRegistry } from './tools';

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
  custom?: CustomAssistant;
  permission?: FushengPermission;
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
  onFailure?(failure: unknown): void;
  beforeModel?(): Promise<void>;
  refresh?(): Promise<void>;
  previousRun?: Turn;
  knownAction?(name: string): boolean;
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

// Cancellation can abandon a read. A write may already have committed. Wait for
// its business receipt even when the player has stopped further dispatch.
async function dispatch(calls: ToolCall[], task: AssistantTask, publish: (receipt: Receipt) => void, start: number) {
  const { tools, signal, secrets } = task;
  const results: ToolResult[] = [];
  const action = (call: ToolCall) => !task.previousRun && tools.find(call.name)?.capability.kind === 'action';
  const refFor = (i: number) => 'K' + (start + i + 1);
  function milestone(index: number, status: 'pending' | 'skipped', detail: string) {
    const name = cleanText(calls[index].name, secrets);
    publish({ ref: refFor(index), tool: name, evidence: operation(name, status, [], detail).evidence });
  }
  async function run(call: ToolCall, index: number) {
    signal.throwIfAborted();
    const candidate = tools.find(call.name);
    const tool = task.previousRun && candidate?.capability.kind === 'action' ? undefined : candidate;
    const writing = action(call);
    if (writing) milestone(index, 'pending', '等待业务结果。');
    let output;
    let threw = false;
    try {
      output = tool ? await tool.run(call.args, signal) : unavailable('此能力当前不可调用。');
      if (!tool && (candidate?.capability.kind === 'action' || task.knownAction?.(call.name))) {
        // A model may still claim a withheld operation succeeded. Give the player
        // a local result even when the following model summary is incorrect.
        output.evidence = { ...output.evidence, title: call.name, layer: 'operation',
          operation: { status: 'skipped', detail: output.evidence.excerpt, changes: [] } };
      }
    } catch (error) {
      if (error instanceof StaleRead) {
        if (writing) milestone(index, 'skipped', '存档实例或时间线已变，已停止。');
        throw error;
      }
      threw = true;
      output = writing ? operation(call.name, 'unknown', [], '未能核实操作结果，请重新查询。')
        : unavailable('查询失败，当前无法取得依据。');
    }
    if (!writing) signal.throwIfAborted();
    const status = output.evidence.operation?.status;
    if (!signal.aborted && call.name !== 'feedback_submit' &&
      (threw || !tool && !task.knownAction?.(call.name) || status === 'failed' || status === 'unknown'))
      task.onFailure?.({ code: 'tool_failed' });
    const ref = refFor(index);
    const { evidence, data } = protectData(output, secrets);
    publish({ ref, tool: cleanText(call.name, secrets), evidence });
    return { id: cleanText(call.id, secrets), name: cleanText(call.name, secrets), content: JSON.stringify({ ref, ...evidence, data }) };
  }
  let i = 0;
  try {
    while (i < calls.length) {
      signal.throwIfAborted();
      const from = i++;
      if (action(calls[from])) {
        results.push(await run(calls[from], from));
      } else {
        while (i < calls.length && !action(calls[i])) i++;
        const batch = calls.slice(from, i).map((call, index) => run(call, from + index));
        results.push(...await interruptible(Promise.all(batch), signal));
      }
    }
  } finally {
    for (; i < calls.length; i++) if (action(calls[i])) milestone(i, 'skipped', '任务已停止，此操作未发起。');
  }
  signal.throwIfAborted();
  return results;
}

export async function runTask(task: AssistantTask): Promise<Turn> {
  const { model, signal, tools, native, secrets } = task;
  const specs = task.previousRun
    ? tools.specs.filter(spec => tools.find(spec.name)?.capability.kind !== 'action') : tools.specs;
  const clean = (value: string) => cleanText(value, secrets);
  let turn: Turn = {
    id: crypto.randomUUID(), question: clean(task.question), answer: '', receipts: task.previousRun?.receipts ?? [],
    requests: 0, status: 'running', model: clean(task.label),
  };
  function update(patch: Partial<Turn>) {
    turn = { ...turn, ...patch };
    if (!signal.aborted) task.update(turn);
    else if (patch.receipts) task.update({ ...turn, status: 'stopped' });
  }
  const messages: AiMessage[] = [
    { role: 'system', content: assistantPrompt(task.inGame, native, specs, task.custom, secrets, task.permission) },
  ];
  messages.push(...conversationHistory(task.previous, turn.question, secrets));
  let validating: string | undefined;
  const seen = new Set<string>();
  if (task.previousRun) messages.push({ role: 'user', content: '仅重新整理上次答复，保留原操作回执，不再执行。' +
    JSON.stringify(protectData(task.previousRun.receipts.filter(r => r.evidence.operation), secrets)) });
  messages.push({ role: 'user', content: turn.question });
  // Native messages (including provider signatures) live only in the transport.
  // Keep canonical pairs for the case where the channel later switches to text.
  const nativePairs: AiMessage[] = [];
  let results: ToolResult[] = [];
  let corrected = false;
  let actionStarted = false;
  try {
    for (;;) {
      validating = undefined;
      signal.throwIfAborted();
      if (task.beforeModel) await interruptible(task.beforeModel(), signal);
      signal.throwIfAborted();
      update({ requests: turn.requests + 1, answer: '' });
      let partial = '';
      const visible = streamingText();
      const reply = await interruptible(model({
        messages: [...messages], tools: native ? specs : [], results: native ? results : [], signal,
        onDelta(delta) {
          if (signal.aborted) return;
          partial += delta;
          if (visible(delta)) update({ answer: cleanText(partial, secrets, true) });
        },
      }), signal);
      signal.throwIfAborted();
      update({ usage: addUsage(turn.usage, reply.usage) });
      // Drop late completions after an undo or a same-ID replacement, even across tabs.
      if (task.refresh) await interruptible(task.refresh(), signal);
      signal.throwIfAborted();
      validating = reply.text;
      if (reply.outputLimited) throw new AiError('output_limit');
      const structured = Boolean(reply.calls?.length);
      const isAction = (call: ToolCall) => tools.find(call.name)?.capability.kind === 'action';
      // Check this response only, before either correction or dispatch. A
      // streaming adapter may expose prose in deltas but omit it at finish.
      if (reply.calls?.length) {
        checkCallIds(reply.calls);
        checkNativeText(reply.text, reply.calls, isAction);
        if (partial && partial !== reply.text) checkNativeText(partial, reply.calls, isAction);
      }
      let calls: ToolCall[] | undefined;
      try {
        calls = structured ? reply.calls : textCalls(reply.text);
        // A tool stop cannot turn display-only text into permission to retry.
        if (!calls && reply.toolFinish) throw new ToolProtocolError(!reply.text.trim());
        // A malformed later member must not follow an already committed earlier
        // member. Check recovered batches before dispatch, never bind extra tools.
        const recovered = structured !== native || !structured && reply.text.trimStart().startsWith('<');
        const writes = calls?.some(isAction);
        if (calls && (recovered || corrected || writes)) {
          for (const call of calls) {
            const tool = tools.find(call.name);
            if (tool ? !tool.accepts(call.args) : !task.knownAction?.(call.name)) throw new ToolProtocolError();
          }
        }
        actionStarted ||= !!writes;
      } catch (error) {
        if (!(error instanceof ToolProtocolError)) throw error;
        if (error.correctable && !specs.length && !native && reply.text.trimStart().startsWith('{')) throw new AiError('invalid_json');
        if (!error.correctable || corrected || actionStarted || task.previousRun || !specs.length) throw error;
        corrected = true;
        messages.push(...nativePairs, { role: 'user', content: native
          ? '上条回复的工具格式无效，未执行该批调用。需要查询时请使用原生工具接口，否则直接回答。'
          : '上条回复的工具格式无效，未执行该批调用。需要查询时请仅返回约定的完整 JSON 调用信封，否则直接回答。' });
        nativePairs.length = 0;
        results = [];
        continue;
      }
      if (!calls?.length) {
        if (!reply.text.trim()) throw new AiError('empty');
        update({ answer: clean(reply.text), status: 'done' });
        break;
      }
      validating = undefined;
      update({ answer: '' });
      results = await dispatch(calls, task, receipt => {
        const receipts = turn.receipts.filter(row => row.ref !== receipt.ref);
        update({ receipts: [...receipts, receipt] });
      }, turn.receipts.length);
      if (task.onRepeat) {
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
      nativePairs.push(
        { role: 'assistant', content: clean(JSON.stringify({ kind: 'calls', calls })) },
        { role: 'user', content: JSON.stringify({ kind: 'tool_results', results }) },
      );
      if (!native || !structured) {
        messages.push(...nativePairs);
        nativePairs.length = 0;
        results = [];
      }
    }
  } catch (error) {
    if (signal.aborted) return { ...turn, status: 'stopped' };
    if (error instanceof StaleRead) {
      update({ status: 'stopped', answer: '', error: '存档实例或时间线数据已变化，请在最新存档中重新提问。' });
      return turn;
    }
    if (validating && error instanceof Error) linkModelFeedback(error, { text: validating }, { messages, secrets });
    task.onFailure?.(error);
    if (error instanceof ToolProtocolError) {
      update({ status: 'failed', answer: '', error: error.message });
      return turn;
    }
    const failure = safeAiError(error);
    const hint = native && ['unsupported', 'rejected', 'invalid_output'].includes(failure.code)
      ? ' 可改用兼容文本后重新生成。' : '';
    update({ status: 'failed', error: clean(failure.message) + hint });
  }
  return turn;
}
