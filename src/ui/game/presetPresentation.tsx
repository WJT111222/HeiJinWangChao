import { HuluThinking } from '../../presets/huluhulu/Thinking';
import { huluReadingId, huluReadingSections } from '../../presets/huluhulu/reading';
import wave1203 from '../../presets/resources/peinture-1203-manifest.json';
import { LiteraryThinking, wave1203ReadingSections, Wave1203Thinking } from '../../presets/wave1203/reading';
import corridor from '../../presets/corridor/manifest.json';
import { corridorReadingText } from '../../presets/corridor/regex';

const readings = new Map([[huluReadingId, huluReadingSections], [wave1203.id, wave1203ReadingSections]]);
const thinking = new Map([[huluReadingId, HuluThinking], [wave1203.id, Wave1203Thinking], [corridor.id, LiteraryThinking]]);

export function presetReadingSections(presetId: string | undefined, narrative: string, depth = 0) {
  if (presetId === corridor.id) return [{ kind: 'text' as const, value: corridorReadingText(narrative, depth) }];
  return (presetId && readings.get(presetId)?.(narrative)) || [{ kind: 'text' as const, value: narrative }];
}

export function PresetThinking(props: { saveId: string; turnId: string; writingId?: string }) {
  const View = props.writingId && thinking.get(props.writingId);
  return View ? <View {...props} /> : null;
}
