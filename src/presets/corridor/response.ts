import { unwrapCodeFence } from '../../services/validation/codeFence';

const legacyExtras = /<(action|scene_time|weather)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const nativeBody = /<正文>[\s\S]*?<\/正文>/u;
const legacyPrelude = /^<(action|scene_time|weather)\b[^>]*>[\s\S]*?<\/\1\s*>/i;
const draftOpening = /^<draft\s*>/i;
const draftClosing = /<\/draft\s*>/i;
export const corridorPlanningTags = ['thinking', 'think', 'draft'] as const;
type Block = { value: string; source: string };

function take(text: string, names: readonly string[]) {
  const pattern = new RegExp(`<(${names.join('|')})(?:\\s[^<>]*)?>([\\s\\S]*?)<\\/\\1\\s*>`, 'gi');
  return [...text.matchAll(pattern)].map<Block>(match => ({ value: match[2], source: match[0] }));
}

export function corridorPartial(text: string) {
  return text.replace(legacyExtras, '')
    .replace(/<(\/?)draft\s*>/gi, '<$1thinking>')
    .replace(/<(\/?)now_plot\s*>/gi, '<$1正文>')
    .replace(/<(\/?)summary\s*>/gi, '<$1短期记忆>');
}

/** Keep the existing Story parser responsible for required blocks and completion. */
export function corridorResponse(input: string, actionOptions = false) {
  const source = unwrapCodeFence(input);
  const text = actionOptions ? source : source.replace(/<行动选项>[\s\S]*?<\/行动选项>/gu, '');
  // Find the draft's boundary before looking for body tags it might mention.
  let afterPrelude = text.trimStart();
  for (let block = legacyPrelude.exec(afterPrelude); block; block = legacyPrelude.exec(afterPrelude))
    afterPrelude = afterPrelude.slice(block[0].length).trimStart();
  const opening = draftOpening.exec(afterPrelude);
  const afterOpen = opening ? afterPrelude.slice(opening[0].length) : text;
  const closing = opening ? draftClosing.exec(afterOpen) : null;
  const draft = closing ? `<thinking>${afterOpen.slice(0, closing.index)}</thinking>\n` : '';
  const response = closing ? afterOpen.slice(closing.index + closing[0].length) : text;
  if (nativeBody.test(response)) return draft + response.replace(legacyExtras, '')
    .replace(nativeBody, block => block.replace(/<\/?now_plot\s*>/gi, ''));
  const bodies = take(response, ['now_plot']);
  if (bodies.length !== 1) return text;
  const body = bodies[0];
  const start = response.indexOf(body.source);
  const prefix = response.slice(0, start);
  const suffix = response.slice(start + body.source.length);
  const thinking = take(prefix, corridorPlanningTags);
  const summaries = take(suffix, ['summary', '短期记忆']);
  if (thinking.length + Number(Boolean(draft)) > 1 || summaries.length > 1) return text;
  const nativeTail = suffix.replace(legacyExtras, '')
    .replace(/<summary\s*>/gi, '<短期记忆>').replace(/<\/summary\s*>/gi, '</短期记忆>').trim();
  return [
    draft.trimEnd() || (thinking.length ? `<thinking>${thinking[0].value}</thinking>` : ''),
    `<正文>${body.value.replace(legacyExtras, '')}</正文>`,
    nativeTail,
  ].filter(Boolean).join('\n');
}
