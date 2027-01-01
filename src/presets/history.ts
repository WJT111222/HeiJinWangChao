import type { LoadedPreset } from './package';
import type { AiMessage } from '../services/ai/protocols';
import { isCorridor } from './corridor/versions';
import { corridorHistory } from './corridor/regex';
import { xiajinId } from './xiajinLiangyuan/config';
import { xiajinHistory } from './xiajinLiangyuan/regex';

type HistoryTransform = (messages: AiMessage[], preset: LoadedPreset) => AiMessage[];
const transforms = new Map<string, HistoryTransform>();
export function setHistoryTransform(id: string, transform?: HistoryTransform) {
  if (transform) transforms.set(id, transform);
  else transforms.delete(id);
}

// The bundled rule ignores an opening <think> immediately inside an HTML
// comment. Older WebKit cannot compile its negative lookbehind.
const thinkBody = /<think(?:\s[^>]*)?>(?:(?!(?:<think_nya|<report_nya))[\s\S])*?(?:<\/think>(?!\s*-->)|(?=<(?:think_nya|report_nya)~?>))\s*/gi;
const bundledThinkRule = '/(?<!<!--\\s*)' + thinkBody.source + '/gi';
function trimExtraThinking(content: string) {
  const pattern = new RegExp(thinkBody);
  let retained = '', end = 0;
  for (let match = pattern.exec(content); match; match = pattern.exec(content)) {
    let before = match.index;
    while (before > 0 && /\s/u.test(content[before - 1])) before--;
    if (content.slice(before - 4, before) === '<!--') {
      // Search again from inside the excluded match for any nested valid tags.
      pattern.lastIndex = match.index + 1;
      continue;
    }
    retained += content.slice(end, match.index);
    end = pattern.lastIndex;
  }
  return retained + content.slice(end);
}

export function historyForSending(messages: AiMessage[], preset: LoadedPreset, summaries?: ReadonlyMap<number, string>): AiMessage[] {
  // A preset may project continuity into the outgoing copy. Saved journal pages stay untouched.
  const transform = transforms.get(preset.definition.id);
  const outbound = transform ? transform(structuredClone(messages), preset) : messages;
  if (preset.definition.id === xiajinId) return xiajinHistory(outbound, preset);
  if (isCorridor(preset.definition.id)) return corridorHistory(outbound, preset, summaries);
  const rules = (preset.data.extensions?.regex_scripts ?? [])
    .filter((rule) => !rule.disabled && rule.promptOnly && rule.placement.includes(2))
    .map((rule) => {
      const parsed = /^\/(.*)\/([a-z]*)$/s.exec(rule.findRegex);
      if (rule.substituteRegex || rule.trimStrings?.length) throw new Error('不支持该发送正则的宏或裁剪选项');
      if (rule.findRegex === bundledThinkRule && rule.replaceString === '')
        return { rule, replace: trimExtraThinking };
      const regex = parsed ? new RegExp(parsed[1], parsed[2]) : new RegExp(rule.findRegex);
      const replacement = rule.replaceString.replace(/\{\{match\}\}/gi, () => '$&');
      return { rule, replace: (content: string) => content.replace(regex, replacement) };
    });
  return outbound.map((m, index) => {
    if (m.role !== 'assistant') return m;
    let content = m.content;
    const depth = outbound.length - 1 - index;
    for (const { rule, replace } of rules) {
      if (
        (rule.minDepth != null && rule.minDepth >= 0 && depth < rule.minDepth) ||
        (rule.maxDepth != null && rule.maxDepth >= 0 && depth > rule.maxDepth)
      )
        continue;
      content = replace(content);
    }
    return { ...m, content };
  });
}
