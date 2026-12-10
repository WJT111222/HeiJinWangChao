export interface JsonRepairOptions {
  secrets?: readonly string[];
  finishReason?: string;
  outputLimited?: boolean;
  onRepaired?: () => void;
}

export function allowsJsonRepair(options?: JsonRepairOptions) {
  return !options?.outputLimited &&
    !['length', 'output_limit', 'max_tokens'].includes(options?.finishReason?.toLowerCase() ?? '');
}

const space = /[ \t\r\n]*/y;
const scalar = /(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/y;
const escape = /(?:["\\/bfnrt]|u[0-9a-fA-F]{4})/y;
const quotedToken = /(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/y;

function trivia(text: string, start: number): number {
  let index = start;
  for (;;) {
    space.lastIndex = index;
    index += space.exec(text)![0].length;
    if (text.startsWith('//', index)) {
      index += 2;
      while (index < text.length && text[index] !== '\r' && text[index] !== '\n') index++;
    } else if (text.startsWith('/*', index)) {
      const end = text.indexOf('*/', index + 2);
      if (end < 0) return -1;
      index = end + 2;
    } else return index;
  }
}

const isQuote = (char: string) => char === '"' || char === "'";
const isValueStart = (char: string) => isQuote(char) || /^[{[tfn\d-]$/u.test(char ?? '');

function startsKey(text: string, index: number) {
  quotedToken.lastIndex = index;
  return quotedToken.test(text) && text[trivia(text, quotedToken.lastIndex)] === ':';
}

/** An escaped quote cannot start a sibling. A guessed closing quote might. */
function containsContainerBoundary(text: string, start: number, closingQuote: number) {
  for (let index = start; index < closingQuote; index++) {
    const char = text[index];
    const afterClose = char === '}' || char === ']';
    if (!afterClose && char !== ',') continue;
    const separator = afterClose ? trivia(text, index + 1) : index;
    const comma = text[separator] === ',';
    const next = comma ? trivia(text, separator + 1) : separator;
    if (next < 0 || next > closingQuote) continue;
    const opener = text[next];
    if (afterClose && comma && isQuote(opener)) return true;
    if (opener !== '{' && opener !== '[') continue;
    const first = trivia(text, next + 1);
    if (first < 0 || first > closingQuote) continue;
    const token = text[first];
    if (opener === '{' ? token === '}' || isQuote(token) : token === ']' || isValueStart(token)) return true;
  }
  return false;
}

/** Rewrite only admitted syntax. Every value, separator and closing delimiter
 * must come from the input. JSON.parse still owns the resulting value. */
export function repairJsonSpan(text: string, start: number, rootStringEnds?: (end: number) => boolean) {
  let index = start, depth = 0;
  const output: string[] = [];
  const stack: { close: '}' | ']'; state: 'first' | 'next' | 'colon' | 'value' | 'after' }[] = [];

  function readString(closesAt: (end: number) => boolean) {
    const quote = text[index++];
    const contentStart = index;
    output.push('"');
    let from = index, innerQuote = false, repairedDelimiter = false;
    while (index < text.length) {
      const char = text[index++];
      if (char === '\\') {
        if (quote === "'" && text[index] === "'") {
          output.push(text.slice(from, index - 1));
          from = index++;
        } else {
          escape.lastIndex = index;
          if (!escape.test(text)) return false;
          index = escape.lastIndex;
        }
      } else if (char === quote && !innerQuote && closesAt(index)) {
        if (repairedDelimiter && containsContainerBoundary(text, contentStart, index - 1)) return false;
        output.push(text.slice(from, index - 1), '"');
        return true;
      } else if (char === '"' || char === quote || char.charCodeAt(0) < 32) {
        if (char === quote) {
          // A bare key may belong to a later field or command, even without a comma.
          if (startsKey(text, index - 1)) return false;
          repairedDelimiter = true;
          // Keep both ends of an embedded English quotation.
          if (quote === '"') innerQuote = !innerQuote;
        }
        output.push(text.slice(from, index - 1), JSON.stringify(char).slice(1, -1));
        from = index;
      }
    }
    return false;
  }

  function readValue(parent?: (typeof stack)[number]) {
    const char = text[index];
    if (char === '{' || char === '[') {
      output.push(char);
      index++;
      stack.push({ close: char === '{' ? '}' : ']', state: 'first' });
      depth = Math.max(depth, stack.length);
      return true;
    }
    if (isQuote(char)) {
      return readString(end => {
        const next = trivia(text, end);
        if (!parent) return rootStringEnds?.(end) ?? next === text.length;
        return text[next] === parent.close || text[next] === ',';
      });
    }
    scalar.lastIndex = index;
    const token = scalar.exec(text);
    if (!token) return false;
    output.push(token[0]);
    index = scalar.lastIndex;
    return true;
  }

  index = trivia(text, index);
  if (index < 0 || !readValue()) return;
  while (stack.length) {
    index = trivia(text, index);
    if (index < 0 || index >= text.length) return;
    const frame = stack[stack.length - 1];
    const char = text[index];
    if (char === frame.close && ['first', 'next', 'after'].includes(frame.state)) {
      if (frame.state === 'next') output.pop(); // The only material emitted since the trailing comma.
      output.push(char);
      stack.pop();
      index++;
    } else if (frame.state === 'after') {
      if (char !== ',') return;
      output.push(char);
      frame.state = 'next';
      index++;
    } else if (frame.state === 'colon') {
      if (char !== ':') return;
      output.push(char);
      frame.state = 'value';
      index++;
    } else if (frame.close === '}' && frame.state !== 'value') {
      if (!isQuote(char) || !readString(end => text[trivia(text, end)] === ':')) return;
      frame.state = 'colon';
    } else {
      frame.state = 'after';
      if (!readValue(frame)) return;
    }
  }
  const repaired = output.join('');
  try { return { value: JSON.parse(repaired) as unknown, end: index, depth }; }
  catch { return; }
}

export function repairCompleteJson(text: string) {
  const span = repairJsonSpan(text, 0);
  if (span && trivia(text, span.end) === text.length) return span;
}

export function* repairedJsonSpans(text: string) {
  const openers = /[[{]/gu;
  for (let match = openers.exec(text); match; match = openers.exec(text)) {
    const start = match.index;
    // Ignore bracketed prose before a candidate, but never extract a nested
    // object from a structured candidate whose original tail cannot be read.
    const next = trivia(text, start + 1);
    const char = text[next];
    if (next < 0 || next === text.length) return;
    if (match[0] === '{' ? char !== '}' && !isQuote(char) : char !== ']' && !isValueStart(char)) continue;
    const span = repairJsonSpan(text, start);
    if (!span) return;
    yield { value: span.value as object, start, end: span.end };
    // Resume after the entire candidate, including brackets in its strings.
    openers.lastIndex = span.end;
  }
}
