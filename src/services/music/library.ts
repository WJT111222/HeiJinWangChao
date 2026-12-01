import { request, transaction } from '../storage/idb';

export interface LocalTrack {
  id: string;
  title: string;
  filename: string;
  added: number;
}

export const musicDatabaseName = 'heijin.background-music.v1';
const metadata = 'tracks', audio = 'audio';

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

export function trackAudio(id: string): Promise<Blob | undefined> {
  return withMusicLibrary([audio], 'readonly', tx => request(tx.objectStore(audio).get(id)));
}

export async function addTrack(file: File) {
  const i = file.name.lastIndexOf('.');
  const track: LocalTrack = {
    id: 'local-' + crypto.randomUUID(), filename: file.name,
    title: i > 0 ? file.name.slice(0, i) : file.name, added: Date.now(),
  };
  await withMusicLibrary([metadata, audio], 'readwrite', async tx => {
    await Promise.all([request(tx.objectStore(metadata).add(track)), request(tx.objectStore(audio).add(file, track.id))]);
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

export async function canReadTrack(file: File) {
  const player = new Audio();
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<boolean>(resolve => {
      player.preload = 'metadata';
      player.onloadedmetadata = () => resolve(true);
      player.onerror = () => resolve(false);
      player.src = url;
      player.load();
    });
  } finally {
    player.onloadedmetadata = player.onerror = null;
    player.removeAttribute('src');
    player.load();
    URL.revokeObjectURL(url);
  }
}
