import assert from 'node:assert/strict';
import type { ModuleRecord } from '../../prompts/composer';
import type { AiMessage } from '../../services/ai/protocols';

interface PromptLayout {
  messages: readonly AiMessage[];
  messageSources: string[][];
  modules: ModuleRecord[];
}

// Only for pre-split byte-for-byte goldens. Restore the former envelope and order without changing text.
export function priorPromptLayout({ messages, messageSources, modules }: PromptLayout): Pick<PromptLayout, 'messages' | 'modules'> {
  const stable = messages.findIndex(message => message.content.startsWith('<STABLE_GAME_CONTEXT>\n'));
  if (stable < 0) return { messages, modules };
  const dynamic = messages.findIndex(message => message.content.startsWith('<GAME_CONTEXT>\n'));
  assert.ok(dynamic > stable);
  const fixedFields = messages[stable].content.split('\n')[1].slice(1, -1);
  const turnFields = messages[dynamic].content.split('\n')[1].slice(1, -1);
  const records = new Map(modules.map(module => [module.id, module]));
  const prefix = messages.slice(0, dynamic).flatMap((message, index) => {
    if (index === stable) return [];
    const source = records.get(messageSources[index][0]);
    assert.ok(source, '前缀中的规则须有原始模块记录');
    return [{ message, source }];
  });
  prefix.sort((left, right) => left.source.order - right.source.order || left.source.id.localeCompare(right.source.id));
  return {
    messages: [
      ...prefix.map(item => item.message),
      { role: messages[dynamic].role, content: '<GAME_CONTEXT>\n{' + fixedFields + ',' + turnFields + '}\n</GAME_CONTEXT>' },
      ...messages.slice(dynamic + 1),
    ],
    modules: [...modules].sort((left, right) => left.order - right.order || left.id.localeCompare(right.id)),
  };
}
