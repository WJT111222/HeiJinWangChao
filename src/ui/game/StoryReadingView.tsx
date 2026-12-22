import { memo } from 'react';
import { narrativeCharacterCount } from '../../domain/storyContent';
import { ImageAvatar } from '../images/ImageGallery';
import { parseStoryReading } from './storyReading';
import { presetReadingSections } from './presetPresentation';

export type StorySpeakerNpc = {
  id: string;
  name: string;
  aliases?: readonly string[];
  onScene?: boolean;
};

export function resolveSpeakerAvatar(
  speaker: string,
  isProtagonist: boolean,
  protagonistId?: string,
  npcs?: ReadonlyArray<StorySpeakerNpc>,
): { kind: 'player' | 'npc'; id: string } | undefined {
  if (isProtagonist) return protagonistId ? { kind: 'player', id: protagonistId } : undefined;
  const target = speaker.trim();
  if (!target || !npcs?.length) return undefined;
  const byName = npcs.filter((n) => n.name.trim() === target);
  const candidates = byName.length
    ? byName
    : npcs.filter((n) => n.aliases?.some((alias) => alias.trim() === target));
  if (candidates.length === 1) return { kind: 'npc', id: candidates[0].id };
  if (candidates.length > 1) {
    const present = candidates.filter((n) => n.onScene);
    if (present.length === 1) return { kind: 'npc', id: present[0].id };
  }
  return undefined;
}

export function PlayerAction({ action, protagonistName }: { action?: string; protagonistName: string }) {
  if (!action) return null;
  return <div className="player-action" role="group" aria-label={`${protagonistName}的行动`}>
    <span className="player-action-label">{protagonistName} · 行动</span>
    <div className="player-action-text">{action}</div>
  </div>;
}

export function StoryReading({
  narrative,
  protagonistName,
  protagonistId,
  npcs,
  presetId,
  depth,
}: {
  narrative: string;
  protagonistName: string;
  protagonistId?: string;
  npcs?: ReadonlyArray<StorySpeakerNpc>;
  presetId?: string;
  depth?: number;
}) {
  const sections = presetReadingSections(presetId, narrative, depth);
  return <div className="story-reading">
    {sections.map((section, part) => section.kind === 'special'
      ? <div key={part}>{section.content}</div>
      : parseStoryReading(section.value, protagonistName).map((block, index) => {
        if (block.kind !== 'dialogue') {
          return <p className="prose story-narration" key={`${part}-${index}`}>{block.kind === 'plain' ? block.text : block.text.trim()}</p>;
        }
        const letter = Array.from(block.speaker)[0];
        const avatar = resolveSpeakerAvatar(block.speaker, block.isProtagonist, protagonistId, npcs);
        return (
          <div className={`story-dialogue${block.isProtagonist ? ' story-dialogue-hero' : ''}`} key={`${part}-${index}`}>
            <span className="avatar story-avatar" aria-hidden="true">
              {avatar ? <ImageAvatar kind={avatar.kind} id={avatar.id} interactive={false}>{letter}</ImageAvatar> : letter}
            </span>
            <div className="story-speech">
              <p className="story-speaker">{block.speaker}</p>
              <p className="prose story-bubble">{block.text.trim()}</p>
            </div>
          </div>
        );
      }))}
  </div>;
}

const wordNumber = new Intl.NumberFormat('zh-CN');

export const StoryWordCount = memo(function StoryWordCount({ narrative, minimum }: { narrative: string; minimum?: number }) {
  return <p className="story-word-count">
    本回合正文 · {wordNumber.format(narrativeCharacterCount(narrative))} 字{minimum !== undefined && ` / 最低 ${wordNumber.format(minimum)} 字`}
  </p>;
});
