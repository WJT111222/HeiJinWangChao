import isEqual from 'lodash/isEqual';
import { LiteraryPreview, type LiteraryProgress } from '../literaryPreview';
import { observedToolString, recoverableToolText } from '../spreset/toolObservation';
import { checkProviderFinish, normalTextFinish, providerToolFinish, splitLeadingThink } from '../../services/ai/compat';
import { isGeminiCompatible, isOpenAiCompatible, type Protocol } from '../../services/ai/configuration';
import { AiError, safeAiError } from '../../services/ai/errors';
import { attachFailureDiagnostic, classifyUpstreamPayload, finishToken, type FailureDiagnostic } from '../../services/ai/failureDiagnostic';
import { array, nativeReasoning, record, usageFrom, type Usage } from '../../services/ai/protocols';
import { anthropicBlockText, geminiPartText, responseContent, responseDiagnostics } from '../../services/ai/responseContent';
import { FINISH_TAIL_MS, readSse } from '../../services/ai/sse';
import { vertexErrorCode } from '../../services/ai/vertex';

import { identifyBody, safeMime } from './responseFormat';

import { StoryClock } from './timing';
import { describeFrame, type WrapperFrame, type WrapperIssue } from './wrapperFrame';

export interface UpstreamTrace {
  clock: StoryClock;
  requestedStream?: boolean;
  retryableHost?: boolean;
  contentType?: string | null;
  formatEvidence?: 'json_object' | 'sse_field' | 'sse_comment';
  readerEof?: boolean;
  readError?: boolean;
  wrapperFormat?: 'json' | 'sse' | 'unknown';
  wrapperBodyRead?: boolean;
  cancelled?: boolean;
  restored?: boolean;
  /** Match a wrapper's restored output, or verify the body and its separate prefix for C2. */
  matchesDelivery?: (restored: string, leadingPadding?: string) => boolean;
  deliveryRecovery?: string[];
  /** For an interrupted buffered delivery. Contains provider text only, never tool arguments. */
  bufferedPlainText?: string;
  /** Exact plain text from verified SSE frames of an interrupted native Story request. */
  interruptedStoryText?: string;
  /** Optional, request-local reader for an interrupted theater operation. Never reads arguments. */
  onTheaterPlain?: (read: () => string) => void;
  /** Readable text from a cut literary tool call, without its argument envelope. */
  interruptedToolText?: string;
  readInterruptedToolText?: () => string | undefined;
  rawFinish?: string;
  calls: number;
  bytes: number;
  complete: boolean;
  status?: number;
  boundary?: 'json' | 'done' | 'message_stop' | 'eof' | 'finish_reason' | 'quiet_after_finish' | 'timeout';
  finish?: string;
  usage?: Usage;
  error?: AiError;
  normalized: 'pending' | 'json' | 'sse';
  wrapper: 'pending' | 'returned' | 'failed';
}
export const newTrace = (clock = new StoryClock()): UpstreamTrace => ({ clock, calls: 0, bytes: 0, complete: false, normalized: 'pending', wrapper: 'pending' });
type ToolReason = NonNullable<FailureDiagnostic['toolParse']>['reason'];
function parse(text: string): unknown {
  try { return JSON.parse(text); } catch { throw new AiError('invalid_json', undefined, { fieldPath: 'tavern.upstream.json' }); }
}
function objectArgs(value: unknown) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
const outputLimit = (reason: unknown) => typeof reason === 'string' && ['length', 'max_tokens'].includes(reason.toLowerCase());
function normalizedUsage(u?: Usage) {
  return u && { prompt_tokens: u.inputTokens, completion_tokens: u.outputTokens, total_tokens: u.totalTokens,
    prompt_tokens_details: { cached_tokens: u.cacheReadTokens }, completion_tokens_details: { reasoning_tokens: u.reasoningTokens } };
}
type TrackedTool = { id: string; name: string; args: string; malformed?: boolean; malformedFrame?: WrapperFrame };

export const LITERARY_FINISH_QUIET_MS = 3_000;

export class UpstreamFrames {
  private eventNumber = 0;
  private toolPosition?: number;
  private currentFrame?: Record<string, unknown>;
  private tools = new Map<number, TrackedTool>();
  // A closed index remains reserved for the rest of this message.
  private blocks = new Map<number, { type: string; toolIndex?: number } | null>();
  private snapshots = new Map<string, { name: unknown; args: unknown }>();
  private anonymousGeminiCalls = new Set<string>();
  private hasText = false;
  private companionText = '';
  private deliveryTool?: { id: string; name: string; args: Record<string, unknown> };
  // Exact visible text observed before the first tool. null means its position or content disqualifies it.
  private leadingPadding: string | null = '';
  boundary = false;
  constructor(
    private protocol: Protocol,
    private trace: UpstreamTrace,
    private expectedContentTool?: string | null,
    private contentField = 'content',
    private optionalTextFields: readonly string[] = [],
    private requiredTextFields?: readonly string[],
    // The Tavern wrapper buffers plain text for final selection. Isolated sessions retain their own limit policy.
    private retainPlainDelivery = false,
    private alternateTool?: string,
    private secrets: readonly string[] = [],
  ) {}
  private toolFailure(error: AiError, reason: ToolReason, args?: unknown, issue?: WrapperIssue, frame?: WrapperFrame) {
    const finish = this.trace.finish?.toLowerCase();
    attachFailureDiagnostic(error, { phase: 'tool_parse', finishReason: finish ? (finishToken.test(finish) ? finish : 'unrecognized') : undefined, toolParse: { reason,
      ...(issue ? { issue, frame } : {}),
      ...(reason !== 'wrapper_shape' && typeof args === 'string' && args ? { argumentsSample: args } : {}),
    } }, this.secrets);
    return error;
  }
  private frameShape() {
    return this.currentFrame && describeFrame(this.currentFrame, this.protocol, this.eventNumber || undefined,
      !!this.trace.finish, this.toolPosition);
  }
  private invalidShape(issue: WrapperIssue, frame = this.frameShape()): never {
    const failure = new AiError('invalid_output', undefined, { fieldPath: 'tavern.upstream.tool' });
    throw this.toolFailure(failure, 'wrapper_shape', undefined, issue, frame);
  }
  // Isolated literary sessions check the envelope before projecting it.
  rejectFrame(value: unknown, streaming: boolean, issue: 'role' | 'post_finish'): never {
    this.invalidShape(issue, describeFrame(record(value), this.protocol, streaming ? this.eventNumber + 1 : undefined, !!this.trace.finish));
  }
  private invalid(reason: Exclude<ToolReason, 'wrapper_shape'>, args?: unknown): never {
    const failure = new AiError('invalid_output', undefined, { fieldPath: 'tavern.upstream.tool' });
    throw this.toolFailure(failure, reason, args);
  }
  private parseArguments(args: string): unknown {
    try { return parse(args); }
    catch (error) { throw error instanceof AiError ? this.toolFailure(error, 'json_syntax', args) : error; }
  }
  private isToolTail(value: unknown) {
    const calls = array(value);
    return calls.length > 0 && calls.every(item => {
      const call = record(item), fn = record(call.function);
      if (typeof call.index !== 'number' || typeof fn.arguments !== 'string') return false;
      const tracked = this.tools.get(call.index);
      if (tracked) return fn.name == null || fn.name === '' || fn.name === tracked.name;
      return this.trace.finish === 'tool_calls' && fn.name === this.expectedContentTool;
    });
  }
  private observeCompanionText(text: string, sharesToolFields = false) {
    if (!this.expectedContentTool || !text || this.leadingPadding === null) return;
    if (this.tools.size || sharesToolFields || /[^ \t\r\n]/u.test(text)) this.leadingPadding = null;
    else this.leadingPadding += text;
  }
  private track(index: number, id: unknown, name: unknown, args: unknown) {
    if (!Number.isSafeInteger(index) || index < 0) this.invalidShape('index_range');
    if (id != null && (typeof id !== 'string' || !id.trim())) this.invalidShape('id_shape');
    if (name != null && typeof name !== 'string') this.invalidShape('name_shape');
    if (!this.requiredTextFields && args != null && typeof args !== 'string') this.invalidShape('arguments_shape');
    const tool: TrackedTool = this.tools.get(index) ?? { id: '', name: '', args: '' };
    if (typeof id === 'string' && id) {
      if (tool.id && tool.id !== id) this.invalid('tool_identity', tool.args);
      tool.id = id;
    }
    if (typeof name === 'string') tool.name += name;
    if (typeof args === 'string') tool.args += args;
    else if (args != null) {
      tool.malformed = true;
      tool.malformedFrame ??= this.frameShape();
    }
    if (tool.args.length > 8_000_000) this.invalidShape('arguments_size');
    this.tools.set(index, tool);
    return { index, type: 'function', id, function: { name, arguments: args } };
  }
  private startAnthropicTool(block: Record<string, unknown>, streaming: boolean) {
    if (!objectArgs(block.input) && !this.requiredTextFields) this.invalidShape('arguments_shape');
    const hasInput = !streaming || Object.keys(record(block.input)).length > 0;
    if (hasInput) this.trace.clock.progress('firstArgumentsMs');
    return this.track(this.tools.size, block.id, block.name, hasInput && objectArgs(block.input) ? JSON.stringify(block.input) : '');
  }
  private anthropicBlockEvent(event: Record<string, unknown>) {
    const { type, index } = event;
    if (type !== 'content_block_start' && type !== 'content_block_delta' && type !== 'content_block_stop') return;
    if (typeof index !== 'number') this.invalidShape(index === undefined ? 'index_missing' : 'index_type');
    if (!Number.isSafeInteger(index) || index < 0) this.invalidShape('index_range');
    if (this.trace.finish) this.invalidShape('post_finish');

    if (type === 'content_block_start') {
      const block = record(event.content_block);
      if (this.blocks.has(index)) this.invalidShape('duplicate_index');
      if (typeof block.type !== 'string' || !block.type) this.invalidShape('block_type');
      const call = block.type === 'tool_use' ? this.startAnthropicTool(block, true) : undefined;
      this.blocks.set(index, { type: block.type, toolIndex: call?.index });
      return call;
    }
    const block = this.blocks.get(index);
    if (!block) this.invalidShape('block_state');
    if (type === 'content_block_stop') {
      this.blocks.set(index, null);
      if (block.toolIndex !== undefined && !this.tools.get(block.toolIndex)?.args)
        return this.track(block.toolIndex, undefined, undefined, '{}');
      return;
    }
    const delta = record(event.delta);
    switch (delta.type) {
      case 'input_json_delta':
        if (block.toolIndex === undefined || typeof delta.partial_json !== 'string') this.invalidShape('block_delta');
        if (delta.partial_json) this.trace.clock.progress('firstArgumentsMs');
        return this.track(block.toolIndex, undefined, undefined, delta.partial_json);
      case 'text_delta':
      case 'citations_delta':
        if (block.type !== 'text') this.invalidShape('block_delta');
        return;
      case 'thinking_delta':
      case 'signature_delta':
        if (block.type !== 'thinking') this.invalidShape('block_delta');
        return;
      default:
        this.invalidShape('block_delta');
    }
  }
  private checkError(payload: unknown, streaming: boolean, errorEvent: boolean) {
    const code = this.protocol === 'vertex' ? vertexErrorCode(payload) : undefined;
    if (!code && !errorEvent && !record(payload).error) return;
    const failure = new AiError(code ?? 'rejected', undefined, {
      fieldPath: code === 'authorization' ? 'tavern.upstream.vertex.auth' : 'tavern.upstream.error',
    });
    attachFailureDiagnostic(failure, classifyUpstreamPayload(payload, {
      transport: streaming ? 'sse' : 'json', httpStatus: this.trace.status, errorEvent,
    }, this.secrets), this.secrets);
    throw failure;
  }
  rejectEvent(data: string) {
    let payload: unknown;
    try { payload = JSON.parse(data); } catch { payload = data; }
    this.checkError(payload, true, true);
  }
  project(value: unknown, streaming: boolean, allowToolTail = false) {
    if (streaming) this.eventNumber++;
    this.currentFrame = record(value);
    try { return this.projectFrame(this.currentFrame, streaming, allowToolTail); }
    finally { this.currentFrame = undefined; this.toolPosition = undefined; }
  }
  private projectFrame(d: Record<string, unknown>, streaming: boolean, allowToolTail: boolean) {
    const p = this.protocol;
    const usage = usageFrom(d, p);
    if (usage) this.trace.usage = { ...this.trace.usage, ...usage };
    this.checkError(d, streaming, d.type === 'error');
    const info = responseDiagnostics(d, p, streaming);
    const choices = array(isOpenAiCompatible(p) ? d.choices : d.candidates);
    const choice = record(choices[0]);
    const reason = isOpenAiCompatible(p) ? choice.finish_reason : isGeminiCompatible(p) ? choice.finishReason
      : streaming ? (d.type === 'message_delta' ? record(d.delta).stop_reason : undefined) : d.stop_reason;
    if (typeof reason === 'string' && reason) {
      this.trace.rawFinish = ['tool_calls', 'tool_use', 'cancelled', 'canceled', 'cancelled_no_content'].includes(reason.toLowerCase())
        ? reason : info.finishReasons?.[0] ?? 'unrecognized';
    }
    if (info.filtered || info.refusal) {
      this.trace.finish = info.finishReasons?.[0];
      const failure = new AiError('content_filter', undefined, { fieldPath: 'tavern.upstream.filter' });
      attachFailureDiagnostic(failure, { phase: 'upstream_error', upstreamClass: 'content_filter' });
      throw failure;
    }
    const delta = record(choice.delta);
    const lateToolTail = this.trace.finish && streaming && allowToolTail && this.isToolTail(delta.tool_calls);
    if (this.trace.finish && (delta.content || (!lateToolTail && array(delta.tool_calls).length)
      || array(record(choice.content).parts).length || d.type === 'content_block_start' || d.type === 'content_block_delta')) this.invalidShape('post_finish');
    if (streaming && isOpenAiCompatible(p) && choice.message !== undefined)
      throw new AiError('unsupported', undefined, { fieldPath: 'tavern.upstream.sse_message' });
    if (choices.length > 1 || (choice.index !== undefined && choice.index !== 0)) throw new AiError('unsupported');
    const msg = record(streaming ? choice.delta : choice.message);
    const role = isOpenAiCompatible(p) ? msg.role : isGeminiCompatible(p) ? record(choice.content).role
      : streaming ? record(d.message).role : d.role;
    if (role !== undefined && role !== (isGeminiCompatible(p) ? 'model' : 'assistant')) this.invalidShape('role');
    const text = responseContent(d, p, streaming), reasoning = nativeReasoning(d, p, streaming);
    if (this.requiredTextFields) {
      this.companionText += text;
      if (this.companionText.length > 8_000_000) this.invalidShape('content_size');
      if (this.retainPlainDelivery) this.trace.bufferedPlainText = this.companionText;
    } else if (this.retainPlainDelivery && text) {
      const previous = this.trace.bufferedPlainText ?? '';
      this.trace.bufferedPlainText = previous + text.slice(0, Math.max(0, 8_000_000 - previous.length));
    }
    if (text.trim()) {
      this.hasText = true;
      this.trace.clock.progress('firstContentMs');
    }
    if (reasoning.trim()) this.trace.clock.progress('firstReasoningMs');
    if (streaming && isOpenAiCompatible(p) && this.trace.finish &&
      (text || reasoning || (!lateToolTail && array(msg.tool_calls).length) || msg.function_call != null)) this.invalidShape('post_finish');
    const calls = [];
    if (isOpenAiCompatible(p)) {
      if (msg.function_call != null) this.invalidShape('legacy_call');
      if (msg.tool_calls != null && !Array.isArray(msg.tool_calls)) this.invalidShape('tools_container');
      // content and tool_calls are sibling fields, including when they share a single SSE delta.
      this.observeCompanionText(text, array(msg.tool_calls).length > 0);
      const indexes = new Set<number>();
      for (const [i, item] of array(msg.tool_calls).entries()) {
        const tool = record(item), fn = record(tool.function);
        this.toolPosition = i;
        if (tool.type !== undefined && tool.type !== 'function' && !(streaming && tool.type === null)) this.invalidShape('tool_type');
        if (streaming && typeof tool.index !== 'number') this.invalidShape(tool.index === undefined ? 'index_missing' : 'index_type');
        if (streaming && !Number.isSafeInteger(tool.index)) this.invalidShape('index_range');
        if (typeof fn.arguments === 'string' && fn.arguments.length) this.trace.clock.progress('firstArgumentsMs');
        const index = streaming ? Number(tool.index) : i;
        if (indexes.has(index)) this.invalidShape('duplicate_index');
        indexes.add(index);
        const name = lateToolTail && this.tools.get(index)?.name === fn.name ? undefined : fn.name;
        calls.push(this.track(index, tool.id, name, fn.arguments));
      }
    } else if (isGeminiCompatible(p)) {
      const frameIds = new Set<string>();
      const anonymousThisFrame: string[] = [];
      for (const [position, part] of array(record(choice.content).parts).entries()) {
        const call = record(part).functionCall;
        this.observeCompanionText(geminiPartText(part), call !== undefined);
        if (call === undefined) continue;
        this.toolPosition = position;
        const functionCall = record(call);
        const { id, name } = functionCall;
        if (functionCall.partialArgs !== undefined || functionCall.willContinue === true)
          throw new AiError('unsupported', undefined, { fieldPath: 'tavern.gemini.partialArgs' });
        const args = Object.hasOwn(functionCall, 'args') ? functionCall.args : {};
        if (!this.requiredTextFields && typeof name !== 'string') this.invalidShape('name_shape');
        if (!this.requiredTextFields && !objectArgs(args)) this.invalidShape('arguments_shape');
        const encoded = objectArgs(args) ? JSON.stringify(args) : '';
        if (id !== undefined && (typeof id !== 'string' || !id.trim())) this.invalidShape('id_shape');
        if (typeof id === 'string') {
          if (frameIds.has(id)) this.invalidShape('duplicate_id');
          frameIds.add(id);
          const previous = this.snapshots.get(id);
          if (previous) {
            if (!streaming || previous.name !== name || !isEqual(previous.args, args)) this.invalidShape('snapshot_conflict');
            continue;
          }
          this.snapshots.set(id, { name, args });
        } else {
          const identity = JSON.stringify([name, encoded]);
          if (this.anonymousGeminiCalls.has(identity)) this.invalidShape('duplicate_anonymous');
          anonymousThisFrame.push(identity);
        }
        if (Object.hasOwn(functionCall, 'args')) this.trace.clock.progress('firstArgumentsMs');
        const index = this.tools.size;
        calls.push(this.track(index, id ?? 'gemini-call-' + index, name, encoded));
      }
      for (const identity of anonymousThisFrame) this.anonymousGeminiCalls.add(identity);
    } else if (streaming) {
      const call = this.anthropicBlockEvent(d);
      this.observeCompanionText(text);
      if (call) calls.push(call);
      if (d.type === 'message_stop') { this.boundary = true; this.trace.boundary = 'message_stop'; }
    } else {
      for (const item of array(d.content)) {
        const block = record(item);
        this.observeCompanionText(anthropicBlockText(block));
        if (block.type === 'tool_use') calls.push(this.startAnthropicTool(block, false));
      }
    }
    if (reason != null && reason !== '') {
      // Leave plain text available to the host's existing observation and limit handling.
      // A token-limited tool still cannot proceed to literary delivery selection.
      if (this.requiredTextFields && outputLimit(reason) && this.tools.size) {
        this.trace.finish = String(reason);
        this.trace.interruptedToolText = this.interruptedTool(true)?.text;
        throw new AiError('output_limit', undefined, { fieldPath: 'tavern.upstream.finish_reason' });
      }
      try { checkProviderFinish(p, reason); }
      catch (error) {
        this.trace.finish = info.finishReasons?.[0] ?? 'unrecognized';
        if (error instanceof AiError) throw new AiError(error.code, error.status, { fieldPath: 'tavern.upstream.finish_reason' });
        throw error;
      }
      if (this.trace.finish && this.trace.finish !== reason) this.invalidShape('finish_conflict');
      this.trace.finish = String(reason);
    }
    const finish = reason == null || reason === '' ? null : outputLimit(reason)
      ? 'length' : this.tools.size ? 'tool_calls' : 'stop';
    const payload = { ...(streaming ? {} : { role: 'assistant' }), ...(text ? { content: text } : {}),
      ...(reasoning ? { reasoning_content: reasoning } : {}), ...(calls.length ? { tool_calls: calls } : {}) };
    return { choices: [{ index: 0, [streaming ? 'delta' : 'message']: payload, finish_reason: finish }],
      ...(usage ? { usage: normalizedUsage(this.trace.usage) } : {}) };
  }
  // Read-only observation of bytes already received; this accessor supplies no call
  // identity or receipt and does not run finish() or relax its validation.
  pendingArguments() {
    if (this.tools.size !== 1) return undefined;
    const tool = this.tools.values().next().value;
    return tool && tool.name === this.expectedContentTool ? tool.args : undefined;
  }
  interruptedTool(allowComplete = false) {
    if (!this.retainPlainDelivery || !this.requiredTextFields || this.tools.size !== 1) return;
    const tool = this.tools.values().next().value;
    if (!tool?.id || tool.malformed || tool.name !== this.expectedContentTool) return;
    return recoverableToolText(tool.args, this.contentField, this.optionalTextFields, allowComplete);
  }
  previewArguments() {
    if (this.tools.size === 1) {
      const tool = this.tools.values().next().value;
      return tool?.malformed ? undefined : tool?.args;
    }
    const tools = [...this.tools.values()].filter(tool => tool.name === this.expectedContentTool && !tool.malformed);
    return tools.length === 1 ? tools[0].args : undefined;
  }
  previewLiteraryDelivery(preview: LiteraryPreview) {
    preview.update(this.companionText, this.previewArguments());
  }
  private allowsPlainText(required: readonly string[]) {
    return required.every(key => key === this.contentField);
  }
  // Evaluate at interruption, not at the first preview. Even a later tool that
  // leaves the preview visually unchanged makes companion text ambiguous.
  observeTheaterPlain(register: UpstreamTrace['onTheaterPlain']) {
    if (!register || (this.requiredTextFields && !this.allowsPlainText(this.requiredTextFields))) return;
    // Once upstream is complete, only the wrapper's verified result is eligible.
    register(() => {
      if (this.trace.complete || this.tools.size || !this.hasText) return '';
      const { finish } = this.trace;
      if (finish && !normalTextFinish(finish) && !outputLimit(finish)) return '';
      return this.trace.bufferedPlainText ?? this.companionText;
    });
  }
  /** Select a completed literary delivery without executing any upstream tool. */
  private selectDelivery(finish: string, required: readonly string[]) {
    const tools = [...this.tools.values()];
    const expected = this.expectedContentTool!;
    const rejected = new Map<TrackedTool, Exclude<ToolReason, 'wrapper_shape'>>();
    const valid = tools.flatMap(tool => {
      if (tool.malformed) return [];
      if (tools.length > 1 && tool.name !== expected) {
        rejected.set(tool, 'tool_identity');
        return [];
      }
      let value: unknown;
      try { value = JSON.parse(tool.args); } catch {
        rejected.set(tool, 'json_syntax');
        return [];
      }
      if (!objectArgs(value)) { rejected.set(tool, 'schema'); return []; }
      const args = record(value);
      const content = args[this.contentField];
      if (typeof content !== 'string' || !content.trim() ||
        required.some(key => !Object.hasOwn(args, key)) ||
        Object.entries(args).some(([key, item]) =>
          key !== this.contentField && (!this.optionalTextFields.includes(key) || typeof item !== 'string'))) {
        rejected.set(tool, 'schema');
        return [];
      }
      return [{ tool, args, content }];
    });
    if (valid.length > 1) this.invalid('ambiguous_tool', valid[0].tool.args);
    const selected = valid[0];
    if (!selected) {
      const plainFallback = this.hasText && this.allowsPlainText(required);
      if (this.trace.boundary === 'quiet_after_finish' ||
        (!plainFallback && (this.trace.boundary === 'done' || this.trace.boundary === 'eof'))) {
        const cut = this.interruptedTool();
        if (cut) {
          this.trace.interruptedToolText = cut.text;
          throw new AiError('stream_interrupted', undefined, { fieldPath: 'tavern.upstream.sse_tail' });
        }
      }
      if (!plainFallback) {
        if (this.hasText || tools.length || (providerToolFinish(this.protocol, finish) && !isGeminiCompatible(this.protocol))) {
          const tool = tools.find(item => item.name === expected) ?? tools[0];
          if (tool?.malformed) this.invalidShape('deferred_shape', tool.malformedFrame);
          this.invalid(tool ? rejected.get(tool) ?? 'schema' : 'missing_tool', tool?.args);
        }
        return;
      }
      this.trace.deliveryRecovery = [tools.length ? '工具参数不可用，已从普通文字恢复正文' : '未收到工具调用，已从普通文字恢复正文'];
      this.trace.matchesDelivery = restored => restored === this.companionText || restored === splitLeadingThink(this.companionText).content;
      return;
    }
    const { tool, args, content } = selected;
    const notes: string[] = [];
    if (this.leadingPadding === null && this.companionText) notes.push('工具包装不规范：已忽略附带的普通文字');
    if (tools.length > 1) notes.push('工具包装不规范：已忽略其他工具调用');
    if (!tool.id && !isGeminiCompatible(this.protocol)) notes.push('工具包装不规范：工具缺少 ID');
    if (tool.name !== expected) notes.push('工具包装不规范：工具名称缺失或不同');
    if (!providerToolFinish(this.protocol, finish)) notes.push('工具包装不规范：工具以普通结束标记交付');
    if (notes.length) this.trace.deliveryRecovery = notes;
    // This identifier correlates the local receipt only. The provider frames stay intact.
    this.deliveryTool = { id: tool.id || 'literary-delivery-0', name: expected, args };
    const padding = this.leadingPadding;
    this.trace.matchesDelivery = (restored, leadingPadding) => {
      if (leadingPadding !== undefined) return !!padding && leadingPadding === padding && restored === content;
      return restored === content || restored === splitLeadingThink(content).content ||
        (!!padding && restored === padding + content);
    };
  }
  /** Single OpenAI-compatible delivery consumed by the literary wrapper. */
  literaryMessage(restoreTool = false) {
    const tool = this.deliveryTool;
    const content = tool ? this.leadingPadding : this.companionText;
    if (tool && restoreTool) return { content: (content ?? '') + String(tool.args[this.contentField]) };
    return { ...(content ? { content } : {}), ...(tool ? { tool_calls: [{ index: 0, type: 'function',
      id: tool.id, function: { name: tool.name, arguments: JSON.stringify(tool.args) } }] } : {}) };
  }
  /** Read only after finish validated the original transport and selected a delivery. */
  singleCompletedCall() {
    if (!this.trace.complete || this.trace.error) this.invalidShape('incomplete_delivery');
    if (this.requiredTextFields) {
      if (this.deliveryTool) return this.deliveryTool;
      const alternate = this.tools.values().next().value;
      return this.alternateTool !== undefined && alternate?.name === this.alternateTool
        ? { id: alternate.id, name: alternate.name, args: this.parseArguments(alternate.args) } : undefined;
    }
    const call = this.tools.values().next().value;
    if (this.tools.size > 1 || (this.hasText && this.tools.size)) this.invalid('ambiguous_tool', call?.args);
    return call && { id: call.id, name: call.name, args: this.parseArguments(call.args) };
  }
  finish(streaming: boolean) {
    const finish = this.trace.finish;
    if (!finish) throw new AiError('stream_interrupted', undefined, { fieldPath: 'tavern.upstream.missing_finish' });
    if (streaming && this.protocol === 'anthropic') {
      if (!this.boundary) throw new AiError('stream_interrupted', undefined, { fieldPath: 'tavern.upstream.message_stop' });
      for (const block of this.blocks.values()) if (block !== null) this.invalidShape('unclosed_block');
    }
    if (this.requiredTextFields) {
      const alternate = this.tools.size === 1 ? this.tools.values().next().value : undefined;
      if (this.alternateTool !== undefined && alternate?.name === this.alternateTool) {
        if (this.hasText || !providerToolFinish(this.protocol, finish)) this.invalid('tool_identity', alternate.args);
        if (!objectArgs(this.parseArguments(alternate.args))) this.invalid('schema', alternate.args);
      } else this.selectDelivery(finish, this.requiredTextFields);
    } else if (this.tools.size || finish === 'tool_use' || finish === 'tool_calls') {
      // 结束标记声称工具调用，但没有任何工具且有正文：按普通文字交付，结构仍由正文解析校验。
      const textOnlyRecovery = !this.tools.size && this.hasText && this.expectedContentTool === undefined;
      if (!textOnlyRecovery && (!this.tools.size || !providerToolFinish(this.protocol, finish))) {
        throw this.toolFailure(new AiError(outputLimit(finish) ? 'output_limit' : 'invalid_output', undefined, { fieldPath: 'tavern.upstream.tool' }),
          this.tools.size ? 'tool_identity' : 'missing_tool', this.tools.values().next().value?.args);
      }
      if (textOnlyRecovery) this.trace.deliveryRecovery = ['工具结束标记但未收到工具调用，已从普通文字恢复正文'];
      // Undefined permits generic multi-tool processing. Null means this delivery requested text only.
      if (this.expectedContentTool !== undefined && (this.tools.size !== 1 || this.hasText))
        this.invalid('ambiguous_tool', this.tools.values().next().value?.args);
      const ids = new Set<string>();
      for (const tool of this.tools.values()) {
        if (!tool.id.trim() || !tool.name.trim() || ids.has(tool.id)) this.invalid('tool_identity', tool.args);
        const args = this.parseArguments(tool.args);
        if (!objectArgs(args)) this.invalid('schema', tool.args);
        if (this.expectedContentTool !== undefined) {
          if (tool.name !== this.expectedContentTool) this.invalid('tool_identity', tool.args);
          if (Object.entries(record(args)).some(([key, value]) =>
            key !== this.contentField && (!this.optionalTextFields.includes(key) || typeof value !== 'string'))) this.invalid('schema', tool.args);
          const content = record(args)[this.contentField];
          if (typeof content !== 'string' || !content.trim()) this.invalid('schema', tool.args);
          const padding = this.leadingPadding;
          this.trace.matchesDelivery = (restored, leadingPadding) => {
            if (leadingPadding !== undefined) return !!padding && leadingPadding === padding && restored === content;
            return restored === content || restored === splitLeadingThink(content).content ||
              (!!padding && restored === padding + content);
          };
        }
        ids.add(tool.id);
      }
    }
    // A clean reasoning-only response remains observable, but a wrapper cannot invent its missing content.
    if (!this.tools.size && !this.hasText) this.trace.error = new AiError('empty');
    this.trace.complete = true;
    this.trace.clock.first('upstreamCompleteMs');
  }
}
export async function normalizeUpstream(response: Response, protocol: Protocol, stream: boolean, signal: AbortSignal, trace: UpstreamTrace, expectedContentTool?: string | null,
  requiredTextFields?: readonly string[], onLiteraryPreview?: LiteraryProgress, waitForStreamEnd = requiredTextFields !== undefined,
  onUnverifiedTool?: (read: () => string) => void, secrets: readonly string[] = [], restoreTool = false, captureInterruptedStory = false) {
  trace.status = response.status;
  trace.contentType = safeMime(response.headers);
  trace.requestedStream = stream;
  const quietTail = waitForStreamEnd && requiredTextFields !== undefined && isOpenAiCompatible(protocol);
  const frames = new UpstreamFrames(protocol, trace, expectedContentTool, 'content', [], requiredTextFields,
    waitForStreamEnd || requiredTextFields !== undefined, undefined, secrets);
  if (!response.body) throw new AiError('stream_interrupted', undefined, { fieldPath: 'tavern.upstream.missing_body' });
  const stopped = new AbortController();
  const reading = AbortSignal.any([signal, stopped.signal]);
  const counted = await identifyBody(response.body, reading, trace);
  if (trace.normalized === 'json') {
    const payload = await new Response(counted).arrayBuffer();
    let source: string;
    try { source = new TextDecoder('utf-8', { fatal: true }).decode(payload); }
    catch { throw new AiError('invalid_json', undefined, { fieldPath: 'tavern.upstream.utf8' }); }
    const data = parse(source);
    trace.boundary = 'json';
    const json = frames.project(data, false);
    frames.finish(false);
    if (!requiredTextFields) return Response.json(json);
    const message = frames.literaryMessage(restoreTool);
    return Response.json({ ...json, choices: [{ index: 0,
      message: { role: 'assistant', reasoning_content: record(json.choices[0].message).reasoning_content, ...message },
      finish_reason: outputLimit(trace.finish) ? 'length' : message.tool_calls ? 'tool_calls' : 'stop',
    }] });
  }
  frames.observeTheaterPlain(trace.onTheaterPlain);
  if (requiredTextFields) trace.readInterruptedToolText = () => frames.interruptedTool()?.text;
  let tailDeadline: number | undefined;
  const readTailDeadline = () => tailDeadline;
  const iterator = readSse(counted, reading, { tailDeadline: readTailDeadline,
    onBytes: () => { if (quietTail && tailDeadline !== undefined) tailDeadline = performance.now() + LITERARY_FINISH_QUIET_MS; },
    onTail: incomplete => {
      if (quietTail) trace.boundary = 'quiet_after_finish';
      else if (!incomplete) trace.boundary = 'finish_reason';
    }, utf8: 'tavern.upstream.utf8', tail: 'tavern.upstream.sse_tail', onComment: () => { trace.clock.marks.comments++; } });
  const encoder = new TextEncoder();
  const done = encoder.encode('data: [DONE]\n\n');
  let downstreamCancelled = false;
  let storyText = captureInterruptedStory ? '' : undefined;
  const preview = requiredTextFields && onLiteraryPreview ? new LiteraryPreview('content', onLiteraryPreview) : undefined;
  return new Response(new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await iterator.next();
        if (reading.aborted) throw new AiError('cancelled');
        if (next.done) {
          trace.boundary ??= 'eof';
        } else {
          trace.clock.frame();
          if (next.value.event === 'error') frames.rejectEvent(next.value.data);
          if (isOpenAiCompatible(protocol) && next.value.data === '[DONE]') {
            frames.boundary = true;
            trace.boundary = 'done';
          } else {
            let payload: unknown;
            try { payload = parse(next.value.data); }
            catch (error) {
              // readSse may flush an unterminated data line at EOF. Invalid JSON
              // there is a cut response, unlike a malformed framed event.
              if (waitForStreamEnd && trace.readerEof)
                throw new AiError('stream_interrupted', undefined, { fieldPath: 'tavern.upstream.sse_tail' });
              throw error;
            }
            const frame = frames.project(payload, true, quietTail);
            if (storyText !== undefined) {
              const delta = record(frame.choices[0].delta);
              const content = typeof delta.content === 'string' ? delta.content : '';
              // Never recover the companion prose of an unverified tool call,
              // nor use a size-limited prefix as the formal result.
              storyText = delta.tool_calls || storyText.length + content.length > 8_000_000
                ? undefined : storyText + content;
            }
            if (onUnverifiedTool && frames.pendingArguments() !== undefined)
              onUnverifiedTool(() => trace.complete ? '' : observedToolString(frames.pendingArguments() ?? '', 'content'));
            if (preview) frames.previewLiteraryDelivery(preview);
            if (!trace.clock.tailStarted && isOpenAiCompatible(protocol) &&
                (normalTextFinish(trace.finish) || trace.finish === 'tool_calls')) {
              tailDeadline = performance.now() + (quietTail ? LITERARY_FINISH_QUIET_MS : FINISH_TAIL_MS);
              trace.clock.beginTail(quietTail ? readTailDeadline : undefined);
            }
            const output = requiredTextFields ? { ...frame, choices: [{ index: 0,
              delta: { reasoning_content: record(frame.choices[0].delta).reasoning_content }, finish_reason: null }] } : frame;
            controller.enqueue(encoder.encode('data: ' + JSON.stringify(output) + '\n\n'));
            // Anthropic can leave the HTTP body open after its terminal message_stop.
            if (!frames.boundary) return;
          }
        }
        frames.finish(true);
        await iterator.return(undefined);
        if (!downstreamCancelled) {
          if (requiredTextFields) {
            const { content, ...tool } = frames.literaryMessage(restoreTool);
            // Send proven leading padding as a separate event, as it arrived upstream.
            if (content && tool.tool_calls) controller.enqueue(encoder.encode('data: ' + JSON.stringify({
              choices: [{ index: 0, delta: { content }, finish_reason: null }],
            }) + '\n\n'));
            const delta = tool.tool_calls ? tool : { content };
            controller.enqueue(encoder.encode('data: ' + JSON.stringify({ choices: [{ index: 0, delta,
              finish_reason: outputLimit(trace.finish) ? 'length' : tool.tool_calls ? 'tool_calls' : 'stop' }] }) + '\n\n'));
          }
          controller.enqueue(done);
          controller.close();
        }
      } catch (error) {
        trace.error = error instanceof AiError ? error : new AiError('stream_interrupted');
        if (trace.readerEof) trace.boundary ??= 'eof';
        if (!reading.aborted && storyText && trace.error.code === 'stream_interrupted' &&
          (trace.readError || trace.error.details?.fieldPath === 'tavern.upstream.missing_finish') &&
          (!trace.rawFinish || normalTextFinish(trace.rawFinish))) trace.interruptedStoryText = storyText;
        if (trace.error.code === 'stream_interrupted' && trace.error.details?.fieldPath !== 'tavern.upstream.finish_reason' &&
          (trace.boundary === 'quiet_after_finish' || trace.boundary === 'eof'))
          trace.interruptedToolText ??= frames.interruptedTool(trace.boundary === 'quiet_after_finish')?.text;
        await iterator.return(undefined);
        if (!downstreamCancelled) {
          // A wrapper may read this event, but cannot turn its upstream failure into a candidate.
          controller.enqueue(encoder.encode('event: error\ndata: ' + JSON.stringify({ error: { code: safeAiError(trace.error).code } }) + '\n\n'));
          controller.close();
        }
      }
    },
    async cancel() {
      downstreamCancelled = true;
      if (!signal.aborted && waitForStreamEnd && !trace.complete)
        trace.error ??= new AiError('stream_interrupted', undefined, { fieldPath: 'tavern.upstream.incomplete' });
      stopped.abort();
      await iterator.return(undefined);
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
}
