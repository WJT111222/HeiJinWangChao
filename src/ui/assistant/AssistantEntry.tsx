import mascot from './art/fusheng-entry.webp';
import './entry.css';

export function AssistantEntry({ onOpen, className = '' }: { onOpen: () => void; className?: string }) {
  return <button type="button" className={'assistant-entry ' + className} aria-haspopup="dialog" aria-label="智能助手" title="浮生 · 智能助手" onClick={onOpen}>
    <img className="assistant-mascot" src={mascot} width="192" height="192" alt="" />
    <b className="assistant-nameplate">浮生</b>
    <span>智能助手</span>
  </button>;
}
