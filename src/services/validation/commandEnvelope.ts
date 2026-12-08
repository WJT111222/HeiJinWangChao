import { extractCommandBlock, parseVariableResponse } from '../../parsers/variableText';
import { embeddedJson } from './embeddedJson';

export function containsWorldDelivery(text: string) {
  for (const value of embeddedJson(text)) {
    if ('worldCommands' in value || 'taskCommands' in value || 'eventCommands' in value) return true;
  }
  return false;
}

function unclosedThinking(text: string) {
  let depth = 0;
  for (const tag of text.matchAll(/<\s*(\/?)\s*thinking\s*>/giu)) {
    depth += tag[1] ? -1 : 1;
    if (depth < 0) return true;
  }
  return depth > 0;
}

/** Non-executable text may be missing or unfinished. Never select among multiple command blocks. */
export function commandEnvelope(text: string, mode?: 'world') {
  let block = extractCommandBlock(text);
  if (!block.ok && block.error.code !== 'limit_exceeded') {
    // A broken prose prefix can be ignored only when it has no command markers of its own.
    const starts = [...text.matchAll(/^[\t ]*<命令>/gmu)];
    if (starts.length !== 1) return;
    const index = starts[0].index!;
    const prefix = text.slice(0, index);
    if (/<\/?命令>/u.test(prefix) || !/^\s*<(?:thinking|说明)>/iu.test(prefix) || unclosedThinking(prefix)) return;
    text = text.slice(index);
    block = extractCommandBlock(text);
  }
  if (!block.ok) return;
  const end = block.value.source.end.offset + '</命令>'.length;
  if (mode === 'world') {
    const start = text.search(/<(?:thinking|说明|命令)>/iu);
    // Discard only prose outside the envelope. Its planning sections remain non-executable.
    if ([text.slice(0, start), text.slice(end)].some(containsWorldDelivery)) return;
    text = text.slice(start, end);
  } else if (text.slice(end).trim()) return;
  const full = parseVariableResponse(text);
  return {
    text,
    commands: block.value.text,
    hasDescription: full.ok && Boolean(full.value.description.trim()),
    formatWarning: !full.ok || !full.value.analysis.trim() || !full.value.description.trim(),
  };
}
