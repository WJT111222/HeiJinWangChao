import { AiError } from '../ai/errors';
import { attachFailureDiagnostic, diagnosticContentTail, hasDiagnosticReasoning, type FailureDiagnostic } from '../ai/failureDiagnostic';
import { DomainCommandSchema } from '../../domain/commands';
import { commandEnvelope } from './commandEnvelope';
import { balancedJsonSpans, embeddedJsonSpans } from './embeddedJson';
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

function readWorldJson(text: string, repair?: JsonRepairOptions, syntaxError?: (error: unknown, block: string) => void): unknown {
  const block = jsonBlock(text);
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
type WorldRecovery = NonNullable<BlockDiagnostic['recovered']>;
export interface WorldResponseOptions extends JsonRepairOptions {
  onWorldRecovered?: (recovered: WorldRecovery) => void;
  secrets?: readonly string[];
}

function blockFailure(error: AiError, reason: NonNullable<BlockDiagnostic['reason']>, source: string, at: number,
  tail?: { text: string; secrets?: readonly string[] }) {
  const offset = Math.min(source.length, Math.max(0, at));
  const commandSource = source.startsWith('{') || source.startsWith('[') || /^[<＜]\s*命令\s*[>＞]/u.test(source);
  const reasoningSample = !commandSource || hasDiagnosticReasoning(tail?.text ?? source);
  attachFailureDiagnostic(error, { worldCommandBlock: { reason,
    startSample: source, errorSample: source.slice(Math.max(0, offset - 20), offset + 20),
    ...(tail ? { contentTail: diagnosticContentTail(tail.text, tail.secrets) } : {}),
    ...(reasoningSample ? { reasoningSample: true as const } : {}),
  } }, tail?.secrets);
  return error;
}

export function missingWorldBlock(error: AiError, text: string, secrets?: readonly string[]) {
  const source = text.trimStart();
  const opening = /[<＜]\s*命令(?=[\s>＞]|$)/u.exec(source);
  return blockFailure(error, 'tag_missing', opening ? source.slice(opening.index) : source,
    opening ? source.length - opening.index : 0, { text, secrets });
}

export function diagnoseWorldSchema(error: AiError, { raw, source }: { raw: unknown; source: string }) {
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
    unknown && typeAt >= 0 ? typeAt : fieldAt >= 0 ? fieldAt : Math.max(0, start));
}

function hasWorldCommands(value: unknown) {
  return value !== null && typeof value === 'object' && Object.hasOwn(value, 'worldCommands');
}

function lastBareWorldObject(text: string) {
  // Scan markup only between JSON spans, where it can delimit reasoning or an explicit code language.
  const markers = /<\s*(\/?)(命令|think(?:ing)?)\s*>|^[\t ]*(`{3,})([^\r\n`]*)\r?$/gimu;
  let end = 0, thinking = 0;
  let fence: { length: number; json: boolean } | undefined;
  const scanGap = (next: number) => {
    for (const [, close, tag, delimiter, info] of text.slice(end, next).matchAll(markers)) {
      if (delimiter) {
        const language = info.trim();
        if (!fence) fence = { length: delimiter.length, json: /^(?:json)?$/iu.test(language) };
        else if (!language && delimiter.length >= fence.length) fence = undefined;
      } else {
        if (tag === '命令') return false;
        thinking = close ? Math.max(0, thinking - 1) : thinking + 1;
      }
    }
    return true;
  };
  let last: { raw: unknown; source: string } | undefined;
  for (const span of embeddedJsonSpans(text)) {
    if (!scanGap(span.start)) return;
    if (!thinking && fence?.json !== false && hasWorldCommands(span.value)) last = { raw: span.value, source: text.slice(span.start, span.end) };
    end = span.end;
  }
  if (scanGap(text.length)) return last;
}

export function readWorldResponse(text: string, repair?: JsonRepairOptions): { raw: unknown; source: string; formatWarning?: boolean; recovered?: WorldRecovery } | undefined {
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
    const source = jsonBlock(input);
    return blockFailure(worldValidationError(new AiError('invalid_json')), 'json_syntax', source, offset ?? source.length);
  };
  const value = readWorldJson(text, repair, observeSyntax);
  if (value !== undefined) return { raw: value, source: jsonBlock(text), recovered: hasWorldCommands(value) ? 'bare_json' : undefined };

  const envelope = commandEnvelope(text, 'world');
  if (envelope?.unclosed) {
    for (const span of balancedJsonSpans(envelope.commands)) {
      if (envelope.commands[span.start] !== '{') continue;
      const source = envelope.commands.slice(span.start, span.end);
      try { return { raw: JSON.parse(source), source, formatWarning: envelope.formatWarning, recovered: 'unclosed_tag' }; }
      catch (error) { observeSyntax(error, source); throw invalidJson(source); }
    }
    return;
  }
  if (envelope) {
    const raw = readWorldJson(envelope.commands, repair, observeSyntax);
    if (raw === undefined) throw invalidJson(envelope.commands);
    return { raw, source: jsonBlock(envelope.commands), formatWarning: envelope.formatWarning,
      recovered: envelope.unclosedDescription ? 'unclosed_tag' : undefined };
  }
  const bare = lastBareWorldObject(text);
  if (bare) return { ...bare, recovered: 'bare_json' };
  if (/^\s*(?:\{|```)/u.test(text)) throw invalidJson(text);
}
