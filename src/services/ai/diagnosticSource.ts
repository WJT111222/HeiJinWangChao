import { cleanFeedbackText, containsPrivateDump } from '../feedback/textSafety';
import { redactInspection, redactKnownCredentials } from './inspection';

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
const privateFields = new Set(['signature', 'signaturedelta', 'thoughtsignature', 'thinkingsignature', 'reasoningsignature',
  'redactedthinking', 'encryptedcontent', 'encryptedreasoning', 'hiddenreasoning']);
const privateField = (name: string) => privateFields.has(name.replace(/[-_]/g, '').toLowerCase());
const fieldPattern = /(?:^|[\s{,[>])("(?:\\.|[^"\\])*")\s*:|[{,]\s*([A-Za-z_][\w-]*)\s*:/gu;
const assignment = /([A-Za-z_][\w-]*)["']?\s*[:=]/gu;
const incompleteField = /(?:^|[,{[;])\s*["']([A-Za-z_][\w-]*)["']?\s*$/u;
const typedBlock = /type["']?\s*[:=]\s*["']([A-Za-z_][\w-]*)/giu;
const fieldEscapes = /\\+(?:u([0-9a-f]{4})|x([0-9a-f]{2})|(["':=])|([nrt]))/gi;
const whitespace = { n: '\n', r: '\r', t: '\t' } as const;

function revealFieldSyntax(source: string) {
  return source.replace(fieldEscapes, (_match, unicode: string | undefined, hex: string | undefined,
    punctuation: string | undefined, space: keyof typeof whitespace | undefined) => {
    const code = unicode ?? hex;
    return code ? String.fromCharCode(Number.parseInt(code, 16)) : punctuation ?? (space ? whitespace[space] ?? _match : _match);
  });
}

function hasPrivateField(source: string) {
  const ending = incompleteField.exec(source)?.[1];
  if (ending && privateField(ending)) return true;
  for (const pattern of [assignment, typedBlock]) {
    for (const match of source.matchAll(pattern)) {
      if (!/[\w-]/u.test(source.charAt(match.index - 1)) && privateField(match[1])) return true;
    }
  }
  return false;
}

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
  // Normalize escaped field syntax only for inspection, leaving public text as received.
  const revealed = revealFieldSyntax(value);
  const candidates = revealed !== value ? [value, revealed] : [value];
  for (const source of candidates) {
    if (hasPrivateField(source)) return undefined;
    for (const field of declaredFields(source)) {
      if (field === undefined || privateField(field)) return undefined;
      if (credentialField.test(field)) {
        if (source !== value || !value.toLowerCase().includes(field.toLowerCase())) return undefined;
      } else if (allowedFields && !allowedFields.has(field)) return undefined;
    }
  }
  // Generic header/assignment rules may consume only part of a known credential.
  return redactInspection(cleanFeedbackText(redactKnownCredentials(value, secrets))).replace(/\bsk-[A-Za-z0-9_-]+/gi, '[凭证已隐藏]');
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
