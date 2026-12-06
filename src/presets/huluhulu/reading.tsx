import type { ReactNode } from 'react';
import manifest from './manifest.json';

export function huluReadingSections(narrative: string) {
  const parts: Array<{ kind: 'text'; value: string } | { kind: 'special'; content: ReactNode }> = [];
  const visible = narrative.replace(/<(thinking|think|thought|cot)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const tags = /<(scene_status|mini_theater)\s*>([\s\S]*?)<\/\1\s*>/gi;
  let start = 0, match: RegExpExecArray | null;
  while ((match = tags.exec(visible))) {
    if (match.index > start) parts.push({ kind: 'text', value: visible.slice(start, match.index) });
    const value = match[2].trim();
    parts.push({ kind: 'special', content: match[1].toLowerCase() === 'scene_status'
      ? <div className="hulu-scene-status">📊 {value}</div>
      : <details className="hulu-mini-theater"><summary>🎭 番外小剧场</summary><div>{value}</div></details> });
    start = tags.lastIndex;
  }
  if (start < visible.length || !parts.length) parts.push({ kind: 'text', value: visible.slice(start) });
  return parts;
}

export const huluReadingId = manifest.id;
