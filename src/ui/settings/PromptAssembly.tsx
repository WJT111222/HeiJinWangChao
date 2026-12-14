import { InjectionDetails } from './WorldbookControls';
import { isStableContextMessage } from '../../prompts/contextMessage';
import { useState } from 'react';
import type { GameState } from '../../domain/state';
import { composeSystemShop } from '../../workflows/systemShop';
import { redactInspection } from '../../services/ai/inspection';
import { browserCredentials } from '../../services/ai/credentials';
import { promptManifest } from '../../prompts/manifest';
import { contextStatistics, estimateTokens } from '../../prompts/statistics';
import type { StagePreview } from '../../prompts/preview';

type Preview = Extract<StagePreview, { ok: true }>;
type ReadablePreview = {
  injection?:Preview['injection'];
  prompt: Pick<Preview['prompt'], 'messages' | 'messageSources'> & {
    modules: Pick<Preview['prompt']['modules'][number], 'id' | 'customized'>[];
  };
  statistics: Preview['statistics'];
};

type AssemblyActions = {
  onEdit: (id: string) => void;
  onLongTerm?: () => void;
  onCopy: (text: string) => void;
};
export function PromptAssembly({ result, onEdit, onLongTerm, onCopy }: AssemblyActions & { result: ReadablePreview }) {
  const [full, setFull] = useState(false);
  const { messages, messageSources, modules } = result.prompt;
  const fullText = () => messages.map((message, index) => '[' + (index + 1) + ' · ' + message.role + ']\n' + message.content).join('\n\n');
  return <>
    {result.injection && <InjectionDetails report={result.injection} offline/>}
    <div className="pm-assembly-tools">
      <div role="group" aria-label="组装阅读方式">
        <button type="button" aria-pressed={!full} onClick={() => setFull(false)}>分块视图</button>
        <button type="button" aria-pressed={full} onClick={() => setFull(true)}>完整视图</button>
      </div>
      <button type="button" onClick={() => onCopy(fullText())}>复制全文</button>
    </div>
    <p className="pm-sub">{messages.length} 条消息 · {result.statistics.characters.toLocaleString()} 字符 · 约 {result.statistics.estimatedTokens.toLocaleString()} Token</p>
    {full ? <pre tabIndex={0} aria-label="完整组装全文">{fullText()}</pre> : <ol className="pm-message-list">
      {messages.map((message, index) => {
        const sources = messageSources[index] ?? [];
        const items = sources.flatMap(id => promptManifest.modules.find(item => item.id === id) ?? []);
        const instructions = sources.includes('player-instructions');
        const name = instructions ? '玩家长期指令' : items.map(item => item.title).join('、') ||
          (message.content.startsWith('<MAIN_WORLDBOOK>') || message.content.startsWith('<PLAYER_WORLDBOOK>') ? '玩家世界书' :
            isStableContextMessage(message.content) ? '固定游戏上下文' :
              message.content.startsWith('<GAME_CONTEXT>') ? '当前存档、人物、记忆与剧情' : '运行时消息');
        const size = estimateTokens(message.content);
        const own = items.length === 1 && modules.find(record => record.id === items[0].id)?.customized;
        return <li key={index} data-prompt-sources={sources.join(' ')}>
          <details>
            <summary><span>{message.role}</span> {name} <small>{items.length === 1 && (own ? '已自定义 · ' : '官方默认 · ')}{Array.from(message.content).length.toLocaleString()} 字符 · 约 {size.estimatedTokens.toLocaleString()} Token</small></summary>
            {items.map(item => <button type="button" key={item.id} onClick={() => onEdit(item.id)}>
              编辑{item.title} · {modules.find(record => record.id === item.id)?.customized ? '已自定义' : '官方默认'}
            </button>)}
            {instructions && onLongTerm && <button type="button" onClick={onLongTerm}>编辑玩家长期指令</button>}
            <pre tabIndex={0}>{message.content}</pre>
          </details>
        </li>;
      })}
    </ol>}
  </>;
}

export async function shopPromptPreview(state: GameState): Promise<ReadablePreview> {
  const { messages, modules } = await composeSystemShop(state);
  return {
    prompt: {
      messages: redactInspection(messages, browserCredentials()),
      messageSources: messages.map(message => modules.filter(module => module.role === message.role).map(module => module.id)),
      modules,
    },
    statistics: contextStatistics(messages),
  };
}
