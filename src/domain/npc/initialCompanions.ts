import { z } from 'zod';
import { IdSchema } from '../common';
import type { SpecialNpcSchema } from './schema';
import type { GameState } from '../state';

// The original player-authored dossier is separate from the NPC's live state.
export const CompanionProfileSchema = z.strictObject({
  version: z.literal(1),
  saveId: IdSchema,
  npcId: IdSchema,
  identityKey: z.string(),
  name: z.string(),
  identity: z.string().optional(),
  relationshipText: z.string(),
  profile: z.strictObject({
    age: z.number().int().nonnegative().optional(),
    appearance: z.string().optional(),
    temperament: z.string().optional(),
    skills: z.array(z.string()),
    background: z.string().optional(),
  }),
});
export type CompanionProfile = z.infer<typeof CompanionProfileSchema>;
type CompanionReferences = Pick<GameState, 'initialCompanionId' | 'initialCompanionProfiles'>;

export function initialCompanionIds(state: CompanionReferences) {
  const legacy = state.initialCompanionId;
  return [...(legacy ? [legacy] : []), ...Object.keys(state.initialCompanionProfiles ?? {}).filter(id => id !== legacy)];
}

export function isInitialCompanion(state: CompanionReferences, id: string) {
  return state.initialCompanionId === id || Object.hasOwn(state.initialCompanionProfiles ?? {}, id);
}

export function captureCompanionProfile(saveId: string, person: z.infer<typeof SpecialNpcSchema>): CompanionProfile {
  return {
    version: 1, saveId, npcId: person.id, identityKey: person.identityKey,
    name: person.name, identity: person.identity, relationshipText: person.relationshipText,
    profile: { age: person.age, appearance: person.appearance, temperament: person.temperament,
      skills: [...person.skills], background: person.background },
  };
}
