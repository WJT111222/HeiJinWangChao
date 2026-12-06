import wave1203 from './resources/peinture-1203-manifest.json';
import { wave1203StreamTags } from './wave1203/streaming';

const formats = new Map([[wave1203.id, wave1203StreamTags]]);

export function presetStreamTags(id?: string) {
  return id ? formats.get(id) : undefined;
}
