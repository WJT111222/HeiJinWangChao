import { HuluThinking } from '../../presets/huluhulu/Thinking';
import { huluReadingId, huluReadingSections } from '../../presets/huluhulu/reading';
import wave1203 from '../../presets/resources/peinture-1203-manifest.json';
import { wave1203ReadingSections, Wave1203Thinking } from '../../presets/wave1203/reading';

const readings = new Map([[huluReadingId, huluReadingSections], [wave1203.id, wave1203ReadingSections]]);
const thinking = new Map([[huluReadingId, HuluThinking], [wave1203.id, Wave1203Thinking]]);

export function presetReadingSections(presetId: string | undefined, narrative: string) {
  return (presetId && readings.get(presetId)?.(narrative)) || [{ kind: 'text' as const, value: narrative }];
}

export function PresetThinking(props: { saveId: string; turnId: string; writingId?: string }) {
  const View = props.writingId && thinking.get(props.writingId);
  return View ? <View {...props} /> : null;
}
