import mascot from './art/fusheng-entry.webp';
import './entry.css';

export function AssistantEntry({ onOpen, className = '' }: { onOpen: () => void; className?: string }) {
  return <button className={'assistant-entry ' + className} aria-haspopup="dialog" title="浮生 · 智能助手" onClick={onOpen}>
    <img className="assistant-mascot" src={mascot} width="48" height="48" alt="" />
    <span>智能助手</span>
  </button>;
}
