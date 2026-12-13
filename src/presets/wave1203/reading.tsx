import { useSyncExternalStore } from 'react';
import { storyInspections } from '../../services/ai/storyInspection';
import manifest from '../resources/peinture-1203-manifest.json';
import { literaryTags } from './literaryTags';
import './reading.css';

const labels: Record<string, string> = {
  wave_mind: '人物心声', wave_review: '成稿回看', wave_comment: '浪潮插话',
  wave_parallel: '平行世界', wave_chat: '与浪潮聊聊', wave_translation: '双语对白',
};

export function wave1203ReadingSections(narrative: string) {
  const sections: Array<{ kind: 'text'; value: string } | { kind: 'special'; streamLength: number; content: React.ReactNode }> = [];
  const pattern = new RegExp(`<(${literaryTags.join('|')})\\b[^>]*>([\\s\\S]*?)<\\/\\1\\s*>`, 'gi');
  let start = 0;
  for (const match of narrative.matchAll(pattern)) {
    if (match.index > start) sections.push({ kind: 'text', value: narrative.slice(start, match.index) });
    sections.push({ kind: 'special', streamLength: match[2].length, content: <details className="wave1203-appendix"><summary>{labels[match[1].toLowerCase()]}</summary>
      <p className="prose">{match[2].trim()}</p></details> });
    start = match.index + match[0].length;
  }
  if (start < narrative.length || !sections.length) sections.push({ kind: 'text', value: narrative.slice(start) });
  return sections;
}

export function Wave1203Thinking({ saveId, turnId, writingId }: { saveId: string; turnId: string; writingId?: string }) {
  return writingId === manifest.id ? <LiteraryThinking saveId={saveId} turnId={turnId} /> : null;
}

export function LiteraryThinking({ saveId, turnId }: { saveId: string; turnId: string }) {
  const records = useSyncExternalStore(storyInspections.subscribe, storyInspections.getSnapshot);
  const record = records.find(row => row.saveId === saveId && row.turnId === turnId && row.status === 'saved');
  if (!record?.planning && !record?.nativeReasoning) return null;
  return <details className="wave1203-thinking"><summary>展开本次思考</summary>
    {record.planning && <section><h4>创作提纲</h4><p className="prose">{record.planning}</p></section>}
    {record.nativeReasoning && <section><h4>供应商公开思考</h4><p className="prose">{record.nativeReasoning}</p></section>}
  </details>;
}
