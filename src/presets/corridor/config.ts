import { z } from 'zod';
import type { PackageOverride } from '../package';
import slots from './slots.json';
import latest from './manifest-091-3.json';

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

// Both releases embed the same libraries. The original adapter used textarea
// line endings. Preserve that writing witness, including in unfinished drafts.
function defaults(library: string[], version?: string) {
  const values = texts.parse(library);
  if (version === latest.version) values[0] = values[0].replaceAll('\n', '\r\n');
  return values;
}

export function corridorPreferences(raw?: Record<string, unknown>, version?: string) {
  const parsed = preferences.safeParse(raw ?? {});
  return {
    toolTransport: false,
    toolChoiceStrategy: 'named' as const,
    textLibraryPromptEnabled: false,
    textLibraryUserInputEnabled: true,
    systemPromptSlot: 0,
    userInputSlot: 0,
    systemPromptSlots: defaults(slots.header, version),
    userInputSlots: defaults(slots.action, version),
    ...(parsed.success ? parsed.data : {}),
  };
}
export type CorridorPreferences = ReturnType<typeof corridorPreferences>;
export function corridorEdits(edit: PackageOverride) {
  const saved = edit.scriptVariables?.[corridorScript];
  const prefs = corridorPreferences(saved, edit.version);
  // Only the displayed and sent text uses the built-ins. The v4 writing witness
  // still reads the original preferences, including any earlier slot-zero edits.
  if (edit.version === latest.version) {
    if (saved?.systemPromptSlots) prefs.systemPromptSlots[0] = defaults(slots.header, edit.version)[0];
    if (saved?.userInputSlots) prefs.userInputSlots[0] = defaults(slots.action, edit.version)[0];
  }
  return prefs;
}
