import { memo } from 'react';
import { narrativeCharacterCount } from '../../domain/storyContent';
import { parseStoryReading } from './storyReading';
import { presetReadingSections } from './presetPresentation';

export function PlayerAction({ action, protagonistName }: { action?: string; protagonistName: string }) {
  if (!action) return null;
  return <div className="player-action" role="group" aria-label={`${protagonistName}的行动`}>
    <span className="player-action-label">{protagonistName} · 行动</span>
    <div className="player-action-text">{action}</div>
  </div>;
}

export function StoryReading({ narrative, protagonistName, presetId, depth }: { narrative: string; protagonistName: string; presetId?: string; depth?: number }) {
  const sections = presetReadingSections(presetId, narrative, depth);
  return <div className="story-reading">
    {sections.map((section, part) => section.kind === 'special'
      ? <div key={part}>{section.content}</div>
      : parseStoryReading(section.value, protagonistName).map((block, index) => block.kind === 'dialogue' ? (
      <div className={`story-dialogue${block.isProtagonist ? ' story-dialogue-hero' : ''}`} key={`${part}-${index}`}>
        <span className="avatar story-avatar" aria-hidden="true">{Array.from(block.speaker)[0]}</span>
        <div className="story-speech">
          <p className="story-speaker">{block.speaker}</p>
          <p className="prose story-bubble">{block.text.trim()}</p>
        </div>
      </div>
    ) : <p className="prose story-narration" key={`${part}-${index}`}>{block.kind === 'plain' ? block.text : block.text.trim()}</p>))}
  </div>;
}

const wordNumber = new Intl.NumberFormat('zh-CN');

export const StoryWordCount = memo(function StoryWordCount({ narrative, minimum }: { narrative: string; minimum?: number }) {
  return <p className="story-word-count">
    本回合正文 · {wordNumber.format(narrativeCharacterCount(narrative))} 字{minimum !== undefined && ` / 最低 ${wordNumber.format(minimum)} 字`}
  </p>;
});
