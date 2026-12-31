import { z } from 'zod';
import type { AiMessage } from '../../services/ai/protocols';
import type { LoadedPreset } from '../package';
import readingRules from './reading-rules.json';
import latestRules from './reading-rules-091-3.json';
import latest from './manifest-091-3.json';
import original from './manifest.json';

const rule = z.object({
  scriptName: z.string(), disabled: z.boolean().optional(),
  findRegex: z.string(), replaceString: z.string(),
  placement: z.array(z.number()), promptOnly: z.boolean().optional(), markdownOnly: z.boolean().optional(),
  minDepth: z.number().nullable().optional(), maxDepth: z.number().nullable().optional(),
});
const binding = z.object({ RegexBinding: z.object({ regexes: z.array(rule) }) });
type Rule = z.infer<typeof rule>;

export function corridorRules(preset: LoadedPreset): Rule[] {
  const extensions = preset.data.extensions;
  // In SillyTavern 1.13.5+, SPreset reads the nonempty native list in its original order.
  // It restores the old binding list only when the native list is empty.
  if (extensions?.regex_scripts?.length) return z.array(rule).parse(extensions.regex_scripts);
  const legacy = binding.safeParse(extensions?.SPreset);
  return legacy.success ? legacy.data.RegexBinding.regexes : [];
}

// Older iPhone WebKit cannot compile lookbehind. Match only the two exact
// bundled expressions; similarly named player rules keep their own semantics.
const thinkingRule = '/<!--\\s*(?:charThink\\b|jp\\s*:)[\\s\\S]*?-->|<thinking\\b[^>]*>[\\s\\S]*?<\\/thinking>|(?:^|(?<=<\\/thinking>))(?:(?!<\\/?thinking\\b)[\\s\\S])*?<\\/thinking>/gi';
function withoutThinking(text: string) {
  const complete = /<!--\s*(?:charThink\b|jp\s*:)[\s\S]*?-->|<thinking\b[^>]*>[\s\S]*?<\/thinking>/iy;
  const tail = /(?:(?!<\/?thinking\b)[\s\S])*?<\/thinking>/iy;
  let result = '', start = 0;
  for (let i = 0; i < text.length;) {
    complete.lastIndex = tail.lastIndex = i;
    const afterClose = i === 0 || text.slice(i - 11, i).toLowerCase() === '</thinking>';
    const match = complete.exec(text) ?? (afterClose ? tail.exec(text) : null);
    if (!match) { i++; continue; }
    result += text.slice(start, i);
    i += match[0].length;
    start = i;
  }
  return result + text.slice(start);
}

type Surface = 'prompt' | 'display';
export function applyCorridorRules(text: string, rules: Rule[], role: 'user' | 'assistant', surface: Surface, depth: number, presetId?: string) {
  let result = text;
  for (const rule of rules) {
    if (rule.disabled || rule.scriptName === '行动选项美化' ||
        !(surface === 'prompt' ? rule.promptOnly : rule.markdownOnly) || !rule.placement.includes(role === 'user' ? 1 : 2) ||
        (rule.minDepth != null && rule.minDepth >= -1 && depth < rule.minDepth) ||
        (rule.maxDepth != null && rule.maxDepth >= 0 && depth > rule.maxDepth)) continue;
    // The native action rule has a space after its flags. Only remove
    // whitespace outside the literal. Retain 086's historical interpretation.
    const literal = /^\/(.*)\/([a-z]*)$/s.exec(presetId === original.id ? rule.findRegex : rule.findRegex.trimEnd());
    try {
      const expression = literal ? new RegExp(literal[1], literal[2]) : new RegExp(rule.findRegex);
      result = result.replace(expression, rule.replaceString.replace(/\{\{match\}\}/gi, () => '$&'));
    } catch {
      if (rule.findRegex === latestRules[0].findRegex)
        result = result.replace(/`[^`\n]*`/g, part => part.replace(/<(?=\/?[A-Za-z_])/g, rule.replaceString));
      else if (rule.findRegex === thinkingRule && !rule.replaceString) result = withoutThinking(result);
    }
  }
  return result;
}

export function corridorHistory(messages: AiMessage[], preset: LoadedPreset, summaries?: ReadonlyMap<number, string>) {
  const rules = corridorRules(preset);
  return messages.map((message, index) => {
    if (message.role !== 'user' && message.role !== 'assistant') return preset.definition.id === latest.id ? { ...message } : message;
    // Tavern counts messages backward from the latest message, including the current action.
    const summary = summaries?.get(index);
    const text = message.role === 'assistant' && summary
      ? `<now_plot>${message.content}</now_plot>\n<summary>${summary}</summary>` : message.content;
    const content = applyCorridorRules(text, rules, message.role, 'prompt', messages.length - 1 - index, preset.definition.id);
    return { ...message, content };
  });
}

export function corridorReadingText(text: string, depth: number, presetId?: string) {
  // The game renders prose and planning separately, without running the
  // Tavern HTML widgets or loading their external assets.
  return applyCorridorRules(text, presetId === latest.id ? latestRules : readingRules, 'assistant', 'display', depth, presetId);
}
