import { useContext } from 'react';
import { assistantName } from '../../assistant/character';
import { CharacterAvatar } from './CharacterAvatar';
import { ActiveAssistant } from './useAssistantProfile';
import portrait from './art/fusheng.webp';
import './entry.css';

export function AssistantEntry({ onOpen, className = '' }: { onOpen: () => void; className?: string }) {
  const custom = useContext(ActiveAssistant);
  const name = assistantName(custom);
  return <button type="button" className={'assistant-entry ' + className} aria-haspopup="dialog" aria-label="智能助手"
    aria-description={name} title={name + ' · 智能助手'} onClick={onOpen}>
    <span className="assistant-entry-art" aria-hidden="true">
      {custom ? <CharacterAvatar custom={custom} />
        : <img className="assistant-entry-portrait" src={portrait} width="1024" height="1536" alt="" />}
    </span>
    <span className="assistant-entry-labels" aria-hidden="true">
      <b className="assistant-entry-name">{name}</b>
      <span className="assistant-entry-role">智能助手</span>
    </span>
  </button>;
}
