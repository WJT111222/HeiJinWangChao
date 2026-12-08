import { cleanFeedbackText, containsPrivateDump } from '../feedback/textSafety';
import { redactInspection } from './inspection';

const publicFields = ['content', 'text', 'reasoning', 'reasoning_content', 'thinking', 'think_nya', 'comment'];
const excerptFields = {
  story: new Set([...publicFields, 'type', 'name', 'label', 'description', 'action']),
  world: new Set(['worldCommands', 'taskCommands', 'eventCommands', 'visibleHooks', 'unresolved', 'type', 'commandId',
    'id', 'eventId', 'taskId', 'npcId', 'orgId', 'title', 'text', 'status', 'reason', 'evidence', 'locationId']),
  tool: new Set([...publicFields, 'game_content', 'wave_plan']),
  error: new Set(['code', 'type', 'status', 'message']),
} as const;
type ExcerptKind = keyof typeof excerptFields;
const credentialField = /^(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-goog-api-key|api[-_ ]?key|access[-_]?token|refresh[-_]?token)$/i;
const privateField = /^(?:signature(?:_delta)?|thoughtSignature|thought_signature|redacted_thinking|encrypted_(?:content|reasoning)|hidden_reasoning)$/i;
const fieldPattern = /(?:^|[\s{,[>])("(?:\\.|[^"\\])*")\s*:|[{,]\s*([A-Za-z_][\w-]*)\s*:/gu;
const privateBlock = /(?:"type"|\btype)\s*:\s*"(?:redacted_thinking|signature_delta|encrypted_(?:content|reasoning)|hidden_reasoning)"/i;
const fieldLabel = /^[\t ]*([A-Za-z_][\w-]*)[\t ]*[:=]/gmu;

export function isDiagnosticEventStream(value: string) {
  return /^\s*(?:(?:data|event|id|retry):|:[^\r\n]*(?:\r\n|\r|\n)(?:(?:\r\n|\r|\n)|(?:data|event|id|retry):))/u.test(value);
}

function* declaredFields(source: string) {
  for (const [, quoted, unquoted] of source.matchAll(fieldPattern)) {
    let field: string | undefined = unquoted;
    if (quoted !== undefined) {
      try { field = JSON.parse(quoted) as string; } catch { field = undefined; }
    }
    yield field;
  }
}

export function publicDiagnosticText(value: string, secrets: readonly string[] = [], allowedFields?: ReadonlySet<string>) {
  if (containsPrivateDump(value) || isDiagnosticEventStream(value)) return undefined;
  // Inspect nested JSON text in error messages or tool arguments as well as top-level keys.
  const candidates = value.includes('\\"') ? [value, value.replace(/\\+"/g, '"')] : [value];
  for (const source of candidates) {
    if (privateBlock.test(source)) return undefined;
    if (Array.from(source.matchAll(fieldLabel), match => match[1]).some(field => privateField.test(field))) return undefined;
    for (const field of declaredFields(source)) {
      if (field === undefined || privateField.test(field)) return undefined;
      if (credentialField.test(field)) {
        if (source !== value || !value.toLowerCase().includes(field.toLowerCase())) return undefined;
      } else if (allowedFields && !allowedFields.has(field)) return undefined;
    }
  }
  return redactInspection(cleanFeedbackText(value), secrets).replace(/\bsk-[A-Za-z0-9_-]+/gi, '[凭证已隐藏]');
}

// Scan before selecting an excerpt. An unknown field in a fragment cannot
// be safely separated from its value, so omit the entire text.
export function diagnosticSource(value: string, kind: ExcerptKind, secrets: readonly string[] = []) {
  return publicDiagnosticText(value, secrets, excerptFields[kind]);
}

export function redactDiagnosticLinks(value: string) {
  return value.replace(/\b(?:https?|wss?):\/\/[^\s"'<>]+/gi, '[链接已隐藏]')
    .replace(/\?[A-Za-z0-9_.~-]+=[^\s"'<>]*/g, '?[查询参数已隐藏]')
    .replace(/\b(?:api[-_]?key|key)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s&,;<>]+)/gi, '[凭证已隐藏]');
}
