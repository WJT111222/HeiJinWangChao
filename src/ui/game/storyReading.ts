/** A read-only presentation projection. Never use this as Story or AI context data. */
export type StoryReadingBlock =
  | { kind: 'plain' | 'narration'; text: string }
  | { kind: 'dialogue'; speaker: string; isProtagonist: boolean; text: string };

function paragraphStarts(narrative: string) {
  // Labels belong at a paragraph/line start. Brackets inside prose or quotes stay literal.
  return [...new Set([0, ...Array.from(narrative.matchAll(/^[ \t]*【/gm), match => match.index)])];
}

function parseBlock(raw: string, protagonistName: string): StoryReadingBlock {
  const label = /^([ \t]*)【([^【】\r\n]+)】/.exec(raw);
  if (!label || label[2].trim() !== label[2]) return { kind: 'plain', text: raw };
  const text = label[1] + raw.slice(label[0].length);
  // An incomplete/empty speech is ordinary text, including its original label.
  if (!text.trim()) return { kind: 'plain', text: raw };
  return label[2] === '旁白' ? { kind: 'narration', text }
    : { kind: 'dialogue', speaker: label[2], isProtagonist: label[2] === protagonistName, text };
}

export function parseStoryReading(narrative: string, protagonistName: string): StoryReadingBlock[] {
  if (!narrative) return [];
  const starts = paragraphStarts(narrative);
  return starts.map((start, i) => parseBlock(narrative.slice(start, starts[i + 1]), protagonistName));
}

// The stream includes speaker labels. StoryReading renders a separate, trimmed
// paragraph for each labelled block, but preserves whitespace in plain text.
export function storyReadingPosition(narrative: string, index: number) {
  const starts = paragraphStarts(narrative);
  let paragraph = 0;
  while (paragraph + 1 < starts.length && starts[paragraph + 1] <= index) paragraph++;
  const start = starts[paragraph];
  const end = starts[paragraph + 1] ?? narrative.length;
  const block = parseBlock(narrative.slice(start, end), '');
  const first = block.kind === 'plain' ? start : end - block.text.trimStart().length;
  return { paragraph, index: Math.max(0, index - first) };
}
