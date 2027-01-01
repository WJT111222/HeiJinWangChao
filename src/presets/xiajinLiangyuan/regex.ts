import { z } from 'zod';
import type { AiMessage } from '../../services/ai/protocols';
import type { LoadedPreset } from '../package';
import reading from './reading-rules.json';

// A small, synchronous reading projection is needed for old journal pages even
// when the preset isn't loaded. The three HTML replacement templates are absent.
const ruleSchema = z.looseObject({
  id: z.string(), findRegex: z.string(), replaceString: z.string(), placement: z.array(z.number()),
  disabled: z.boolean(), promptOnly: z.boolean(), markdownOnly: z.boolean(),
  minDepth: z.number().nullable(), maxDepth: z.number().nullable(),
  substituteRegex: z.number(), trimStrings: z.array(z.string()),
});
type Rule = z.infer<typeof ruleSchema>;
const binding = z.object({ RegexBinding: z.object({ regexes: z.array(ruleSchema) }) });

export function xiajinRules(preset: LoadedPreset): Rule[] {
  const ext = preset.data.extensions;
  // SPreset on ST 1.13.5+ prefers a nonempty native list. SPresetSettings
  // duplicates the binding, so it never provides a second pass.
  if (ext?.regex_scripts?.length) return z.array(ruleSchema).parse(ext.regex_scripts);
  return binding.safeParse(ext?.SPreset).data?.RegexBinding.regexes ?? [];
}

export const manuscript = '您好，这是约定的稿件，请查收：';
const ordinal = [...'一二三四五六'].map(n => '第' + n + '个选项');
const legacy = [...'①②③④⑤⑥'];
const indexById = new Map(reading.map((row, i) => [row.id, i]));

// Do not run a greedy dot-star search over long replies without a closing
// marker, or backtrack through the six chained option captures.
function afterPlanning(text: string) {
  let end = 0;
  for (const close of ['</thinking>', '</planning>', manuscript]) {
    const at = text.lastIndexOf(close);
    if (at !== -1) end = Math.max(end, at + close.length);
  }
  return text.slice(end);
}

function sixOptions(text: string, names: string[]) {
  const start = text.indexOf('<' + names[0] + '>');
  if (start < 0) return;
  let end = start;
  const options: string[] = [];
  for (const name of names) {
    const open = text.indexOf('<' + name + '>', end);
    if (open < 0) return;
    const from = open + name.length + 2;
    const close = text.indexOf('</' + name + '>', from);
    if (close < 0) return;
    options.push(text.slice(from, close));
    end = close + name.length + 3;
  }
  return { options, text: text.slice(0, start) + text.slice(end) };
}

// React receives plain text only, never executable markup or event attributes.
function plain(text: string) {
  return text.replace(/<!--.*?-->/gs, '')
    .replace(/<(script|style|iframe)\b[^>]*>.*?(?:<\/\1\s*>|$)/gis, '')
    .replace(/<\/?[a-z][^<>]*>/gi, '').trim();
}

type Surface = 'display' | 'prompt' | 'metadata';
export function applyXiajinRules(input: string, rules: Rule[], role: 'assistant' | 'user', surface: Surface, depth: number) {
  let text = input, status = '';
  let options: string[] = [];
  for (const rule of rules) {
    if (rule.disabled || !rule.placement.includes(role === 'user' ? 1 : 2)
      || !(surface === 'prompt' ? rule.promptOnly : rule.markdownOnly)
      || (rule.minDepth != null && rule.minDepth >= 0 && depth < rule.minDepth)
      || (rule.maxDepth != null && rule.maxDepth >= 0 && depth > rule.maxDepth)) continue;
    const index = indexById.get(rule.id);
    // Only separate side channels on the way into Story. Stylistic replacements
    // run independently on the reading and outgoing copies, never on stored prose.
    if (surface === 'metadata' && index !== 3 && index !== 4 && index !== 9 && index !== 10 && index !== 11) continue;
    switch (index) {
      case 0:
      case 2:
        text = afterPlanning(text);
        break;
      case 3:
        text = text.replace(/<suggestions>(.*?)<\/suggestions>/si, (_, body: string) => {
          options = body.split(/\r?\n/).map(line => plain(line).replace(/^\d+[.、．)]\s*/, '')).filter(Boolean);
          return '';
        });
        break;
      case 5:
        if (!/^\s*<reader-request>.*<\/reader-request>\s*$/s.test(text)) text = text.replace(/(.*)/s, rule.replaceString);
        break;
      case 9:
        text = text.replace(/<状态栏[^>]*>(.*?)<\/状态栏\s*>/gs, (_, body: string) => {
          status ||= plain(body);
          return '';
        });
        break;
      case 10:
      case 11: {
        const match = sixOptions(text, rule.findRegex.startsWith('/<①>') ? legacy : ordinal);
        if (match) {
          if (index === 10 && !options.length) options = match.options.map(plain).filter(Boolean);
          text = match.text;
        }
        break;
      }
      case 1:
      case 4:
      case 6:
      case 7:
      case 8:
      case 12:
      case 13: {
        // The package uses neither macro substitution nor capture trimming.
        const literal = /^\/(.*)\/([a-z]*)$/s.exec(rule.findRegex)!;
        text = text.replace(new RegExp(literal[1], literal[2]), rule.replaceString);
        break;
      }
    }
  }
  return { text, status, options };
}

export function xiajinMetadata(text: string) {
  return applyXiajinRules(text, reading, 'assistant', 'metadata', 0);
}

export function xiajinReadingText(text: string, depth = 0) {
  return applyXiajinRules(text, reading, 'assistant', 'display', depth).text;
}

export function xiajinHistory(messages: AiMessage[], preset: LoadedPreset) {
  const rules = xiajinRules(preset);
  return messages.map((message, index) => {
    if (message.role !== 'user' && message.role !== 'assistant') return message;
    const depth = messages.length - 1 - index;
    const content = applyXiajinRules(message.content, rules, message.role, 'prompt', depth).text;
    return { ...message, content };
  });
}
