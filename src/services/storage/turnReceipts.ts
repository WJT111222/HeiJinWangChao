import { request } from './idb';

// Use the caller's transaction and the actual primary keys, including for unreadable saves.
export async function clearTurnReceipts(tx: IDBTransaction, saveId: IDBValidKey): Promise<void> {
  const receipts = tx.objectStore('turnReceipts');
  for (const key of await request(receipts.index('saveId').getAllKeys(saveId))) await request(receipts.delete(key));
}
