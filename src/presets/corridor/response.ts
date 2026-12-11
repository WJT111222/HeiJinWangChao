import { unwrapCodeFence } from '../../services/validation/codeFence';

const legacyExtras = /<(action|scene_time|weather)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const nativeBody = /<正文>[\s\S]*?<\/正文>/u;
type Block = { value: string; source: string };

function take(text: string, names: readonly string[]) {
  const pattern = new RegExp(`<(${names.join('|')})(?:\\s[^<>]*)?>([\\s\\S]*?)<\\/\\1\\s*>`, 'gi');
  return [...text.matchAll(pattern)].map<Block>(match => ({ value: match[2], source: match[0] }));
}

export function corridorPartial(text: string) {
  return text.replace(legacyExtras, '')
    .replace(/<(\/?)now_plot\s*>/gi, '<$1正文>')
    .replace(/<(\/?)summary\s*>/gi, '<$1短期记忆>');
}

/** Keep the existing Story parser responsible for required blocks and completion. */
export function corridorResponse(input: string, actionOptions = false) {
  const source = unwrapCodeFence(input);
  const text = actionOptions ? source : source.replace(/<行动选项>[\s\S]*?<\/行动选项>/gu, '');
  if (nativeBody.test(text)) return text.replace(legacyExtras, '')
    .replace(nativeBody, block => block.replace(/<\/?now_plot\s*>/gi, ''));
  const bodies = take(text, ['now_plot']);
  if (bodies.length !== 1) return text;
  const body = bodies[0];
  const prefix = text.slice(0, text.indexOf(body.source));
  const suffix = text.slice(text.indexOf(body.source) + body.source.length);
  const thinking = take(prefix, ['thinking', 'think']);
  const summaries = take(suffix, ['summary', '短期记忆']);
  if (thinking.length > 1 || summaries.length > 1) return text;
  const nativeTail = suffix.replace(legacyExtras, '')
    .replace(/<summary\s*>/gi, '<短期记忆>').replace(/<\/summary\s*>/gi, '</短期记忆>').trim();
  return [
    thinking.length ? `<thinking>${thinking[0].value}</thinking>` : '',
    `<正文>${body.value.replace(legacyExtras, '')}</正文>`,
    nativeTail,
  ].filter(Boolean).join('\n');
}
