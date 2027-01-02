import { storyActionOptionRange } from '../../domain/storyContent';
import { unwrapCodeFence } from '../../services/validation/codeFence';
import { manuscript, xiajinMetadata } from './regex';
import { isXiajinComparison } from './streaming';

const planningOpen = /^\s*<(thinking|planning|think|｜begin▁of▁thinking｜)>/i;
const planningClose = /<\/(?:thinking|planning|think)>|<｜end▁of▁thinking｜>/i;
const sideBlock = /<(suggestions|disclaimer|状态栏|第[一二三四五六]个选项|script|style|iframe)(?:\s[^<>]*)?>.*?(?:<\/\1\s*>|(?=<\/?(?:content|正文|短期记忆|变量规划)>|$))/gis;
const sideClose = /<\/(?:suggestions|disclaimer|状态栏|第[一二三四五六]个选项)>/gi;
const nativeField = /<(?<field>短期记忆|变量规划|行动选项)>.*?(?:<\/\k<field>>|$)/s;
// Consume each side block as a whole so tags quoted inside it are not host fields.
const responseBlocks = new RegExp(sideBlock.source + '|' + nativeField.source, 'gis');
const isPlain = (text: string) => text.trim() && !/^\s*(?:[{[]|```)/.test(text);

function normalizeBody(text: string) {
  return text.replace(/<\/?reader-response\s*>/gi, '')
    .replace(/<(?:正文>\s*<content|content>\s*<正文)>/gi, '<正文>')
    .replace(/<\/(?:正文>\s*<\/content|content>\s*<\/正文)>/gi, '</正文>')
    .replace(/<(\/?)content\s*>/gi, '<$1正文>')
    .replace(/<\/?(?:c|co|con|cont|conte|conten|content)(?=\s*(?:<|$))/gi,
      (fragment: string, offset: number, source: string) =>
        isXiajinComparison(source.slice(0, offset), fragment, true) ? fragment : '');
}

function separate(input: string, { continuation = false, actions = true } = {}) {
  // Treat the prelude as opaque: the writer can quote example body tags.
  const opening = planningOpen.exec(input);
  const rest = opening ? input.slice(opening[0].length) : input;
  const close = opening && planningClose.exec(rest);
  if (opening && !close) return { text: '<thinking>' + rest, status: '', options: [], hasNativeActions: false };
  const planning = close ? '<thinking>' + rest.slice(0, close.index) + '</thinking>' : '';
  let source = (close ? rest.slice(close.index + close[0].length) : rest).trimStart();
  if (source.startsWith(manuscript)) source = source.slice(manuscript.length);
  let text = planning, status = '', from = 0;
  let hasNativeActions = false;
  let options: string[] = [];
  function segment(part: string) {
    if (!part || continuation) return normalizeBody(part);
    const data = xiajinMetadata(part);
    status ||= data.status;
    if (!options.length) options = data.options;
    return normalizeBody(data.text.replace(sideBlock, '').replace(sideClose, ''));
  }
  // Stop a malformed side block at the next host boundary. Never rewrite
  // literal examples in a summary, an action or the variable guide JSON.
  for (const field of source.matchAll(responseBlocks)) {
    if (!field.groups?.field) continue;
    text += segment(source.slice(from, field.index));
    from = field.index + field[0].length;
    if (field.groups.field === '行动选项') {
      // Leave an interrupted list intact for the host's recovery and validation.
      if (!actions && field[0].endsWith('</行动选项>')) continue;
      hasNativeActions = true;
    }
    text += field[0];
  }
  text += segment(source.slice(from));
  return { text, options, status, hasNativeActions };
}

// Normalize only the envelope for deduplication. Extract suggestions and
// status once from the merged reply, not from a continuation fragment.
export function xiajinContinuation(text: string) {
  return separate(text, { continuation: true }).text;
}

// Untagged prose may contain comparisons, but never consume a structural tag.
function plainPrefix(text: string) {
  const match = /^(<thinking>.*?<\/thinking>)?(.+?)(?=<短期记忆>|$)/s.exec(text);
  if (!match) return null;
  const prose = match[2];
  for (let i = prose.indexOf('<'); i !== -1; i = prose.indexOf('<', i + 1)) {
    if (!isXiajinComparison(prose.slice(0, i), prose.slice(i), true)) return null;
  }
  return match;
}

export function xiajinPartial(input: string) {
  const { text } = separate(input);
  const plain = plainPrefix(text);
  return plain && plain[0].length === text.length && isPlain(plain[2]) ? (plain[1] ?? '') + '<正文>' + plain[2] : text;
}

export function xiajinStatus(text: string) {
  return separate(text).status;
}

export function xiajinResponse(input: string, actions = false) {
  const response = separate(unwrapCodeFence(input), { actions });
  let text = response.text;
  // Plain prose still requires the normal host summary and final validation.
  // Leave incomplete tagged bodies to the existing transport-aware recovery.
  const plain = plainPrefix(text);
  if (plain && plain[0].length < text.length && isPlain(plain[2])) {
    text = (plain[1] ?? '') + '<正文>' + plain[2] + '</正文>' + text.slice(plain[0].length);
  }
  // A native action list wins. Never emit a second list or issue another
  // request, even when both optional formats were returned.
  if (!actions || response.hasNativeActions || !/<\/(?:短期记忆|变量规划)>\s*$/.test(text)) return text;
  const options = [...new Set(response.options)].slice(0, storyActionOptionRange.max);
  return options.length ? text + '\n<行动选项>' + options.join('\n') + '</行动选项>' : text;
}
