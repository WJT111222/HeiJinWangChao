import { HuluThinking } from '../../presets/huluhulu/Thinking';
import { huluReadingId, huluReadingSections } from '../../presets/huluhulu/reading';

const readings = new Map([[huluReadingId, huluReadingSections]]);
const thinking = new Map([[huluReadingId, HuluThinking]]);

export function presetReadingSections(presetId: string | undefined, narrative: string) {
  return (presetId && readings.get(presetId)?.(narrative)) || [{ kind: 'text' as const, value: narrative }];
}

export function PresetThinking(props: { saveId: string; turnId: string; writingId?: string }) {
  const View = props.writingId && thinking.get(props.writingId);
  return View ? <View {...props} /> : null;
}
