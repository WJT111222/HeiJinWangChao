import { redactInspection } from '../services/ai/inspection';
import { safeResponseText, safeStreamResponseText } from '../services/ai/stageResponses';
import { redactFeedbackCredentials } from '../services/feedback/textSafety';

export const sensitive = /^(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-goog-api-key|api[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|oauth(?:[-_]?token(?:[-_]?secret)?)?|x[-_]?auth[-_]?token|client[-_]?secret|password)$/i;

export function cleanText(text: string, secrets: readonly string[], partial = false) {
  const safe = partial ? safeStreamResponseText : safeResponseText;
  return redactFeedbackCredentials(safe(text, secrets))
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1[凭证已隐藏]@')
    .replace(/([?&](?:key|token|sig|signature|auth)=)[^\s&#"'<>]+/gi, '$1[凭证已隐藏]')
    .replace(/((?:["']?(?:oauth[-_]?token(?:[-_]?secret)?|x[-_]?auth[-_]?token|id[-_]?token|client[-_]?secret|password)["']?)\s*[:=]\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;<>]+)/gi, '$1[凭证已隐藏]');
}

/** Apply to tool projections before receipts, conversation history or either wire protocol. */
export function protectData<T>(data: T, secrets: readonly string[]): T {
  function visit(value: unknown): unknown {
    if (typeof value === 'string') return cleanText(value, secrets);
    if (Array.isArray(value)) return value.map(visit);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
      .map(([key, item]) => [cleanText(key, secrets), sensitive.test(key) ? '[凭证已隐藏]' : visit(item)]));
    return value;
  }
  return visit(redactInspection(data, secrets)) as T;
}
