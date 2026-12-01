import { request, transaction } from '../storage/idb';

export interface LocalTrack {
  id: string;
  title: string;
  filename: string;
  added: number;
}

export const musicDatabaseName = 'heijin.background-music.v1';
const metadata = 'tracks', audio = 'audio';
interface StoredAudio { bytes: ArrayBuffer; type: string }

async function withMusicLibrary<T>(stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const open = indexedDB.open(musicDatabaseName, 1);
  open.onupgradeneeded = () => {
    open.result.createObjectStore(metadata, { keyPath: 'id' });
    open.result.createObjectStore(audio);
  };
  const db = await request(open);
  db.onversionchange = () => db.close();
  try { return await transaction(db, stores, mode, work); }
  finally { db.close(); }
}

export const localTracks = async () =>
  (await withMusicLibrary([metadata], 'readonly', tx => request<LocalTrack[]>(tx.objectStore(metadata).getAll())))
    .sort((a, b) => a.added - b.added);

export async function trackAudio(id: string): Promise<Blob | undefined> {
  const stored = await withMusicLibrary([audio], 'readonly', tx => request<StoredAudio | Blob | undefined>(tx.objectStore(audio).get(id)));
  if (stored instanceof Blob) return stored; // Early preview builds persisted Blobs directly.
  return stored && new Blob([stored.bytes], { type: stored.type });
}

export async function addTrack(file: File) {
  const i = file.name.lastIndexOf('.');
  const track: LocalTrack = {
    id: 'local-' + crypto.randomUUID(), filename: file.name,
    title: i > 0 ? file.name.slice(0, i) : file.name, added: Date.now(),
  };
  // Read one file at a time before opening the transaction. WebKit can fail to
  // persist a File-backed Blob, while IndexedDB stores its raw bytes directly.
  const content: StoredAudio = { bytes: await file.arrayBuffer(), type: file.type };
  await withMusicLibrary([metadata, audio], 'readwrite', async tx => {
    await Promise.all([request(tx.objectStore(metadata).add(track)), request(tx.objectStore(audio).add(content, track.id))]);
  });
}

export function renameTrack(track: LocalTrack, title: string) {
  return withMusicLibrary([metadata], 'readwrite', async tx => {
    const store = tx.objectStore(metadata);
    const previous = await request<LocalTrack | undefined>(store.get(track.id));
    if (previous) await request(store.put({ ...previous, title: title.trim() || previous.title }));
  });
}

export function removeTrack(id: string) {
  return withMusicLibrary([metadata, audio], 'readwrite', async tx => {
    await Promise.all([request(tx.objectStore(metadata).delete(id)), request(tx.objectStore(audio).delete(id))]);
  });
}
