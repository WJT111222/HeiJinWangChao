// Yield complete JSON objects and arrays from model prose or a Markdown fence.
// Delimiters inside JSON strings are data. The caller keeps the original reply.
export function* embeddedJson(text: string): Generator<object> {
  const closing: string[] = [];
  let start = 0;
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '[' || char === '{') {
      if (!closing.length) start = index;
      closing.push(char === '[' ? ']' : '}');
    } else if (closing.length) {
      if (char === '"') quoted = true;
      else if (char === ']' || char === '}') {
        if (closing.pop() !== char) closing.length = 0;
        else if (!closing.length) {
          let json: object;
          try { json = JSON.parse(text.slice(start, index + 1)); }
          catch { continue; } // A bracketed part of the prose need not be JSON.
          yield json;
        }
      }
    }
  }
}
