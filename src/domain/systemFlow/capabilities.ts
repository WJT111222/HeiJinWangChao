import type { SystemTemplateId } from './schema';

// Template eligibility only. Bound NPCs, point sources and editable fields still belong to the caller.
const capabilityTemplates = {
  privateCompanion: 'doll',
  companionOnlyAffinity: 'doll',
  adultWomenOnlyTasks: 'red',
  adultWomenOnlyAffinity: 'red',
  attentionDecay: 'clown',
  attentionConversion: 'clown',
  customStats: 'custom',
} as const satisfies Record<string, SystemTemplateId>;

export function hasSystemCapability<K extends keyof typeof capabilityTemplates>(
  templateId: SystemTemplateId | undefined, capability: K,
): templateId is (typeof capabilityTemplates)[K] {
  return templateId === capabilityTemplates[capability];
}
