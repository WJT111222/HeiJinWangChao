import wave1203 from './resources/peinture-1203-manifest.json';

export function presetStreamTags(id?: string) {
  return id === wave1203.id ? { planning: ['thinking', 'wave_plan'], body: ['正文', 'content'] }
    : undefined;
}
