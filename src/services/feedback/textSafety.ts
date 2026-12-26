// Shared checks for free text. The app also removes its known credentials and
// matching private request inputs before any text is included in the preview.
const privateContext = /<\/?(?:GAME_CONTEXT|TURN_CONTEXT|SAVE_STATE|MEMORY_CONTEXT)\b|["'](?:SAVE_STATE|TURN_CONTEXT|GAME_CONTEXT|MEMORY_CONTEXT)["']\s*:/i;
const requestDump = /["'](?:messages|systemInstruction)["']\s*:\s*\[\s*\{\s*["'](?:role|parts)["']\s*:/i;
const saveDump = /["'](?:schemaVersion|formatVersion|saveId)["']\s*:/;
const credentialContainer = /(?:api[-_ ]?(?:key|token)|(?:access|refresh)[-_ ]?token)["']?\s*[:：=]\s*(?:\{|\[(?!(?:凭证|密钥|敏感字段)已隐藏\]))/iu;
const credentialParameter = /\bname\s*=\s*["']?\s*(?:(?:proxy-)?authorization|cookie|(?:x[-_](?:goog[-_])?)?api[-_ ]?(?:key|token)|(?:(?:access|refresh|oauth|id|auth|x[-_]auth)[-_ ]?)?token|client[-_ ]?secret|password)(?=["'\s/]|$)/iu;
const missingText = '[请求或存档内容已隐藏]';
const hidden = '[凭证已隐藏]';

export function containsPrivateDump(text: string) {
  // A credential in a parameter tag or collection has no reliable end in a
  // broken or clipped call. Inspect attribute names only and omit that sample.
  for (const [tag] of text.matchAll(/[<＜](?:[^\w<>＜＞]*DSML[^\w<>＜＞]*)?parameter\b[^<>＜＞]*/giu)) {
    const attributes = tag.replace(/&(?:quot|apos);/giu, '"')
      .replace(/&#(?:x([\da-f]{1,6})|(\d{1,7}));/giu, (_, hex, dec) => String.fromCharCode(parseInt(hex ?? dec, hex ? 16 : 10)));
    if (credentialParameter.test(attributes)) return true;
  }
  return privateContext.test(text) || requestDump.test(text) || credentialContainer.test(text)
    || (saveDump.test(text) && /["'](?:protagonist|journal|records|saves|gameState)["']\s*:/.test(text));
}
export function redactFeedbackCredentials(text: string) {
  return text
    .replace(/^[\t ]*(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-goog-api-key)\s*:[^\r\n]*/gim, hidden)
    .replace(/\b(?:Bearer|Basic)\s+(?!\[)[^\s"<>,;]+/gi, hidden)
    .replace(/\bya29\.[A-Za-z0-9._~+/-]{8,}=*/g, hidden)
    // At the output limit a quoted value can end before its closing quote.
    .replace(/(["']?(?:authorization|proxy-authorization|cookie|x-api-key|x-goog-api-key|api[-_ ]?(?:key|token)|(?:access|refresh)[-_ ]?token)["']?\s*[:：=]\s*)("(?:\\[\s\S]|[^"\\])*(?:"|\\?$)|'(?:\\[\s\S]|[^'\\])*(?:'|\\?$)|[^\s,;<>]+)/gi,
      (match, prefix: string, value: string) => /^["']?\[(?:凭证|密钥|敏感字段)已隐藏\]["']?$/.test(value) ? match : prefix + hidden)
    .replace(/\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}|AIza[A-Za-z0-9_-]{30,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,})\b/g, hidden);
}

export function cleanFeedbackText(text: string) {
  return containsPrivateDump(text) ? missingText : redactFeedbackCredentials(text);
}
