import isEqual from 'lodash/isEqual';
import { array, record } from '../../services/ai/protocols';
import { AiError } from '../../services/ai/errors';
import { attachFailureDiagnostic } from '../../services/ai/failureDiagnostic';
import type { AiMessage } from '../../services/ai/protocols';
import type { RequestOptions } from '../../services/ai/client';
import type { RequestSnapshot } from '../../services/ai/snapshot';
import type { PlayerWorldbook } from '../../prompts/playerWorldbook';
import { tavernWire } from '../tavern/wire';
import { readLiteraryResponse } from './readLiteraryResponse';
import type { Sampling } from '../package';
import { originalRequestWire } from '../meowssiah219/wire';
import { originalWorldbook } from '../meowssiah219/worldbook';
import { insertPlayerWorldbook } from '../../prompts/playerWorldbook';
import { oracleRequestCache, type OracleRequestScope } from '../meowssiah219/cache';

// One private port per request. The host exposes no callable storage, DOM or network operations.
export class LiterarySession {
  private readonly frame = document.createElement('iframe');
  private readonly channel = new MessageChannel();
  private readonly id = crypto.randomUUID();
  private sequence = 0;
  private closed = false;
  private requiredFields?: readonly string[];
  private originalRequest?: Record<string, unknown>;
  private encodeOriginal: typeof originalRequestWire = originalRequestWire;
  private originalCache?: Record<string, unknown>;
  private originalSnapshot?: RequestSnapshot;
  private readonly vertexSignatures = new WeakMap<object, string>();
  private rejectPending?: (error: AiError) => void;

  constructor(
    private signal: AbortSignal,
    private profile: {
      title: string;
      path: string;
      tool: string;
      field: string;
      optionalTextFields?: readonly string[];
      result?: string;
      recoverDelivery?: boolean;
      useOriginalRequest?: boolean;
      originalRequestScope?: OracleRequestScope;
    },
    private sampling?: Sampling,
  ) {
    signal.throwIfAborted();
    const { frame, channel, id } = this;
    frame.hidden = true;
    frame.title = profile.title;
    frame.sandbox.add('allow-scripts');
    frame.src = profile.path + '#' + id;
    frame.addEventListener(
      'load',
      () => {
        // Opaque targets require "*". The WindowProxy and single-use port identify this frame.
        if (!this.closed) frame.contentWindow?.postMessage({ bind: id }, '*', [channel.port2]);
      },
      { once: true },
    );
    signal.addEventListener('abort', this.dispose, { once: true });
    window.addEventListener('pagehide', this.dispose, { once: true });
    document.body.append(frame);
  }
  private run(operation: 'prepare' | 'finish', input: unknown) {
    this.signal.throwIfAborted();
    if (this.closed || this.rejectPending || this.sequence !== (operation === 'prepare' ? 0 : 1))
      throw new AiError('invalid_output');
    const sequence = ++this.sequence;
    const port = this.channel.port1;
    return new Promise<unknown>((resolve, reject) => {
      this.rejectPending = reject;
      const fail = () => {
        const error = new AiError('invalid_output', undefined, { fieldPath: 'tavern.spreset.processor' });
        attachFailureDiagnostic(error, { phase: operation === 'prepare' ? 'request_build' : 'wrapper_restore' });
        reject(error);
        this.dispose();
      };
      port.onmessageerror = fail;
      port.onmessage = ({ data }) => {
        if (data?.session !== this.id || data.sequence !== sequence || !Object.hasOwn(data, 'result'))
          return fail();
        port.onmessage = port.onmessageerror = null;
        this.rejectPending = undefined;
        resolve(data.result);
      };
      try {
        port.postMessage({ session: this.id, sequence, operation, input });
      } catch {
        fail();
      }
    });
  }
  async wire(
    snapshot: RequestSnapshot,
    messages: readonly AiMessage[],
    stream: boolean,
    worldbook?: PlayerWorldbook,
  ) {
    const original = this.profile.useOriginalRequest === true;
    const slots = original && worldbook?.fit ? originalWorldbook(messages, worldbook) : undefined;
    const sourceMessages = slots?.source ?? (original ? insertPlayerWorldbook(messages, worldbook) : messages);
    const input = {
      ...this.sampling,
      messages: sourceMessages,
      stream,
      n: 1,
      chat_completion_source: 'custom',
      custom_prompt_post_processing: '',
    };
    const prepared = await this.run(
      'prepare',
      original ? { ...input, originalRequest: true, hostContext: { chatId: this.profile.originalRequestScope?.saveId,
        chatMetadata: this.profile.originalRequestScope ? oracleRequestCache.read(this.profile.originalRequestScope) : {} } }
        : this.profile.optionalTextFields?.includes('comment') ? { ...input, enableAuthorComment: true } : input,
    );
    if (original) {
      const result = record(prepared);
      this.originalRequest = record(result.request);
      this.originalSnapshot = snapshot;
      this.originalCache = record(result.cache);
      if (slots) {
        this.encodeOriginal = slots.wire;
        if (JSON.stringify(this.originalCache).includes(slots.id)) this.originalCache = undefined;
      }
      const wire = this.encodeOriginal(snapshot, this.originalRequest, stream, this.sampling);
      this.requiredFields = wire.requiredToolFields.get(this.profile.tool);
      return wire;
    }
    const { tools, tool_choice, ...unchanged } = record(prepared);
    const declarations = array(tools);
    // C2 grants one declaration only. An altered history, budget or provider setting is a failure.
    if (
      !isEqual(input, unchanged) ||
      tool_choice !== 'auto' ||
      declarations.length !== 1 ||
      record(record(declarations[0]).function).name !== this.profile.tool
    )
      throw new AiError('unsupported');
    const wire = tavernWire(snapshot, prepared, undefined, worldbook, this.sampling ? 'preset' : 'channel');
    if (this.profile.recoverDelivery) this.requiredFields = wire.requiredToolFields.get(this.profile.tool);
    return wire;
  }
  async read(response: Response, snapshot: RequestSnapshot, observer: RequestOptions, secrets: readonly string[] = []) {
    const { matchesDelivery, contextReasoning, ...upstream } = await readLiteraryResponse(
      response,
      snapshot.channel.protocol,
      this.signal,
      this.profile.tool,
      this.profile.field,
      { ...observer, onUnverifiedTool: observer.oracleStory ? observer.onUnverifiedTool : undefined },
      this.profile.optionalTextFields,
      observer.oracleStory ? observer.onLiteraryPreview : undefined,
      this.requiredFields,
      this.originalRequest ? 'context' : undefined,
      secrets,
      this.vertexSignatures,
    );
    if (this.originalRequest && upstream.call?.name === 'context')
      return { ...upstream, continuation: snapshot.channel.protocol === 'vertex' ? upstream.call : { ...upstream.call, contextReasoning } };
    const content = upstream.call && (record(upstream.call.args)[this.profile.field] as string | undefined);
    // Only the original frames can attest to padding before this completed call.
    let text = upstream.text;
    if (content && text && matchesDelivery?.(content, text)) text = '';
    const finished = await this.run('finish', { text, call: upstream.call });
    if (
      !finished ||
      typeof finished !== 'object' ||
      !('output' in finished) ||
      typeof finished.output !== 'string'
    )
      throw new AiError('invalid_output');
    const receipt = record(finished).receipt;
    if (
      upstream.call
        ? !isEqual(receipt, {
            id: upstream.call.id,
            bytes: new TextEncoder().encode(finished.output).length,
            ...(this.profile.result && { result: this.profile.result }),
          })
        : receipt !== null
    )
      throw new AiError('invalid_output');
    observer.onUnverifiedTool?.();
    if (content) {
      const original = this.profile.optionalTextFields?.some((key) =>
        Object.hasOwn(record(upstream.call?.args), key),
      )
        ? JSON.stringify(upstream.call?.args)
        : content;
      observer.onRawTextDelta?.(content);
      observer.onRawResponse?.({ text: original, order: 'events' });
    }
    if (this.originalRequest && this.profile.originalRequestScope && this.originalCache) {
      oracleRequestCache.write(this.profile.originalRequestScope, this.originalCache);
    }
    return { ...upstream, text: finished.output };
  }
  continueContext(call: { id: string; name: string; args: unknown; contextReasoning?: string }) {
    this.signal.throwIfAborted();
    if (!this.originalRequest || !this.originalSnapshot || call.name !== 'context')
      throw new AiError('unsupported');
    const request = structuredClone(this.originalRequest);
    const messages = array(request.messages);
    const reply = [...messages].reverse().map(record).find(message => message.role === 'tool' && message.name === 'context');
    const signature = this.vertexSignatures.get(call);
    this.vertexSignatures.delete(call);
    messages.push({ role: 'assistant', reasoning_content: call.contextReasoning, tool_calls: [{ id: call.id, type: 'function',
      ...(signature ? { signature } : {}),
      function: { name: call.name, arguments: JSON.stringify(call.args) } }] });
    messages.push({ role: 'tool', tool_call_id: call.id, name: call.name, content: reply?.content ?? '' });
    request.messages = messages;
    this.originalRequest = request;
    return this.encodeOriginal(this.originalSnapshot, request, request.stream === true, this.sampling);
  }
  readonly dispose = () => {
    if (this.closed) return;
    this.closed = true;
    this.signal.removeEventListener('abort', this.dispose);
    window.removeEventListener('pagehide', this.dispose);
    this.rejectPending?.(new AiError('cancelled'));
    this.rejectPending = undefined;
    this.channel.port1.onmessage = this.channel.port1.onmessageerror = null;
    this.channel.port1.close();
    this.channel.port2.close();
    this.frame.remove();
  };
}
