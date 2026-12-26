import { z } from 'zod';
import type { ToolCall } from './taskTypes';

// Applies to one textual envelope, never to the number of rounds in a task.
const maxLength = 128 * 1024;
const maxCalls = 128;
const maxParameters = 128;
const maxDepth = 32;
const name = z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,127}$/);
const args = z.record(z.string(), z.unknown());
const jsonCalls = z.strictObject({
  kind: z.literal('calls'),
  calls: z.array(z.strictObject({ id: z.string().min(1).max(256), name, args })).min(1).max(maxCalls),
});
const hermes = z.strictObject({ name, arguments: args });

export class ToolProtocolError extends Error {
  readonly code = 'tool_protocol';
  constructor(readonly correctable = true) {
    super('助手返回的工具指令格式异常，未执行这批指令。请核对已有回执，可切换工具协议或检查渠道的工具调用支持后再试。');
  }
}

function invalid(): never { throw new ToolProtocolError(); }

// JSON.parse alone silently replaces repeated keys. Inspect structural tokens before
// parsing, decoding key escapes so e.g. "name" and "\u006eame" cannot alias.
export function toolJson(source: string): unknown {
  if (source.length > maxLength) invalid();
  const stack: Set<string>[] = [];
  try {
    for (let i = 0; i < source.length; i++) {
      const c = source[i];
      if (c === '{' || c === '[') {
        if (stack.push(new Set()) > maxDepth) invalid();
      } else if (c === '}' || c === ']') stack.pop();
      else if (c === '"') {
        const start = i;
        while (++i < source.length && source[i] !== '"') if (source[i] === '\\') i++;
        let end = i + 1;
        while (end < source.length && /\s/u.test(source[end])) end++;
        if (source[end] === ':') {
          const key: string = JSON.parse(source.slice(start, i + 1));
          const keys = stack.at(-1);
          if (!keys || keys.has(key) || key === '__proto__') invalid();
          keys.add(key);
        }
      }
    }
    return JSON.parse(source, (_, value) => typeof value === 'number' && !Number.isFinite(value) ? invalid() : value);
  } catch { return invalid(); }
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
  function body(close: string) {
    const end = text.indexOf(close, cursor);
    if (end < 0) return invalid();
    const value = text.slice(cursor, end);
    cursor = end + close.length;
    return value;
  }
  function append(tool: string, args: Record<string, unknown>) {
    if (calls.length >= maxCalls || Object.keys(args).length > maxParameters) invalid();
    calls.push({ name: tool, args, id: 'call_' + calls.length });
    whitespace();
  }

  if (text.startsWith('<tool_call>')) {
    while (take(/<tool_call>/uy)) {
      const item = hermes.safeParse(toolJson(body('</tool_call>')));
      if (!item.success) return invalid();
      append(item.data.name, item.data.arguments);
    }
  } else {
    const root = take(/<([|｜]DSML[|｜])(calls|function_calls|tool_calls)\s*>/uy);
    if (!root) return invalid();
    const prefix = root[1];
    whitespace();
    for (;;) {
      const invoke = take(/<([|｜]DSML[|｜])invoke\s+name\s*=\s*(["'])([\w-]+)\2\s*(\/?)>/uy);
      if (!invoke) break;
      if (invoke[1] !== prefix || !name.safeParse(invoke[3]).success) invalid();
      const params: Record<string, unknown> = Object.create(null);
      if (!invoke[4]) {
        whitespace();
        const close = '</' + prefix + 'invoke>';
        if (text[cursor] === '{') {
          const value = args.safeParse(toolJson(body(close)));
          if (!value.success) return invalid();
          append(invoke[3], value.data);
          continue;
        }
        let count = 0;
        for (;;) {
          const param = take(/<([|｜]DSML[|｜])parameter\s+/uy);
          if (!param) break;
          if (param[1] !== prefix || ++count > maxParameters) invalid();
          const attr = /(name|string)\s*=\s*(["'])([\w-]+)\2/uy;
          const a = take(attr);
          if (!a || !take(/\s+/uy)) return invalid();
          const b = take(attr);
          if (!b || a[1] === b[1] || !take(/\s*>/uy)) return invalid();
          const [key, type] = a[1] === 'name' ? [a[3], b[3]] : [b[3], a[3]];
          if (!name.safeParse(key).success || key === '__proto__' || Object.hasOwn(params, key)) invalid();
          const raw = decode(body('</' + prefix + 'parameter>'));
          if (type === 'true') params[key] = raw;
          else if (type === 'false') {
            const value = toolJson(raw);
            if (typeof value === 'string') invalid();
            params[key] = value;
          } else invalid();
          whitespace();
        }
        if (!text.startsWith(close, cursor)) invalid();
        cursor += close.length;
      }
      append(invoke[3], params);
    }
    if (text.slice(cursor) !== '</' + prefix + root[2] + '>') return invalid();
    cursor = text.length;
  }
  if (!calls.length || cursor !== text.length) return invalid();
  return calls;
}

// Detection is deliberately broader than execution. Only the anchored, complete
// grammar above can produce calls. Do not infer tools from ordinary JSON fields.
const marker = /^<\/?(?:[|｜](?:dsml|tool|ds(?:m)?$)|tool_calls?\b|function_calls?\b|invoke\b|function=)/iu;
const jsonMarker = /^(?:\[\s*)?\{\s*"(?:kind"\s*:\s*"calls(?:"|$)|type"\s*:\s*"(?:tool_use|function_call)"|(?:tool_calls?|function_call)"\s*:|calls"\s*:\s*\[)/u;
function looksLikeCallObject(text: string) {
  return jsonMarker.test(text) || /^(?:\[\s*)?\{\s*"(?:name|arguments)"\s*:/u.test(text) &&
    /"arguments"\s*:/u.test(text) && /"name"\s*:/u.test(text);
}
export function toolLike(text: string) {
  const start = text.trimStart();
  return marker.test(start) || looksLikeCallObject(start);
}

// Embedded raw tool blocks are a protocol error, never a second source of
// commands. Leave quotations and Markdown examples to the ordinary renderer.
function mixedMarkup(text: string) {
  if (!text.includes('<')) return false;
  let fence = '';
  for (const line of text.split('\n')) {
    const part = line.trimStart();
    if (fence) {
      if (part.startsWith(fence)) fence = '';
      continue;
    }
    if (part.startsWith('```') || part.startsWith('~~~')) {
      fence = part.slice(0, 3);
      continue;
    }
    if (part.startsWith('>') || /^(?: {4}|\t)/u.test(line)) continue;
    for (let pos = part.indexOf('<'); pos >= 0; pos = part.indexOf('<', pos + 1)) {
      if (!marker.test(part.slice(pos))) continue;
      if (pos && /[`"'“‘「『«]/u.test(part[pos - 1])) break;
      return true;
    }
  }
  return false;
}

// Keep at most one partial tag prefix between deltas. No parsing or dispatch
// takes place before the transport has confirmed completion of the whole reply.
const prefixes = ['<|', '<｜', '<tool_', '<function_', '<function=', '<invoke', '</|', '</｜', '</tool_', '</function_', '</invoke'];
export function streamingText() {
  let pending = '';
  let leading = true;
  let blocked = false;
  return (delta: string) => {
    if (blocked) return false;
    const text = pending + delta;
    pending = '';
    if (leading) {
      const start = text.trimStart();
      if (!start || start.trimEnd() === '[') {
        pending = start.trimEnd();
        return false;
      }
      leading = false;
      blocked = /^\[?\s*\{/u.test(start);
    }
    for (let pos = text.indexOf('<'); pos >= 0 && !blocked; pos = text.indexOf('<', pos + 1)) {
      const tag = text.slice(pos, pos + 12).toLowerCase();
      if (prefixes.some(token => token.startsWith(tag))) pending = tag;
      if (prefixes.some(token => tag.startsWith(token))) blocked = true;
    }
    return !blocked && !pending;
  };
}

export function textCalls(raw: string): ToolCall[] | undefined {
  // Markdown indented code can be a complete, otherwise executable envelope.
  // Test its first nonblank line before removing framing whitespace.
  if (/^(?:[ \t]*\r?\n)*(?: {4}| {0,3}\t)/u.test(raw)) return;
  const text = raw.trim();
  if (/^[`"'“‘「『«]/u.test(text)) return;
  if (marker.test(text)) {
    if (text.length > maxLength) return invalid();
    return tagged(text);
  }
  if (text.startsWith('{') && (jsonMarker.test(text) || /"kind"\s*:\s*"calls"/u.test(text))) {
    const parsed = jsonCalls.safeParse(toolJson(text));
    if (!parsed.success || new Set(parsed.data.calls.map(call => call.id)).size !== parsed.data.calls.length) return invalid();
    return parsed.data.calls;
  }
  if (looksLikeCallObject(text)) return invalid();
  if (mixedMarkup(raw)) throw new ToolProtocolError(false);
}
