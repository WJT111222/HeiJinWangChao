import { useSyncExternalStore } from 'react';
import huluhulu from '../../presets/huluhulu/manifest.json';
import { readPresetSettings } from '../../presets/settings';
import { assistantView } from '../../presets/tavern/hostState';
import { storyInspections } from '../../services/ai/storyInspection';

/** The preset's show-thinking choice uses the game's source-separated, temporary reading data. */
export function HuluThinking({ saveId, turnId, writingId }: { saveId: string; turnId: string; writingId?: string }) {
  useSyncExternalStore(assistantView.subscribe, assistantView.snapshot);
  const records = useSyncExternalStore(storyInspections.subscribe, storyInspections.getSnapshot);
  if (writingId !== huluhulu.id) return null;
  let enabled: boolean;
  try { enabled = readPresetSettings().packages[huluhulu.id]?.entries['show-thinking']?.enabled === true; }
  catch { return null; }
  if (!enabled) return null;
  const record = records.find(row => row.saveId === saveId && row.turnId === turnId && row.status === 'saved');
  if (!record?.planning && !record?.nativeReasoning) return null;
  return <details className="hulu-thinking"><summary>展开本次思考</summary>
    {record.planning && <section><h4>创作提纲</h4><p className="prose">{record.planning}</p></section>}
    {record.nativeReasoning && <section><h4>供应商公开思考</h4><p className="prose">{record.nativeReasoning}</p></section>}
  </details>;
}
