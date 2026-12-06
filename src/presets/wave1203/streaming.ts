import type { StoryStreamTags } from '../../workflows/storyStream';
import { literaryTags } from './literaryTags';

export const wave1203StreamTags: StoryStreamTags = {
  planning: ['thinking', 'wave_plan'],
  body: ['正文', 'content'],
  inline: literaryTags,
};
