import { officialAssistant } from '../../assistant/character';
import { Icon } from './Icon';
import { Emblem } from './Introduction';
import type { useAssistant } from './useAssistant';

type Chat = ReturnType<typeof useAssistant>;

export function Conversations({ chat, dismiss }: { chat: Chat; dismiss?: () => void }) {
  const select = (id: string) => {
    if (id !== chat.current?.id) chat.select(id);
    dismiss?.();
  };
  return <nav className="fs-sessions" aria-label="历史会话">
    {!dismiss && <div className="fs-autograph"><Emblem /><strong title={chat.name}>{chat.name}</strong><span>{chat.custom ? '自定义助手' : officialAssistant.title}</span></div>}
    <button className="fs-new" disabled={!chat.ready} onClick={() => select('')}><Icon name="plus" />新建会话</button>
    <div className="fs-section-name">历史会话 <span>{chat.threads.length}</span></div>
    <div className="fs-thread-list">
      {chat.threads.map(({ id, title, updatedAt, turns }) => <button key={id} aria-current={id === chat.current?.id}
        aria-label={title} title={title} onClick={() => select(id)}>
        <span>{title}</span>
        <small>{new Date(updatedAt).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })} · {turns.length} 轮对话</small>
      </button>)}
      {chat.ready && !chat.threads.length && <p>这里还没有对话。<br />发送第一条消息后，就能在这里找到它。</p>}
    </div>
    {chat.current && <button className="fs-clear" aria-label="清除会话" onClick={() => { chat.clear(); dismiss?.(); }}>
      <Icon name="clear" />清除当前会话
    </button>}
    <div className="fs-current-model"><Icon name="model" /><span>{chat.model}</span></div>
  </nav>;
}
