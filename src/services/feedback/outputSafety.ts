import { publicDiagnosticText, redactDiagnosticLinks } from '../ai/diagnosticSource';
import { hasDiagnosticReasoning } from '../ai/failureDiagnostic';
import { redactKnownCredentials } from '../ai/inspection';
import { cleanFeedbackText, containsPrivateDump } from './textSafety';

// Only the provider's content field is eligible. Never use the HTTP body, error message,
// request, native reasoning, normalized result or a reconstructed tool invocation.
const privateStructure = /["'](?:messages|system[_-]?(?:instruction|prompt)|world[_-]?book(?:s|[_-]?entries)?|(?:chat|conversation)[_-]?history|presets?|prompt[_-]?overrides|channel[_-]?config|native[_-]?reasoning|reasoning(?:[_-]?content)?|analysis|thinking|think_nya|wave_plan|thought(?:[_-]?signature)?|tool_results)["']\s*:|<\s*\/?\s*(?:SYSTEM_PROMPT|WORLDBOOK|CHAT_HISTORY|tool_results|thought)\b|["']role["']\s*:\s*["'](?:system|user|assistant|developer|tool)["']/iu;
const sensitive = /(?:\b(?:proxy-)?authorization|\b(?:set-)?cookie|x-api-key|x-goog-api-key)["']?\s*[:：=][^\r\n]*/giu;

function scrub(value: string) {
  return cleanFeedbackText(redactDiagnosticLinks(value.replace(sensitive, '[凭证已隐藏]')))
    .replace(/\b(?:https?|wss?):\\\/\\\/[^\s"<>]*/giu, '[链接已隐藏]')
    .replace(/\b(?:(?:(?:oauth|id|(?:x[ _-]?)?auth|access|refresh)[ _-]?)?token(?:[ _-]?secret)?|oauth|client[ _-]?secret|password|secret|api[ _-]?key)["']?\s*[:：=]\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;<>]+)/giu, '[凭证已隐藏]');
}

// Check again in the worker and on queue reads. Escaped fields in malformed JSON
// are inspected without decoding or changing the original text sent for debugging.
export function isSafeModelOutput(value: string) {
  if (!value.trim() || privateStructure.test(value) || hasDiagnosticReasoning(value) ||
    scrub(value) !== value || publicDiagnosticText(value) !== value) return false;
  const revealed = value.replace(/\\+(?:u([a-f0-9]{4})|x([a-f0-9]{2})|(["':=/]))/gi,
    (_, unicode, hex, symbol) => unicode || hex ? String.fromCharCode(parseInt(unicode ?? hex, 16)) : symbol);
  return revealed === value || (!privateStructure.test(revealed) && !hasDiagnosticReasoning(revealed)
    && scrub(revealed) === revealed && publicDiagnosticText(revealed) === revealed);
}

// Scan once so a long run of unclosed or nested thought tags cannot cause repeated suffix scans.
function withoutThoughts(text: string) {
  const stack: string[] = [];
  const visible: string[] = [];
  let offset = 0;
  for (const tag of text.matchAll(/[<＜]\s*([/／]?)\s*(think|thinking|reasoning|analysis|think_nya|wave_plan|judge|thought)\s*[>＞]/giu)) {
    const name = tag[2].toLowerCase();
    if (tag[1]) {
      if (stack.pop() !== name) return;
      offset = tag.index + tag[0].length;
    } else {
      if (!stack.length) visible.push(text.slice(offset, tag.index));
      stack.push(name);
    }
  }
  if (!stack.length) return visible.join('') + text.slice(offset);
}

export function sanitizedModelOutput(text: string, secrets: readonly string[]) {
  // Filter before clipping so an excerpt can never begin inside a thought or a credential.
  const content = withoutThoughts(text);
  if (!content || containsPrivateDump(content) || privateStructure.test(content)) return;
  const safe = publicDiagnosticText(scrub(redactKnownCredentials(content, secrets)), secrets);
  return safe && isSafeModelOutput(safe) ? safe : undefined;
}
