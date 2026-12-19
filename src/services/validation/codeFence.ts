/** Unwrap a single Markdown block, preserving line endings and indentation in its body. */
export function unwrapCodeFence(text: string, allowTrailing = false) {
  const source = text.trim();
  const opening = /^(`{3,}|~{3,})[ \t]*[\w.+-]*[ \t]*\r?\n/u.exec(source);
  if (!opening) return text;
  const marker = opening[1];
  const closing = new RegExp('^' + marker[0] + '{' + marker.length + ',}[ \\t]*\\r?$', 'mu');
  const body = source.slice(opening[0].length);
  const end = closing.exec(body);
  if (!end || (!allowTrailing && end.index + end[0].length !== body.length)) return text;
  return body.slice(0, end.index).replace(/\r?\n$/u, '');
}
