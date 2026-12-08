import { extractCommandBlock, parseVariableResponse } from '../../parsers/variableText';
import { embeddedJson } from './embeddedJson';

/** Non-executable text may be missing or unfinished. Never select among multiple command blocks. */
export function commandEnvelope(text: string, mode?: 'world') {
  const recovery = { description: true, command: mode === 'world' } as const;
  let block = extractCommandBlock(text);
  if (!block.ok && block.error.code !== 'limit_exceeded') block = extractCommandBlock(text, recovery);
  if (!block.ok && block.error.code !== 'limit_exceeded') {
    // A broken prose prefix can be ignored only when it has no command markers of its own.
    const starts = [...text.matchAll(/^[\t ]*<命令>/gmu)];
    if (starts.length !== 1) return;
    const index = starts[0].index!;
    const prefix = text.slice(0, index);
    if (/<\/?命令>/u.test(prefix) || !/^\s*<(?:thinking|说明)>/iu.test(prefix)) return;
    text = text.slice(index);
    block = extractCommandBlock(text, recovery);
  }
  if (!block.ok) return;
  const { unclosed, unclosedDescriptionEnd } = block.value;
  const end = block.value.source.end.offset + (unclosed ? 0 : '</命令>'.length);
  let start = 0;
  if (mode === 'world') {
    start = text.search(/<(?:thinking|说明|命令)>/iu);
    // Discard only prose outside the envelope. Its planning sections remain non-executable.
    for (const outside of [text.slice(0, start), text.slice(end)]) {
      for (const value of embeddedJson(outside)) {
        if ('worldCommands' in value || 'taskCommands' in value || 'eventCommands' in value) return;
      }
    }
  } else if (text.slice(end).trim()) return;
  const envelopeText = unclosedDescriptionEnd !== undefined && unclosedDescriptionEnd < end
    ? `${text.slice(start, unclosedDescriptionEnd)}</说明>${text.slice(unclosedDescriptionEnd, end)}`
    : text.slice(start, mode === 'world' ? end : undefined);
  const full = parseVariableResponse(envelopeText);
  const unclosedDescription = unclosedDescriptionEnd !== undefined;
  return {
    text: envelopeText,
    commands: block.value.text,
    unclosed,
    unclosedDescription,
    hasDescription: full.ok && Boolean(full.value.description.trim()),
    formatWarning: unclosedDescription || !full.ok || !full.value.analysis.trim() || !full.value.description.trim(),
  };
}
