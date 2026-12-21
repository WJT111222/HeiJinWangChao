import previousRelease from './storage-v18.json' with { type: 'json' };
import geographyBaseline from './storage-v19.json' with { type: 'json' };
import beforeEditions from './storage-v20.json' with { type: 'json' };
import beforeLocalTime from './storage-v21.json' with { type: 'json' };
import pairedLibrary from './worldbook-v5.json' with { type: 'json' };
import captured from './storage-history.json' with { type: 'json' };

// The captured JSON uses scalar keys and compound array keys.
export type HistoricalKey = string | number | (string | number)[];

export interface HistoricalStore {
  name: string;
  keyPath: string | string[] | null;
  autoIncrement: boolean;
  indexes: { name: string; keyPath: string | string[]; unique: boolean; multiEntry: boolean }[];
  rows: { key: HistoricalKey; value: unknown }[];
}
export interface HistoricalDatabase {
  kind: 'saves' | 'worldbook' | 'images';
  revision: string;
  label: string;
  name: string;
  version: number;
  stores: HistoricalStore[];
}

// Schema and records were captured from the repository APIs at the listed commits.
// The fixture characters, drafts, small theater, worldbooks and preferences are synthetic.
export const storageHistory = [...captured.filter(db => db.kind === 'saves'), previousRelease, geographyBaseline, beforeEditions, beforeLocalTime,
  ...captured.filter(db => db.kind !== 'saves')] as HistoricalDatabase[];

// This library is still V5. Its frozen Story is paired with the V20 save above.
export const worldbookBaseline = pairedLibrary as HistoricalDatabase;

export function installHistoricalDatabase(fixture: HistoricalDatabase, factory = indexedDB) {
  return new Promise<void>((resolve, reject) => {
    const open = factory.open(fixture.name, fixture.version);
    open.onupgradeneeded = () => {
      for (const { name, keyPath, autoIncrement, indexes, rows } of fixture.stores) {
        const store = open.result.createObjectStore(name, { keyPath, autoIncrement });
        for (const index of indexes) store.createIndex(index.name, index.keyPath, { unique: index.unique, multiEntry: index.multiEntry });
        for (const row of rows) {
          if (keyPath === null) store.add(row.value, row.key);
          else store.add(row.value);
        }
      }
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => { open.result.close(); resolve(); };
  });
}
