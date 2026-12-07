import { unwrapCodeFence } from '../../services/validation/codeFence';
import { literaryTags } from './literaryTags';

/** Project the preset's outer tags into the game's existing Story envelope. */
export function wave1203ResponseText(input: string, actions: boolean) {
  const source = unwrapCodeFence(input);
  if (!/<content\s*>/i.test(source)) return input;
  let text = source;
  const take = (name: string) => {
    const pattern = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}\\s*>`, 'gi');
    const matches = [...text.matchAll(pattern)];
    if (matches.length > 1) return undefined;
    if (!matches.length) return '';
    text = text.replace(pattern, '');
    return matches[0][1];
  };
  const plan = take('wave_plan');
  const content = take('content');
  const summary = take('wave_summary');
  const options = take('wave_options');
  if (plan === undefined || content === undefined || summary === undefined || options === undefined || !content) return input;
  let body = content;
  const embedded = new Map<string, { block: string; value: string }>();
  for (const name of ['wave_plan', 'wave_summary', 'wave_options', 'thinking', '短期记忆', '变量规划', '行动选项']) {
    const pattern = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}\\s*>`, 'gi');
    body = body.replace(pattern, (block, value: string) => {
      if (!embedded.has(name)) embedded.set(name, { block, value });
      return '';
    });
  }
  const extras: string[] = [];
  for (const name of literaryTags) {
    const pattern = new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?<\\/${name}\\s*>`, 'gi');
    text = text.replace(pattern, block => { extras.push(block); return ''; });
  }
  // These are owned by the game. They do not create a second clock, weather or physiology record.
  for (const name of ['wave_weather', 'turing_weather', 'wave_physiology']) {
    text = text.replace(new RegExp(`<${name}\\b[^>]*>[\\s\\S]*?<\\/${name}\\s*>`, 'gi'), '');
  }
  const native = (name: string) => {
    const pattern = new RegExp(`<${name}(?:\\s[^>]*)?>[\\s\\S]*?<\\/${name}\\s*>`, 'i');
    const match = pattern.exec(text);
    if (!match) return '';
    text = text.slice(0, match.index) + text.slice(match.index + match[0].length);
    return match[0];
  };
  const thinking = native('thinking') || embedded.get('thinking')?.block
    || (plan || embedded.get('wave_plan')?.value ? `<thinking>${plan || embedded.get('wave_plan')?.value}</thinking>` : '');
  const memory = native('短期记忆') || embedded.get('短期记忆')?.block
    || (summary || embedded.get('wave_summary')?.value ? `<短期记忆>${summary || embedded.get('wave_summary')?.value}</短期记忆>` : '');
  const guide = native('变量规划') || embedded.get('变量规划')?.block || '';
  const nativeChoices = native('行动选项');
  const choices = actions ? nativeChoices || embedded.get('行动选项')?.block
    || (options || embedded.get('wave_options')?.value
      ? `<行动选项>${options || embedded.get('wave_options')?.value}</行动选项>` : '') : '';
  const withoutGameExtras = body.replace(/<(wave_weather|turing_weather|wave_physiology)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/^>\s*\*\*🕰[^\r\n]*<!--wave-clock:[^\r\n]*-->(?:\r?\n)?/gmu, '');
  // Only the authored body and known literary appendices belong in the novel.
  // Unclassified outer text may be a disabled game field or malformed metadata.
  const narrative = [withoutGameExtras.trim(), ...extras].filter(Boolean).join('\n');
  return [thinking, `<正文>${narrative}</正文>`, memory, guide, choices].filter(Boolean).join('\n');
}
