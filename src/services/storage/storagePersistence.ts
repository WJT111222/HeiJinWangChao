export type StoragePersistence = 'granted' | 'denied' | 'unsupported';

export async function requestStoragePersistence(): Promise<StoragePersistence> {
  try {
    const storage = globalThis.navigator?.storage;
    if (typeof storage?.persisted !== 'function') return 'unsupported';
    if (await storage.persisted()) return 'granted';
    if (typeof storage.persist !== 'function') return 'unsupported';
    return await storage.persist() ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}
