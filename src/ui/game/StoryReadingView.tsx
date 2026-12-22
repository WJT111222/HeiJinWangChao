import { memo } from 'react';
import { narrativeCharacterCount } from '../../domain/storyContent';
import { ImageAvatar } from '../images/ImageGallery';
import { parseStoryReading } from './storyReading';
import { presetReadingSections } from './presetPresentation';

export type StorySpeakerNpc = {
  id: string;
  name: string;
  aliases?: readonly string[];
  formerNames?: readonly string[];
};

export interface SpeakerResolutionOptions {
  /** 可靠绑定到当前展示回合的 NPC ID 集合；非空时仅在该集合内解析，避免跨回合或更名串用。 */
  turnNpcIds?: ReadonlySet<string>;
  /** 已退场/删除人物的历史姓名集合；在缺少回合身份绑定时用于避免同名误匹配。 */
  formerNames?: ReadonlySet<string>;
}

function matchSpeakerInPool(speaker: string, pool: ReadonlyArray<StorySpeakerNpc>) {
  const byName = pool.filter((n) => n.name.trim() === speaker);
  if (byName.length === 1) return { kind: 'npc' as const, id: byName[0].id };
  if (byName.length > 1) return undefined;
  const byAlias = pool.filter((n) => n.aliases?.some((alias) => alias.trim() === speaker));
  return byAlias.length === 1 ? { kind: 'npc' as const, id: byAlias[0].id } : undefined;
}

export function resolveSpeakerAvatar(
  speaker: string,
  isProtagonist: boolean,
  protagonistId?: string,
  npcs?: ReadonlyArray<StorySpeakerNpc>,
  options?: SpeakerResolutionOptions,
): { kind: 'player' | 'npc'; id: string } | undefined {
  if (isProtagonist) return protagonistId ? { kind: 'player', id: protagonistId } : undefined;
  const target = speaker.trim();
  if (!target || !npcs?.length) return undefined;
  if (options?.turnNpcIds && options.turnNpcIds.size > 0) {
    const turnPool = npcs.filter((n) => options.turnNpcIds!.has(n.id));
    return matchSpeakerInPool(target, turnPool);
  }
  if (options?.formerNames?.has(target)) return undefined;
  const matched = matchSpeakerInPool(target, npcs);
  if (!matched) return undefined;
  if (npcs.some((n) => n.id !== matched.id && n.formerNames?.some((name) => name.trim() === target))) {
    return undefined;
  }
  return matched;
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
  turnNpcIds,
  formerNames,
  presetId,
  depth,
}: {
  narrative: string;
  protagonistName: string;
  protagonistId?: string;
  npcs?: ReadonlyArray<StorySpeakerNpc>;
  turnNpcIds?: ReadonlySet<string>;
  formerNames?: ReadonlySet<string>;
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
        const avatar = resolveSpeakerAvatar(block.speaker, block.isProtagonist, protagonistId, npcs, {
          turnNpcIds,
          formerNames,
        });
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
