import { AiError } from '../ai/errors';
import { commandEnvelope } from './commandEnvelope';
import { embeddedJsonSpans } from './embeddedJson';
import { allowsJsonRepair, repairCompleteJson, repairedJsonSpans, type JsonRepairOptions } from './jsonSyntax';
import { worldValidationError } from './worldDiagnostics';

// Also preserve the legacy opening-only JSON fence if its entire value parses.
function jsonBlock(text: string): string {
  const trimmed = text.trim();
  const opening = /^```(?:json)?[ \t]*\r?\n/iu.exec(trimmed);
  return opening ? trimmed.slice(opening[0].length).replace(/\r?\n```[ \t]*$/u, '') : trimmed;
}

function jsonWithCommentary(text: string, candidates = embeddedJsonSpans(text)) {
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

function readWorldJson(text: string, repair?: JsonRepairOptions): unknown {
  const block = jsonBlock(text);
  try { return JSON.parse(block); }
  catch {
    const strict = jsonWithCommentary(text);
    if (strict !== undefined || !allowsJsonRepair(repair)) return strict;
    const candidate = repairCompleteJson(block);
    const value = candidate ? candidate.value : jsonWithCommentary(text, repairedJsonSpans(text));
    if (value !== undefined) repair?.onRepaired?.();
    return value;
  }
}

export function readWorldResponse(text: string, repair?: JsonRepairOptions): { raw: unknown; formatWarning?: boolean } | undefined {
  const value = readWorldJson(text, repair);
  if (value !== undefined) return { raw: value };

  if (/^\s*\{/u.test(text)) throw worldValidationError(new AiError('invalid_json'));
  const envelope = commandEnvelope(text, 'world');
  if (envelope) {
    const raw = readWorldJson(envelope.commands, repair);
    if (raw === undefined) throw worldValidationError(new AiError('invalid_json'));
    return { raw, formatWarning: envelope.formatWarning };
  }
  if (/^\s*```/u.test(text)) throw worldValidationError(new AiError('invalid_json'));
}
