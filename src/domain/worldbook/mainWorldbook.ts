import { z } from 'zod';
import { IdentifierSchema } from './schema';

export const officialIds = ['worldbooks.heijin.worldview', 'worldbooks.heijin.modern_underworld'] as const;
export type OfficialId = typeof officialIds[number];
export const officialSchema = z.strictObject({
  [officialIds[0]]: z.boolean(), [officialIds[1]]: z.boolean(),
});
export type OfficialSelection = z.infer<typeof officialSchema>;
export const worldviewSchema = z.strictObject({
  official: officialSchema,
  slots: z.tuple([z.union([z.literal(true), IdentifierSchema, z.null()]), z.union([z.literal(true), IdentifierSchema, z.null()])]).optional(),
  officialOverrides: z.partialRecord(z.enum(officialIds), z.string()).optional(),
  books: z.array(z.strictObject({
    bookId: IdentifierSchema, versionId: IdentifierSchema, contentHash: z.string().regex(/^[0-9a-f]{64}$/),
    title: z.string(), entries: z.array(z.strictObject({ entryId: IdentifierSchema, content: z.string() })),
  })),
});
export type MainWorldview = z.infer<typeof worldviewSchema>;

// true selects this slot's bundled resource. A string always refers to a library
// book, even when an imported ID happens to equal a bundled resource ID.
export type MainSlot = true | string | null;
export type MainSlots = [MainSlot, MainSlot];
export type SlotState = { slots: MainSlots; conflict?: string[] };

export function resolveSlots(official: OfficialSelection, enabled: { bookId: string; main?: true; slot?: number }[]): SlotState {
  const slots: MainSlots = [official[officialIds[0]] || null, official[officialIds[1]] || null];
  const selected = enabled.filter(row => row.main);
  const legacy = selected.filter(row => row.slot === undefined);
  const conflict = () => ({ slots: [null, null] as MainSlots, conflict: selected.map(row => row.bookId) });
  for (const { bookId, slot } of selected) {
    if (slot === undefined) continue;
    if ((slot !== 0 && slot !== 1) || slots[slot] !== null) return conflict();
    slots[slot] = bookId;
  }
  for (const { bookId } of legacy) {
    const index = slots.indexOf(null);
    if (index < 0) return conflict();
    slots[index] = bookId;
  }
  return { slots };
}
