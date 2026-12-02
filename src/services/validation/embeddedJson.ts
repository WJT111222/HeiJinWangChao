import type { z } from 'zod';

// Yield complete JSON objects and arrays from model prose or a Markdown fence.
// Delimiters inside JSON strings are data. The caller keeps the original reply.
export function* embeddedJsonSpans(text: string) {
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
        else if (!closing.length) {
          let json: object;
          try { json = JSON.parse(text.slice(start, index + 1)); }
          catch { continue; } // A bracketed part of the prose need not be JSON.
          yield { value: json, start, end: index + 1 };
        }
      }
    }
  }
}

export function* embeddedJson(text: string): Generator<object> {
  for (const candidate of embeddedJsonSpans(text)) yield candidate.value;
}

/** Keep plain JSON, including scalar values, on its original validation path. */
export function* modelJsonCandidates(text: string): Generator<unknown> {
  let value: unknown;
  try { value = JSON.parse(text); }
  catch {
    yield* embeddedJson(text);
    return;
  }
  yield value;
}

/** Use the first complete candidate that satisfies the caller's existing schema. */
export function readModelJson<T>(text: string, schema: z.ZodType<T>) {
  let rejected: { kind: 'schema'; error: z.ZodError; raw: unknown } | undefined;
  for (const raw of modelJsonCandidates(text)) {
    const result = schema.safeParse(raw);
    if (result.success) return { kind: 'valid', data: result.data } as const;
    rejected ??= { kind: 'schema', error: result.error, raw };
  }
  return rejected ?? { kind: 'json' } as const;
}
