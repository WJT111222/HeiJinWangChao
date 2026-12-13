import { z } from 'zod';

export const worldbookPreferences = z.object({
  contextTokens: z.int().positive().default(128_000),
  budgetPercent: z.number().min(0).max(100).default(25),
  budgetCap: z.int().nonnegative().default(16_384),
  scanDepth: z.int().min(1).max(1000).default(6),
  injectionDepth: z.int().nonnegative().default(6),
  recursive: z.boolean().default(false),
  maxRecursionSteps: z.int().nonnegative().default(0),
  caseSensitive: z.boolean().default(false),
  matchWholeWords: z.boolean().default(false),
});
export type WorldbookPreferences = z.infer<typeof worldbookPreferences>;
export const defaultWorldbookPreferences = worldbookPreferences.parse({});
export function triggerSettings(prefs: WorldbookPreferences) {
  const { budgetPercent, budgetCap, scanDepth, recursive, maxRecursionSteps, caseSensitive, matchWholeWords } = prefs;
  return { budgetPercent, budgetCap, scanDepth, recursive, maxRecursionSteps, caseSensitive, matchWholeWords };
}
