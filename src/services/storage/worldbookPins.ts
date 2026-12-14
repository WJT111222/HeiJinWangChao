import type { MainWorldview } from '../../domain/worldbook/mainWorldbook';
import type { LibraryVersionSummary } from './worldbookLibrary';
import { request } from './idb';

// Only copy a release if editing/deleting it would strand an existing draft.
// Keep archived versions out of the catalogue, including its duplicate index.
const pinKey = (book: Pick<LibraryVersionSummary, 'bookId' | 'versionId' | 'contentHash'>) => [
  'frozen',
  book.bookId,
  book.versionId,
  book.contentHash,
];
export async function pins(tx: IDBTransaction): Promise<LibraryVersionSummary[]> {
  return (await request(tx.objectStore('mainSettings').get('pinnedVersions'))) ?? [];
}

async function references(tx: IDBTransaction) {
  const rows: MainWorldview[] = await request(tx.objectStore('turnWorldviews').getAll());
  const ids = new Set(rows.flatMap((row) => row?.books?.map((book) => JSON.stringify(pinKey(book))) ?? []));
  return (version: LibraryVersionSummary) => ids.has(JSON.stringify(pinKey(version)));
}

export async function retireVersions(tx: IDBTransaction, bookId: string) {
  const versions = tx.objectStore('releases'),
    summaries = tx.objectStore('summaries');
  const settings = tx.objectStore('mainSettings');
  const keep = await references(tx);
  const frozen = await pins(tx);
  for (const summary of await request<LibraryVersionSummary[]>(summaries.index('bookId').getAll(bookId))) {
    const key = [bookId, summary.versionId];
    if (keep(summary) && !(await request(settings.getKey(pinKey(summary))))) {
      await request(settings.put(await request(versions.get(key)), pinKey(summary)));
      frozen.push(summary);
    }
    await request(summaries.delete(key));
  }
  for (const key of await request(versions.index('bookId').getAllKeys(bookId))) await request(versions.delete(key));
  if (frozen.length) await request(settings.put(frozen, 'pinnedVersions'));
}

export async function releasePins(tx: IDBTransaction) {
  const frozen = await pins(tx);
  if (!frozen.length) return;
  const keep = await references(tx);
  const settings = tx.objectStore('mainSettings');
  for (const book of frozen) if (!keep(book)) await request(settings.delete(pinKey(book)));
  await request(settings.put(frozen.filter(keep), 'pinnedVersions'));
}

export async function readVersion(tx: IDBTransaction, bookId: string, versionId: string, frozenHash?: string) {
  const current = await request(tx.objectStore('releases').get([bookId, versionId]));
  if (!frozenHash || current?.contentHash === frozenHash || !tx.objectStoreNames.contains('mainSettings'))
    return current;
  return (
    (await request(tx.objectStore('mainSettings').get(pinKey({ bookId, versionId, contentHash: frozenHash })))) ??
    current
  );
}
