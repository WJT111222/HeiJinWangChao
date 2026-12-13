import { HuluThinking } from '../../presets/huluhulu/Thinking';
import { huluReadingId, huluReadingSections } from '../../presets/huluhulu/reading';
import wave1203 from '../../presets/resources/peinture-1203-manifest.json';
import { LiteraryThinking, wave1203ReadingSections, Wave1203Thinking } from '../../presets/wave1203/reading';
import corridor from '../../presets/corridor/manifest.json';
import { corridorReadingText } from '../../presets/corridor/regex';
import { parseStoryReading, storyReadingPosition } from './storyReading';

const readings = new Map([[huluReadingId, huluReadingSections], [wave1203.id, wave1203ReadingSections]]);
const thinking = new Map([[huluReadingId, HuluThinking], [wave1203.id, Wave1203Thinking], [corridor.id, LiteraryThinking]]);

export function presetReadingSections(presetId: string | undefined, narrative: string, depth = 0) {
  if (presetId === corridor.id) return [{ kind: 'text' as const, value: corridorReadingText(narrative, depth) }];
  return (presetId && readings.get(presetId)?.(narrative)) || [{ kind: 'text' as const, value: narrative }];
}

// Translate the stream's character offset using the same display rules as StoryReading.
// Only the first transition into the draft needs this conversion.
export function presetReadingPosition(presetId: string, narrative: string, index: number) {
  if (presetId === corridor.id) {
    const prefix = corridorReadingText(narrative.slice(0, index), 0);
    return storyReadingPosition(corridorReadingText(narrative, 0), prefix.length);
  }
  if (presetId !== wave1203.id) return;
  let paragraph = 0;
  for (const section of wave1203ReadingSections(narrative)) {
    if (section.kind === 'special') {
      // The stream shows the contents without tags. A collapsed appendix has
      // no visible prose, so anchor readers inside it to the next paragraph.
      index = Math.max(0, index - section.streamLength);
    } else if (index < section.value.length) {
      const position = storyReadingPosition(section.value, index);
      return { paragraph: paragraph + position.paragraph, index: position.index };
    } else {
      index -= section.value.length;
      paragraph += parseStoryReading(section.value, '').length;
    }
  }
}

export function PresetThinking(props: { saveId: string; turnId: string; writingId?: string }) {
  const View = props.writingId && thinking.get(props.writingId);
  return View ? <View {...props} /> : null;
}
