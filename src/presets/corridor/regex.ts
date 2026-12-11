import { z } from 'zod';
import type { AiMessage } from '../../services/ai/protocols';
import type { LoadedPreset } from '../package';
import readingRules from './reading-rules.json';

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

type Surface = 'prompt' | 'display';
export function applyCorridorRules(text: string, rules: Rule[], role: 'user' | 'assistant', surface: Surface, depth: number) {
  let result = text;
  for (const rule of rules) {
    if (rule.disabled || rule.scriptName === '行动选项美化' ||
        !(surface === 'prompt' ? rule.promptOnly : rule.markdownOnly) || !rule.placement.includes(role === 'user' ? 1 : 2) ||
        (rule.minDepth != null && rule.minDepth >= -1 && depth < rule.minDepth) ||
        (rule.maxDepth != null && rule.maxDepth >= 0 && depth > rule.maxDepth)) continue;
    const literal = /^\/(.*)\/([a-z]*)$/s.exec(rule.findRegex);
    try {
      const expression = literal ? new RegExp(literal[1], literal[2]) : new RegExp(rule.findRegex);
      result = result.replace(expression, rule.replaceString.replace(/\{\{match\}\}/gi, () => '$&'));
    } catch { /* A regex flag unsupported by the browser leaves this piece unchanged. */ }
  }
  return result;
}

export function corridorHistory(messages: AiMessage[], preset: LoadedPreset, summaries?: ReadonlyMap<number, string>) {
  const rules = corridorRules(preset);
  return messages.map((message, index) => {
    if (message.role !== 'user' && message.role !== 'assistant') return message;
    // Tavern counts messages backward from the latest message, including the current action.
    const summary = summaries?.get(index);
    const text = message.role === 'assistant' && summary
      ? `<now_plot>${message.content}</now_plot>\n<summary>${summary}</summary>` : message.content;
    const content = applyCorridorRules(text, rules, message.role, 'prompt', messages.length - 1 - index);
    return { ...message, content };
  });
}

export function corridorReadingText(text: string, depth: number) {
  return applyCorridorRules(text, readingRules, 'assistant', 'display', depth);
}
