import { waveFormatIds } from './wave1203/versions';
import { wave1203StreamTags } from './wave1203/streaming';
import { xiajinId } from './xiajinLiangyuan/config';
import { xiajinStreamTags } from './xiajinLiangyuan/streaming';
import { corridorIds } from './corridor/versions';
import { corridorPlanningTags } from './corridor/response';
import type { StoryStreamTags } from '../workflows/storyStream';

const formats = new Map<string, StoryStreamTags>([
  [xiajinId, xiajinStreamTags],
  ...waveFormatIds.map(id => [id, wave1203StreamTags] as const),
  ...corridorIds.map(id => [id, { planning: corridorPlanningTags, body: ['正文', 'now_plot'],
    hidden: ['scene_time', 'action', 'weather'] }] as const),
]);

export function presetStreamTags(id?: string) {
  return id ? formats.get(id) : undefined;
}
