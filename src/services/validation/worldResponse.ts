import { AiError } from '../ai/errors';
import { diagnosticSource } from '../ai/diagnosticSource';
import { browserCredentials } from '../ai/credentials';
import { attachFailureDiagnostic, diagnosticContentTail, hasDiagnosticReasoning, type FailureDiagnostic } from '../ai/failureDiagnostic';
import { DomainCommandSchema } from '../../domain/commands';
import { commandEnvelope } from './commandEnvelope';
import { embeddedJsonSpans } from './embeddedJson';
import { allowsJsonRepair, repairCompleteJson, repairedJsonSpans, type JsonRepairOptions } from './jsonSyntax';
import { worldValidationError } from './worldDiagnostics';

// Also preserve the legacy opening-only JSON fence if its entire value parses.
export function worldJsonBlock(text: string): string {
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

function readWorldJson(text: string, repair?: JsonRepairOptions, syntaxError?: (error: unknown, block: string) => void): unknown {
  const block = worldJsonBlock(text);
  try { return JSON.parse(block); }
  catch (error) {
    syntaxError?.(error, block);
    const strict = jsonWithCommentary(text);
    if (strict !== undefined || !allowsJsonRepair(repair)) return strict;
    const candidate = repairCompleteJson(block);
    const value = candidate ? candidate.value : jsonWithCommentary(text, repairedJsonSpans(text));
    if (value !== undefined) repair?.onRepaired?.();
    return value;
  }
}

type BlockDiagnostic = NonNullable<FailureDiagnostic['worldCommandBlock']>;
export interface WorldResponseOptions extends JsonRepairOptions {
  onWorldRecovered?: (recovered: NonNullable<BlockDiagnostic['recovered']>) => void;
  secrets?: readonly string[];
}
function blockFailure(error: AiError, reason: NonNullable<BlockDiagnostic['reason']>, source: string, at: number,
  secrets?: readonly string[], tail?: string) {
  const offset = Math.min(source.length, Math.max(0, at));
  const commandSource = source.startsWith('{') || source.startsWith('[') || /^[<＜]\s*命令\s*[>＞]/u.test(source);
  const reasoningSample = !commandSource || hasDiagnosticReasoning(tail ?? source);
  const safe = diagnosticSource(source, 'world', [...browserCredentials(), ...(secrets ?? [])]);
  attachFailureDiagnostic(error, { worldCommandBlock: { reason,
    startSample: safe, errorSample: safe === source ? safe.slice(Math.max(0, offset - 20), offset + 20) : undefined,
    ...(tail ? { contentTail: diagnosticContentTail(tail, secrets) } : {}),
    ...(reasoningSample ? { reasoningSample: true as const } : {}),
  } }, secrets);
  return error;
}

export function missingWorldBlock(error: AiError, text: string, secrets?: readonly string[]) {
  const source = text.trimStart();
  const opening = /[<＜]\s*命令(?=[\s>＞]|$)/u.exec(source);
  return blockFailure(error, 'tag_missing', opening ? source.slice(opening.index) : source,
    opening ? source.length - opening.index : 0, secrets, text);
}

export function diagnoseWorldSchema(error: AiError, { raw, source }: { raw: unknown; source: string }, secrets?: readonly string[]) {
  if (error.details?.worldRule !== 'schema') return error;
  const [group, index, ...fields] = error.details.fieldPath?.split('.') ?? [];
  const entries: unknown = group && raw && typeof raw === 'object' ? Reflect.get(raw, group) : undefined;
  const command: unknown = Array.isArray(entries) && /^\d+$/u.test(index ?? '') ? entries[Number(index)] : undefined;
  const type = command && typeof command === 'object' ? Reflect.get(command, 'type') : undefined;
  const unknown = typeof type === 'string' && !DomainCommandSchema.options.some(option => option.shape.type.value === type);
  const id = command && typeof command === 'object' ? Reflect.get(command, 'commandId') : undefined;
  const field = unknown ? 'type' : fields.at(-1) ?? group;
  const start = typeof id === 'string' ? source.indexOf(JSON.stringify(id)) : -1;
  const fieldAt = field ? source.indexOf(JSON.stringify(field), Math.max(0, start)) : -1;
  const typeAt = typeof type === 'string' ? source.indexOf(JSON.stringify(type), Math.max(0, start)) : -1;
  return blockFailure(error, unknown ? 'unknown_command' : 'schema', source,
    unknown && typeAt >= 0 ? typeAt : fieldAt >= 0 ? fieldAt : Math.max(0, start), secrets);
}

export function readWorldResponse(text: string, repair?: WorldResponseOptions): {
  raw: unknown; source: string; formatWarning?: boolean; recovered?: NonNullable<BlockDiagnostic['recovered']>;
} | undefined {
  let offset: number | undefined;
  const observeSyntax = (error: unknown, block: string) => {
    const message = error instanceof SyntaxError ? error.message : '';
    const position = /\bin JSON at position (\d+)\b/u.exec(message)?.[1];
    offset = position === undefined ? undefined : Number(position);
    if (offset !== undefined) return;
    // V8 sometimes supplies a source excerpt instead of an offset. Locate it
    // against the original input and never publish the engine's error message.
    const unexpected = /^Unexpected token '(.+?)', (?:\.\.\.)?"([\s\S]*?)"(?:\.\.\.)? is not valid JSON$/u.exec(message);
    if (unexpected) {
      const at = block.indexOf(unexpected[2]);
      const relative = unexpected[2].indexOf(unexpected[1]);
      if (at >= 0 && relative >= 0) offset = at + relative;
    }
  };
  const invalidJson = (input: string) => {
    const source = worldJsonBlock(input);
    return blockFailure(worldValidationError(new AiError('invalid_json')), 'json_syntax', source, offset ?? source.length, repair?.secrets);
  };
  const value = readWorldJson(text, repair, observeSyntax);
  if (value !== undefined) return { raw: value, source: worldJsonBlock(text),
    ...(value && typeof value === 'object' && Object.hasOwn(value, 'worldCommands') &&
      /^\s*(?:\{|```(?:json)?[ \t]*\r?\n\s*\{)/iu.test(text) ? { recovered: 'bare_json' as const } : {}),
  };

  if (/^\s*\{/u.test(text)) throw invalidJson(text);
  const envelope = commandEnvelope(text, 'world');
  if (envelope) {
    const raw = readWorldJson(envelope.commands, repair, observeSyntax);
    if (raw === undefined) throw invalidJson(envelope.commands);
    return { raw, source: worldJsonBlock(envelope.commands), formatWarning: envelope.formatWarning };
  }
  if (/^\s*```/u.test(text)) throw invalidJson(text);
}
