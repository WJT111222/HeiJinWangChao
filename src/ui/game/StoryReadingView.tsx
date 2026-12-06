import { memo, useMemo } from 'react';
import { narrativeCharacterCount } from '../../domain/storyContent';
import { parseStoryReading } from './storyReading';
import huluhulu from '../../presets/huluhulu/manifest.json';

export function StoryReading({ narrative, protagonistName, presetId }: { narrative: string; protagonistName: string; presetId?: string }) {
  const sections = useMemo(() => {
    const parts: Array<{ kind: 'text'; value: string } | { kind: 'status' | 'theater'; value: string }> = [];
    if (presetId !== huluhulu.id) return [{ kind: 'text' as const, value: narrative }];
    const visible = narrative.replace(/<(thinking|think|thought|cot)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
    const tags = /<(scene_status|mini_theater)\s*>([\s\S]*?)<\/\1\s*>/gi;
    let start = 0, match: RegExpExecArray | null;
    while ((match = tags.exec(visible))) {
      if (match.index > start) parts.push({ kind: 'text', value: visible.slice(start, match.index) });
      parts.push({ kind: match[1].toLowerCase() === 'scene_status' ? 'status' : 'theater', value: match[2] });
      start = tags.lastIndex;
    }
    if (start < visible.length || !parts.length) parts.push({ kind: 'text', value: visible.slice(start) });
    return parts;
  }, [narrative, presetId]);
  return <div className="story-reading">
    {sections.map((section, part) => section.kind === 'status'
      ? <div className="hulu-scene-status" key={part}>📊 {section.value.trim()}</div>
      : section.kind === 'theater'
        ? <details className="hulu-mini-theater" key={part}><summary>🎭 番外小剧场</summary><div>{section.value.trim()}</div></details>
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
