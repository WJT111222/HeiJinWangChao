// Detect protocol-shaped replies without extracting executable substrings.
// This classifier is also used for native shadow text and tool-free analysis.
export const maxJsonDepth = 32;
const tags = ['dsml', 'tool_call', 'tool_calls', 'tool_use', 'function_call', 'function_calls', 'invoke', 'function='];
const markedTags = [...tags, 'parameter'];
function tagStart(text: string, streaming = false) {
  const prefix = /^[<＜]\s*\/?\s*([|｜‖∣ǀ︱¦│┃\s]*)/u.exec(text)!;
  const token = text.slice(prefix[0].length, prefix[0].length + 16).toLowerCase();
  const bars = prefix[1].trim();
  const names = bars ? markedTags : tags;
  // An XML name can continue in the next delta, e.g. <invoke + r>.
  if (!bars && streaming && names.includes(token)) return 'partial';
  if (bars && /^(?:tool|d)/u.test(token) || names.some(t => token.startsWith(t) &&
    (t === 'function=' || !/^[\w.:-]/u.test(token.slice(t.length))))) return 'tag';
  if (names.some(t => t.startsWith(token))) return 'partial';
}

function jsonOpening(c: string, next: string) {
  return c === '[' ? next === '{' : next === '"' || next === "'";
}

function skipSpace(text: string, i: number) {
  while (i < text.length && /\s/u.test(text[i])) i++;
  return i;
}

function bareArrayCall(keys: Set<string>) {
  return keys.has('arrayToolName') && keys.has('args') && !keys.has('extraField');
}

// Track sibling keys, never match a word in a JSON value or combine unrelated
// objects. Leave validation (including duplicates, names and depth) to the parser.
function jsonSpan(text: string, start: number) {
  const fields: Set<string>[] = [];
  let child = '';
  let depth = 0, tool = false, envelope = false, extra = false, i = start;
  for (; i < text.length; i++) {
    const c = text[i];
    if (c === '{' || c === '[') {
      if (++depth <= maxJsonDepth) {
        const keys = new Set<string>();
        if (child) keys.add(child);
        if (fields.at(-1)?.has('wrapperArray')) keys.add('wrapped');
        fields.push(keys);
      }
      child = '';
    } else if (c === '}' || c === ']') {
      // Generic labels such as name, arguments, type and function also
      // occur in ordinary data. Check the completed sibling shape.
      const keys = depth <= maxJsonDepth ? fields.pop() : undefined;
      if (keys?.has('name')) {
        if (keys.has('callee')) fields.at(-1)?.add('namedFunction');
        if (keys.has('arguments') && !keys.has('data') || keys.has('toolType') ||
          keys.has('args') && keys.has('id') || bareArrayCall(keys) || keys.has('wrapped')) tool = true;
      }
      if (keys?.has('namedFunction') && (keys.has('id') && keys.has('type') || keys.has('wrapped'))) tool = true;
      depth--;
      if (!depth) { i++; break; }
    } else if (c === '"' || c === "'") {
      const from = i;
      while (++i < text.length && text[i] !== c) if (text[i] === '\\') i++;
      if (i >= text.length) continue;
      const colon = skipSpace(text, i + 1);
      if (text[colon] !== ':') continue;
      let key = text.slice(from + 1, i);
      if (c === '"' && key.includes('\\') && key.length <= 96) {
        try { key = JSON.parse(text.slice(from, i + 1)); }
        catch { continue; }
      }
      if (depth === 1 && key !== 'kind' && key !== 'calls') extra = true;
      const value = text.slice(skipSpace(text, colon + 1));
      if (key === 'kind' && /^["']calls(?:["']|$)/u.test(value)) {
        tool = true;
        if (depth === 1 && c === '"') envelope = true;
      }
      if (depth > maxJsonDepth || tool) continue;
      const keys = fields[depth - 1];
      // Without an ID or wrapper, only classify a direct {name, args} array
      // entry with a snake_case tool name. Preserve ordinary records and nested data.
      if (depth === 2 && text[start] === '[') {
        if (key === 'name' && /^["'][a-z][a-z0-9]*(?:_[a-z0-9]+)+["']/u.test(value)) keys.add('arrayToolName');
        if (key !== 'name' && key !== 'args') keys.add('extraField');
      }
      if (key === 'type' && /^["'](?:tool_use|function_call)["']/u.test(value)) keys.add('toolType');
      if (['tool_call', 'tool_calls', 'tool_use', 'function_call', 'functionCall'].includes(key)) {
        if (!value) tool = true;
        if (value.startsWith('[')) child = 'wrapperArray';
        if (value.startsWith('{')) child = 'wrapped';
      }
      if (key === 'function' && value.startsWith('{')) child = 'callee';
      // A tool_calls delta may only contain function.arguments. Do not
      // require the name from a previous frame to detect this fragment.
      if (key === 'arguments' && (keys.has('wrapped') || keys.has('callee') && fields.at(-2)?.has('wrapped'))) tool = true;
      if (!['id', 'call_id', 'index', 'type', 'name', 'arguments', 'content', 'text'].includes(key)) keys.add('data');
      if (key === 'id' || key === 'calls' && value.startsWith('[') ||
        key === 'type' && /^["']function["']/u.test(value) ||
        key === 'name' && /^["'][\w-]+["']/u.test(value) ||
        key === 'arguments' && (!value || /^["']?\s*\{/u.test(value)) ||
        key === 'args' && value.startsWith('{') && (fields[depth - 3]?.has('calls') || text[start] === '[')) keys.add(key);
    }
  }
  // A visibly truncated call never reaches its closing brace.
  if (fields.some(keys => keys.has('wrapperArray') || keys.has('wrapped') || keys.has('toolType') ||
    keys.has('name') && keys.has('arguments') || bareArrayCall(keys))) tool = true;
  return { end: i, tool, envelope: envelope && !extra };
}

const quotes: Record<string, string> = { '“': '”', '‘': '’', '「': '」', '『': '』', '«': '»', '"': '"', "'": "'" };

// Only explicit display contexts exempt examples. A quote or a code block
// earlier in the answer must not hide a separate raw tool block later on.
export function toolSurface(raw: string) {
  if (!/[<＜{]/u.test(raw)) return;
  const first = skipSpace(raw, 0);
  let fence = '';
  for (let i = 0; i < raw.length; i++) {
    if (!i || raw[i - 1] === '\n') {
      const start = /^[ \t]*/u.exec(raw.slice(i))![0];
      const line = raw.slice(i + start.length);
      const mark = /^(?:`{3,}|~{3,})/u.exec(line)?.[0];
      if (fence || mark || line.startsWith('>') || start.includes('\t') || start.length >= 4) {
        if (mark && !fence) fence = mark;
        else if (mark && mark.startsWith(fence)) fence = '';
        const end = raw.indexOf('\n', i);
        if (end < 0) break;
        i = end;
        continue;
      }
    }
    const c = raw[i];
    if (c === '`' || quotes[c]) {
      const close = quotes[c] ?? /^`+/u.exec(raw.slice(i))![0];
      const end = raw.indexOf(close, i + (c === '`' ? close.length : 1));
      if (end >= 0) i = end + close.length - 1;
      continue;
    }
    if (c !== '<' && c !== '＜' && c !== '{' && c !== '[') continue;
    const label = raw.slice(Math.max(0, i - 64), i).replace(/(\*{1,3}|_{1,3})([^*_\n]+)\1/gu, '$2');
    const example = /(?:示例|举例|例如|比如|样例|格式如下|example)\s*[：:]?\s*$/iu.test(label);
    if (c === '<' || c === '＜') {
      if (tagStart(raw.slice(i)) !== 'tag') continue;
      if (!example) return i === first ? 'tag' : 'mixed';
      const root = /^<((?:\|{1,2}|｜{1,2})DSML(?:\|{1,2}|｜{1,2})(?:calls|function_calls|tool_calls)|tool_call)>/u.exec(raw.slice(i));
      if (root) {
        const closing = '</' + root[1] + '>';
        const end = raw.indexOf(closing, i);
        if (end >= 0) i = end + closing.length - 1;
      }
    } else {
      const next = raw[skipSpace(raw, i + 1)];
      if (!jsonOpening(c, next)) continue;
      const { end, tool, envelope } = jsonSpan(raw, i);
      if (tool && !example) return envelope && i === first && skipSpace(raw, end) >= raw.length ? 'json' : 'mixed';
      i = end - 1;
    }
  }
}

export function toolLike(raw: string) { return !!toolSurface(raw); }

// Hold a potential opening even after ordinary prose. Once an object starts,
// only the complete reply can distinguish data or examples from a tool call.
export function streamingText() {
  let pending = '', blocked = false;
  return (delta: string) => {
    if (blocked) return false;
    const text = pending + delta;
    pending = '';
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '<' || c === '＜') {
        const tag = tagStart(text.slice(i), true);
        if (tag === 'tag') blocked = true;
        if (tag === 'partial') pending = text.slice(i);
      } else if (c === '{' || c === '[') {
        const next = text[skipSpace(text, i + 1)];
        if (!next) pending = c;
        else if (jsonOpening(c, next)) blocked = true;
      }
      if (pending.length > 32) { blocked = true; pending = ''; }
      if (blocked || pending) return false;
    }
    return !!text.trim();
  };
}
