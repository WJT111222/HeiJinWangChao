import { z } from 'zod';
import type { PackageOverride } from '../package';
import slots from './slots.json';

export const corridorScript = '9ad30461-cce9-40d1-8789-7322dd39b28f';
export const corridorButton = '⚙ 创世回廊';
export const corridorTool = 'output_everything_here';
export const corridorOpenEvent = 'heijin:open-creation-corridor';
const index = z.number().int().min(0).max(3);
const texts = z.tuple([z.string(), z.string(), z.string(), z.string()]);
const preferences = z.object({
  toolTransport: z.boolean(),
  toolChoiceStrategy: z.enum(['named', 'required', 'auto']),
  textLibraryPromptEnabled: z.boolean(),
  textLibraryUserInputEnabled: z.boolean(),
  systemPromptSlot: index,
  userInputSlot: index,
  systemPromptSlots: texts,
  userInputSlots: texts,
}).partial();

export function corridorPreferences(raw?: Record<string, unknown>) {
  const parsed = preferences.safeParse(raw ?? {});
  return {
    toolTransport: false,
    toolChoiceStrategy: 'named' as const,
    textLibraryPromptEnabled: false,
    textLibraryUserInputEnabled: true,
    systemPromptSlot: 0,
    userInputSlot: 0,
    systemPromptSlots: texts.parse(slots.header),
    userInputSlots: texts.parse(slots.action),
    ...(parsed.success ? parsed.data : {}),
  };
}
export type CorridorPreferences = ReturnType<typeof corridorPreferences>;
export function corridorEdits(edit: PackageOverride) {
  return corridorPreferences(edit.scriptVariables?.[corridorScript]);
}
