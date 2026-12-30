import { HuluThinking } from '../../presets/huluhulu/Thinking';
import { huluIds } from '../../presets/huluhulu/versions';
import { huluReadingSections } from '../../presets/huluhulu/reading';
import { waveFormatIds } from '../../presets/wave1203/versions';
import { LiteraryThinking, wave1203ReadingSections } from '../../presets/wave1203/reading';
import { isCorridor, corridorIds } from '../../presets/corridor/versions';
import { corridorReadingText } from '../../presets/corridor/regex';
import { parseStoryReading, storyReadingPosition } from './storyReading';

const readings = new Map(huluIds.map(id => [id, huluReadingSections] as const));
const thinking = new Map(huluIds.map(id => [id, HuluThinking] as const));
for (const id of corridorIds) thinking.set(id, LiteraryThinking);
for (const id of waveFormatIds) {
  readings.set(id, wave1203ReadingSections);
  thinking.set(id, LiteraryThinking);
}

export function presetReadingSections(presetId: string | undefined, narrative: string, depth = 0) {
  if (isCorridor(presetId)) return [{ kind: 'text' as const, value: corridorReadingText(narrative, depth, presetId) }];
  return (presetId && readings.get(presetId)?.(narrative)) || [{ kind: 'text' as const, value: narrative }];
}

// Translate the stream's character offset using the same display rules as StoryReading.
// Only the first transition into the draft needs this conversion.
export function presetReadingPosition(presetId: string, narrative: string, index: number) {
  if (isCorridor(presetId)) {
    const prefix = corridorReadingText(narrative.slice(0, index), 0, presetId);
    return storyReadingPosition(corridorReadingText(narrative, 0, presetId), prefix.length);
  }
  if (!waveFormatIds.includes(presetId)) return;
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
