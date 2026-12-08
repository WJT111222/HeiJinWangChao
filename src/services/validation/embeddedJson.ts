import type { z } from 'zod';
import { allowsJsonRepair, repairCompleteJson, repairedJsonSpans, type JsonRepairOptions } from './jsonSyntax';

// Delimiters inside JSON strings are data. The caller keeps the original reply.
export function* balancedJsonSpans(text: string) {
  const closing: string[] = [];
  let start = 0;
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '[' || char === '{') {
      if (!closing.length) start = index;
      closing.push(char === '[' ? ']' : '}');
    } else if (closing.length) {
      if (char === '"') quoted = true;
      else if (char === ']' || char === '}') {
        if (closing.pop() !== char) closing.length = 0;
        else if (!closing.length) yield { start, end: index + 1 };
      }
    }
  }
}

// Yield complete JSON objects and arrays from model prose or a Markdown fence.
export function* embeddedJsonSpans(text: string) {
  for (const span of balancedJsonSpans(text)) {
    let value: object;
    try { value = JSON.parse(text.slice(span.start, span.end)); }
    catch { continue; } // A bracketed part of the prose need not be JSON.
    yield { ...span, value };
  }
}

export function* embeddedJson(text: string, repair?: JsonRepairOptions): Generator<object> {
  let found = false;
  for (const candidate of embeddedJsonSpans(text)) {
    found = true;
    yield candidate.value;
  }
  if (!found && repair && allowsJsonRepair(repair)) {
    for (const candidate of repairedJsonSpans(text)) {
      repair.onRepaired?.();
      yield candidate.value;
    }
  }
}

export function readJsonSyntax(text: string, repair: JsonRepairOptions = {}): { value: unknown } | undefined {
  try { return { value: JSON.parse(text) }; }
  catch {
    if (!allowsJsonRepair(repair)) return;
    const candidate = repairCompleteJson(text);
    if (candidate) repair.onRepaired?.();
    return candidate;
  }
}

/** Keep plain JSON, including scalar values, on its original validation path. */
export function* modelJsonCandidates(text: string, repair: JsonRepairOptions = {}): Generator<unknown> {
  let value: unknown;
  try { value = JSON.parse(text); }
  catch {
    const strict = embeddedJson(text);
    const first = strict.next();
    if (!first.done) {
      yield first.value;
      yield* strict;
    } else if (allowsJsonRepair(repair)) {
      const candidate = repairCompleteJson(text);
      if (candidate) {
        repair.onRepaired?.();
        yield candidate.value;
      } else {
        for (const span of repairedJsonSpans(text)) {
          repair.onRepaired?.();
          yield span.value;
        }
      }
    }
    return;
  }
  yield value;
}

/** Use the first complete candidate that satisfies the caller's existing schema. */
export function readModelJson<T>(text: string, schema: z.ZodType<T>, repair: JsonRepairOptions = {}) {
  let rejected: { kind: 'schema'; error: z.ZodError; raw: unknown; jsonRepaired?: true } | undefined;
  let jsonRepaired: true | undefined;
  for (const raw of modelJsonCandidates(text, { ...repair, onRepaired: () => {
    jsonRepaired = true;
    repair.onRepaired?.();
  } })) {
    const result = schema.safeParse(raw);
    const observation = jsonRepaired ? { jsonRepaired } : {};
    if (result.success) return { kind: 'valid', data: result.data, ...observation } as const;
    rejected ??= { kind: 'schema', error: result.error, raw, ...observation };
  }
  return rejected ?? { kind: 'json' } as const;
}
