// Parse only a prefix of the flat string-valued argument object. Never finish an
// incomplete escape, descend into another field or return a callable tool object.
export function observedToolString(raw: string, field: string): string {
  const source = raw.slice(0, 120_000);
  const open = /^\s*\{\s*/u.exec(source);
  if (!open) return '';
  // JSON string literals exclude unescaped U+0000–U+001F (RFC 8259).
  /* eslint-disable no-control-regex */
  const member = /\s*("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*")\s*:\s*"/uy;
  const value = /(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*/uy;
  /* eslint-enable no-control-regex */
  const next = /"\s*,/uy;
  let offset = open[0].length;
  while (offset < source.length) {
    member.lastIndex = offset;
    const key = member.exec(source);
    if (!key) break;
    value.lastIndex = member.lastIndex;
    const prefix = value.exec(source)![0];
    if (JSON.parse(key[1]) === field)
      return (JSON.parse('"' + prefix + '"') as string).replace(/[\uD800-\uDBFF]$/u, '');
    next.lastIndex = value.lastIndex;
    if (!next.exec(source)) break;
    offset = next.lastIndex;
  }
  return '';
}

/** Verify the prefix of a flat, string-valued delivery. Return text only for
 * the interrupted draft. The original arguments still need full validation. */
export function recoverableToolText(raw: string, field: string, optionalFields: readonly string[], allowComplete = false) {
  const fields = [field, ...optionalFields];
  const seen = new Set<string>();
  let at = 0;
  let text = '';
  const whitespace = /[ \t\r\n]*/y;
  const skip = () => { whitespace.lastIndex = at; at += whitespace.exec(raw)![0].length; };
  const readString = () => {
    if (raw[at++] !== '"') return;
    const start = at;
    const result = (end: number, closed = false) => ({
      value: JSON.parse('"' + raw.slice(start, end) + '"') as string, closed,
    });
    while (at < raw.length) {
      const index = at++;
      const char = raw[index];
      if (char === '"') return result(index, true);
      if (char.charCodeAt(0) < 32) return;
      if (char !== '\\') continue;
      if (at === raw.length) return result(index);
      const escape = raw[at++];
      if (escape === 'u') {
        const hex = raw.slice(at, at + 4);
        if (!/^[\da-f]{0,4}$/iu.test(hex)) return;
        if (hex.length < 4) { at = raw.length; return result(index); }
        at += 4;
      } else if (!'"\\/bfnrt'.includes(escape)) return;
    }
    return result(at);
  };

  skip();
  if (raw[at++] !== '{') return;
  for (;;) {
    skip();
    const available = fields.filter(name => !seen.has(name));
    if (at === raw.length) return { text };
    const key = readString();
    if (!key) return;
    if (!key.closed) return available.some(name => name.startsWith(key.value)) ? { text } : undefined;
    if (!available.includes(key.value)) return;
    seen.add(key.value);
    skip();
    if (at === raw.length) return { text };
    if (raw[at++] !== ':') return;
    skip();
    if (at === raw.length) return { text };
    const value = readString();
    if (!value) return;
    if (key.value === field) text = value.value.replace(/[\uD800-\uDBFF]$/u, '');
    if (!value.closed) return { text };
    skip();
    if (at === raw.length) return { text };
    const delimiter = raw[at++];
    if (delimiter === '}') {
      skip();
      return allowComplete && at === raw.length && seen.has(field) ? { text } : undefined;
    }
    if (delimiter !== ',' || seen.size === fields.length) return;
  }
}
