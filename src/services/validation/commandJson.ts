import { finiteJson, readJsonValue, type CommandValueReader } from '../../parsers/variableText/value';
import { variableTextLimits, type JsonValue } from '../../parsers/variableText';
import { allowsJsonRepair, repairJsonSpan, type JsonRepairOptions } from './jsonSyntax';

/** Match the existing statement boundary, with optional comments after a value. */
function commandEnd(text: string, start: number, comments: boolean): number | undefined {
  let end = start;
  for (;;) {
    while (text[end] === ' ' || text[end] === '\t') end++;
    if (end === text.length || text[end] === '\r' || text[end] === '\n') return end;
    if (!comments) return;
    if (text.startsWith('//', end)) {
      while (end < text.length && text[end] !== '\r' && text[end] !== '\n') end++;
      return end;
    }
    if (!text.startsWith('/*', end)) return;
    const close = text.indexOf('*/', end + 2);
    if (close < 0) return;
    end = close + 2;
  }
}

export function jsonCommandReader(repair?: JsonRepairOptions): CommandValueReader | undefined {
  if (!repair || !allowsJsonRepair(repair)) return;
  return (text, offset, observe = true) => {
    const strict = readJsonValue(text, offset);
    if (strict.ok && commandEnd(text, strict.value.endOffset, false) !== undefined) return strict;
    if (!strict.ok && strict.error.code === 'limit_exceeded') return strict;

    const boundary = (end: number) => commandEnd(text, end, true);
    const span = repairJsonSpan(text, offset, end => boundary(end) !== undefined);
    if (!span) return strict;
    const end = boundary(span.end);
    const start = offset + (/^[ \t\r\n]*/u.exec(text.slice(offset))?.[0].length ?? 0);
    if (end === undefined || span.end - start > variableTextLimits.valueLength || span.depth > variableTextLimits.jsonDepth) return strict;
    const value = span.value as JsonValue;
    if (!finiteJson(value)) return strict;
    if (observe) repair.onRepaired?.();
    return { ok: true as const, value: { value, startOffset: start, endOffset: end } };
  };
}
