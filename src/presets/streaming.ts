import wave1203 from './resources/peinture-1203-manifest.json';
import { wave1203StreamTags } from './wave1203/streaming';
import corridor from './corridor/manifest.json';
import { corridorPlanningTags } from './corridor/response';
import type { StoryStreamTags } from '../workflows/storyStream';

const formats = new Map<string, StoryStreamTags>([
  [wave1203.id, wave1203StreamTags],
  [corridor.id, { planning: corridorPlanningTags, body: ['正文', 'now_plot'], hidden: ['scene_time', 'action', 'weather'] }],
]);

export function presetStreamTags(id?: string) {
  return id ? formats.get(id) : undefined;
}
