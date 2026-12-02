import { AiError } from '../ai/errors';
import { commandEnvelope } from './commandEnvelope';
import { embeddedJsonSpans } from './embeddedJson';
import { worldValidationError } from './worldDiagnostics';

// Also preserve the legacy opening-only JSON fence if its entire value parses.
function parseJsonBlock(text: string): unknown {
  const trimmed = text.trim();
  const opening = /^```(?:json)?[ \t]*\r?\n/iu.exec(trimmed);
  return JSON.parse(opening ? trimmed.slice(opening[0].length).replace(/\r?\n```[ \t]*$/u, '') : trimmed);
}

function jsonWithCommentary(text: string) {
  const candidates = embeddedJsonSpans(text);
  const first = candidates.next();
  if (first.done || !candidates.next().done) return;
  const { start, end, value } = first.value;
  const before = text.slice(0, start).replace(/```(?:json)?[ \t]*\r?\n\s*$/iu, '');
  const after = text.slice(end).replace(/^\s*```(?=\s|$)/u, '');
  // Do not promote an example inside a planning/command block, or take one
  // object out of an incomplete second delivery. JSON string contents stay opaque.
  const structural = /[{}]|```|<\/?(?:think(?:ing)?|说明|命令)|<\/?[\p{L}_][\p{L}\p{N}_.:-]*>/iu;
  if (structural.test(before) || structural.test(after)) return;
  return value;
}

function readWorldJson(text: string): unknown {
  try { return parseJsonBlock(text); }
  catch { return jsonWithCommentary(text); }
}

export function readWorldResponse(text: string): { raw: unknown; formatWarning?: boolean } | undefined {
  const value = readWorldJson(text);
  if (value !== undefined) return { raw: value };

  if (/^\s*\{/u.test(text)) throw worldValidationError(new AiError('invalid_json'));
  const envelope = commandEnvelope(text, 'world');
  if (envelope) {
    const raw = readWorldJson(envelope.commands);
    if (raw === undefined) throw worldValidationError(new AiError('invalid_json'));
    return { raw, formatWarning: envelope.formatWarning };
  }
  if (/^\s*```/u.test(text)) throw worldValidationError(new AiError('invalid_json'));
}
