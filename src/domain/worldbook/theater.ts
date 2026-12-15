import { z } from 'zod';
import { worldviewSchema } from './mainWorldbook';
import { WorldbookEntrySchema } from './schema';

// A novel outlives both the draft's version pins and the local library (backup
// import). Keep the effective official text and the trigger rules with it.
export const TheaterWorldbookSchema = worldviewSchema.extend({
  books: z.array(worldviewSchema.shape.books.element.extend({
    // Imported entry IDs can include the duplicate-UID suffix, e.g. 11~2.
    entries: z.array(WorldbookEntrySchema.pick({ entryId: true, content: true })),
    frozenKeywords: z.array(WorldbookEntrySchema),
  })),
});
export type TheaterWorldbook = z.infer<typeof TheaterWorldbookSchema>;
