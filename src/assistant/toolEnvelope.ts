import { z } from 'zod';
import { canonicalJson } from '../domain/worldbook/canonical';
import type { ToolCall } from './taskTypes';
import { maxJsonDepth, toolSurface } from './toolSurface';
export { streamingText, toolLike } from './toolSurface';

// Applies to one textual envelope, never to the number of rounds in a task.
const maxLength = 128 * 1024;
const maxCalls = 128;
const maxParameters = 128;
const name = z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,127}$/);
const args = z.record(z.string(), z.unknown());
// A response can stop just after opening the array. This is a structural
// prefix, but an actual executable batch must still contain a call.
const jsonPrefix = z.strictObject({
  kind: z.literal('calls'),
  calls: z.array(z.strictObject({ id: z.string().min(1).max(256), name, args })).max(maxCalls),
});
const jsonCalls = jsonPrefix.extend({ calls: jsonPrefix.shape.calls.min(1) });
const hermes = z.strictObject({ name, arguments: args });

export class ToolProtocolError extends Error {
  readonly code = 'tool_protocol';
  constructor(readonly correctable = true) {
    super('助手返回的工具指令格式异常，未执行这批指令。请核对已有回执，可切换工具协议或检查渠道的工具调用支持后再试。');
  }
}

// A parse failure can occur before the reader reaches an embedded warning.
// Only request correction when the entire remaining input is accounted for.
function invalid(correctable = false): never { throw new ToolProtocolError(correctable); }

export function checkCallIds(calls: ToolCall[]) {
  if (new Set(calls.map(call => call.id)).size !== calls.length) invalid();
}

// JSON.parse alone silently replaces repeated keys. Inspect structural tokens before
// parsing, decoding key escapes so e.g. "name" and "\u006eame" cannot alias.
export function toolJson(source: string, envelope?: 'calls' | 'hermes' | 'parameter'): unknown {
  if (source.length > maxLength) invalid();
  const stack: { keys: Set<string>; close: string }[] = [];
  const token = /(?:true|false|null|[-+\d.eE,:\s]+)/uy;
  try {
    for (let i = 0; i < source.length; i++) {
      const c = source[i];
      if (c === '{' || c === '[') {
        if (stack.push({ keys: new Set(), close: c === '{' ? '}' : ']' }) > maxJsonDepth) invalid();
      } else if (c === '}' || c === ']') {
        if (stack.pop()?.close !== c) invalid();
      } else if (c === '"') {
        // A quoted fragment beside a call is still prose. Strings inside
        // argument values, including nested arrays, are data.
        if (envelope && (!stack.length || envelope === 'calls' && stack.length === 2))
          throw new ToolProtocolError(false);
        const start = i;
        while (++i < source.length && source[i] !== '"') if (source[i] === '\\') i++;
        let end = i + 1;
        while (end < source.length && /\s/u.test(source[end])) end++;
        if (source[end] === ':') {
          const key: string = JSON.parse(source.slice(start, i + 1));
          const keys = stack.at(-1)?.keys;
          if (!keys || keys.has(key) || key === '__proto__') invalid();
          keys.add(key);
        }
      } else {
        // Outside strings only JSON tokens belong to the envelope. A parser
        // error caused by embedded prose must not invite a second request.
        token.lastIndex = i;
        if (!token.test(source)) throw new ToolProtocolError(false);
        i = token.lastIndex - 1;
      }
    }
    // Prove a missing closing delimiter is the only damage. Never return a
    // reconstructed value or dispatch it. Unkeyed prose fails JSON.parse.
    if (envelope && stack.length) {
      const candidate = JSON.parse(source + stack.reverse().map(item => item.close).join(''));
      if (envelope === 'parameter') invalid(true); // Only unclosed objects or arrays reach here.
      if (envelope === 'hermes') invalid(hermes.safeParse(candidate).success);
      const parsed = jsonPrefix.safeParse(candidate);
      if (parsed.success) checkCallIds(parsed.data.calls);
      invalid(parsed.success);
    }
    return JSON.parse(source, (_, value) => typeof value === 'number' && !Number.isFinite(value) ? invalid() : value);
  } catch (error) {
    if (error instanceof ToolProtocolError) throw error;
    return invalid();
  }
}

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(text: string) {
  // No markup, DTD, user-defined entities or recursive expansion.
  if (text.includes('<')) invalid();
  return text.replace(/&(#x[\da-fA-F]+|#\d+|[A-Za-z]\w*);/gu, (_, key: string) => {
    if (Object.hasOwn(entities, key)) return entities[key];
    if (!key.startsWith('#')) return invalid();
    const code = key[1] === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    if (!code || code > 0x10ffff || code >= 0xd800 && code <= 0xdfff) return invalid();
    return String.fromCodePoint(code);
  });
}

// Read forward from the opening delimiter. No searching for executable regions
// and no normalization of player data, including full-width characters in values.
function tagged(text: string): ToolCall[] {
  let cursor = 0;
  const calls: ToolCall[] = [];
  function take(token: RegExp) {
    token.lastIndex = cursor;
    const match = token.exec(text);
    if (match) cursor = token.lastIndex;
    return match;
  }
  function whitespace() { take(/\s+/uy); }
  function body(close: string, parameterType?: string) {
    const end = text.indexOf(close, cursor);
    if (end < 0) {
      // Text parameters may contain prose. A typed parameter must account
      // for the entire JSON value before a missing end tag allows correction.
      const tail = text.slice(cursor);
      const mark = tail.indexOf('<');
      if (mark >= 0 && !close.startsWith(tail.slice(mark))) invalid();
      const source = mark < 0 ? tail : tail.slice(0, mark);
      if (parameterType === 'true') invalid(true);
      if (parameterType === 'false') {
        if (!source.trim()) invalid(true);
        return invalid(typeof toolJson(decode(source), 'parameter') !== 'string');
      }
      if (parameterType !== undefined) invalid();
      const value = toolJson(source);
      return invalid((close === '</tool_call>' ? hermes : args).safeParse(value).success);
    }
    const value = text.slice(cursor, end);
    cursor = end + close.length;
    return value;
  }
  function finish(close: string) {
    if (!text.startsWith(close, cursor)) {
      // A truncated closing tag is recoverable. Unexpected text before
      // that tag (including between two invocations) is mixed content.
      const tail = text.slice(cursor);
      throw new ToolProtocolError(close.startsWith(tail) || /^<\/[|｜]{1,2}DSML[|｜]{1,2}\w+>$/u.test(tail));
    }
    cursor += close.length;
  }
  function append(tool: string, args: Record<string, unknown>) {
    if (calls.length >= maxCalls || Object.keys(args).length > maxParameters) invalid();
    calls.push({ name: tool, args, id: 'call_' + calls.length });
    whitespace();
  }

  if (text.startsWith('<tool_call>')) {
    while (take(/<tool_call>/uy)) {
      const raw = body('</tool_call>');
      // A partial JSON prefix is only safe to correct in the last block.
      // Otherwise unread text may still follow the closing tag.
      const data = toolJson(raw, cursor === text.length ? 'hermes' : undefined);
      const item = hermes.safeParse(data);
      if (!item.success) return invalid();
      append(item.data.name, item.data.arguments);
    }
  } else {
    const root = take(/<(\|{1,2}|｜{1,2})DSML\1(calls|function_calls|tool_calls)(\s*)>/uy);
    if (!root) return invalid();
    // Match the original delimiter literally at every tag. Never replace bars
    // in the envelope, which could also rewrite player-supplied values.
    const prefix = root[1] + 'DSML' + root[1];
    function opening(tag: string) {
      const token = '<' + prefix + tag;
      if (!text.startsWith(token, cursor)) return false;
      cursor += token.length;
      if (!take(/\s+/uy)) invalid();
      return true;
    }
    whitespace();
    while (opening('invoke')) {
      const invoke = take(/name\s*=\s*(["'])([\w-]+)\1\s*(\/?)>/uy);
      if (!invoke || !name.safeParse(invoke[2]).success) return invalid();
      const params: Record<string, unknown> = Object.create(null);
      if (!invoke[3]) {
        whitespace();
        const close = '</' + prefix + 'invoke>';
        if (text[cursor] === '{') {
          const value = args.safeParse(toolJson(body(close)));
          if (!value.success) return invalid();
          append(invoke[2], value.data);
          continue;
        }
        let count = 0;
        while (opening('parameter')) {
          if (++count > maxParameters) invalid();
          const attr = /(name|string)\s*=\s*(["'])([\w-]+)\2/uy;
          const a = take(attr);
          if (!a || !take(/\s+/uy)) return invalid();
          const b = take(attr);
          if (!b || a[1] === b[1] || !take(/\s*>/uy)) return invalid();
          const [key, type] = a[1] === 'name' ? [a[3], b[3]] : [b[3], a[3]];
          if (!name.safeParse(key).success || key === '__proto__' || Object.hasOwn(params, key)) invalid();
          const raw = decode(body('</' + prefix + 'parameter>', type));
          if (type === 'true') params[key] = raw;
          else if (type === 'false') {
            const value = toolJson(raw);
            if (typeof value === 'string') invalid();
            params[key] = value;
          } else invalid();
          whitespace();
        }
        finish(close);
      }
      append(invoke[2], params);
    }
    finish('</' + prefix + root[2] + '>');
    // A space in the root is still invalid. Inspect the rest before
    // deciding whether this was entirely structural damage.
    if (root[3]) invalid(cursor === text.length);
  }
  if (cursor !== text.length) throw new ToolProtocolError(false);
  if (!calls.length) return invalid();
  return calls;
}

// Only a whole reply can be parsed. Detection never supplies a substring to execute.
export function textCalls(raw: string): ToolCall[] | undefined {
  const surface = toolSurface(raw);
  if (!surface) return;
  if (surface === 'mixed') throw new ToolProtocolError(false);
  const text = raw.trim();
  if (text.length > maxLength) return invalid();
  if (surface === 'tag') return tagged(text);
  const data = toolJson(text, 'calls');
  const parsed = jsonCalls.safeParse(data);
  if (!parsed.success) return invalid();
  checkCallIds(parsed.data.calls);
  return parsed.data.calls;
}

// A gateway may echo a complete tool envelope alongside native calls. Only
// validate that copy, never dispatch it or repair it into a second request.
export function checkNativeText(text: string, native: ToolCall[], isAction: (call: ToolCall) => boolean) {
  if (!text.trim()) return;
  try {
    const echo = textCalls(text);
    if (!echo) invalid();
    // Providers can assign different IDs and reorder object keys. Compare
    // only the operations, keeping array order and all argument values.
    const writes = (calls: ToolCall[]) => calls.filter(isAction).map(({ name, args }) => ({ name, args }));
    const original = writes(native), copy = writes(echo);
    if (original.length && copy.length && canonicalJson(original) !== canonicalJson(copy)) invalid();
  } catch (error) {
    if (!(error instanceof ToolProtocolError)) throw error;
    invalid();
  }
}
