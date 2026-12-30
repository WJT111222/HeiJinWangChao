import { waveFormatIds } from './wave1203/versions';
import { wave1203StreamTags } from './wave1203/streaming';
import corridor from './corridor/manifest.json';
import { corridorPlanningTags } from './corridor/response';
import type { StoryStreamTags } from '../workflows/storyStream';

const formats = new Map<string, StoryStreamTags>([
  ...waveFormatIds.map(id => [id, wave1203StreamTags] as const),
  [corridor.id, { planning: corridorPlanningTags, body: ['正文', 'now_plot'], hidden: ['scene_time', 'action', 'weather'] }],
]);

export function presetStreamTags(id?: string) {
  return id ? formats.get(id) : undefined;
}
