import { z } from 'zod';
import { IdSchema } from '../../domain/common';
import { request } from './idb';
import { migrationRequest, type UpgradeProgress } from './saveDatabaseOpen';

export const oracleStore = 'oracleNotes';
const Note = z.strictObject({ id: z.uuid(), text: z.string().max(100000), once: z.boolean() });
const historyLimit = 6;
function recentPapers(history: readonly string[]) {
  return [...new Set(history.map(text => text.trim()).filter(Boolean))].slice(0, historyLimit);
}

const Sheet = z.strictObject({
  saveId: IdSchema, version: z.uuid(), note: Note.nullable(), history: z.array(Note.shape.text).transform(recentPapers),
});

export async function readSheet(tx: IDBTransaction, saveId: string) {
  const raw = await request(tx.objectStore(oracleStore).get(saveId));
  return raw === undefined ? { saveId, version: null, note: null, history: [] as string[] } : Sheet.parse(raw);
}
export function rememberPaper(history: string[], text: string) {
  return recentPapers([text, ...history]);
}
export async function writeSheet(tx: IDBTransaction, sheet: Awaited<ReturnType<typeof readSheet>>) {
  const next = Sheet.parse({ ...sheet, version: crypto.randomUUID() });
  await request(tx.objectStore(oracleStore).put(next));
  return next;
}
export async function consumeOracleNote(tx: IDBTransaction, saveId: string, id: string) {
  const sheet = await readSheet(tx, saveId);
  if (sheet.note?.id === id && sheet.note.once) await writeSheet(tx, { ...sheet, note: null });
}

// This cursor runs inside the exclusive schema upgrade. Both writes roll back on any error.
export function createOracleStore(tx: IDBTransaction, hasLegacyControls: boolean, progress?: UpgradeProgress) {
  progress?.step('oracleNotes · 创建仓库');
  const notes = tx.db.createObjectStore(oracleStore, { keyPath: 'saveId' });
  if (!hasLegacyControls) return;
  const scan = migrationRequest(progress, 'saveControls.openCursor · 打开旧控制记录游标',
    () => tx.objectStore('saveControls').openCursor());
  scan.onsuccess = () => {
    progress?.step('oracleNotes · 迁移旧纸条');
    try {
      const cursor = scan.result;
      if (!cursor) return;
      if (cursor.value && typeof cursor.value === 'object' && Object.hasOwn(cursor.value, 'oracleNote')) {
        const { oracleNote, ...control } = cursor.value;
        const note = Note.safeParse(oracleNote);
        // Preserve an unreadable or unbound note in its original record for raw recovery.
        if (control.saveId === cursor.primaryKey && IdSchema.safeParse(control.saveId).success && note.success) {
          migrationRequest(progress, 'oracleNotes.add · 写入旧纸条', () =>
            notes.add(Sheet.parse({ saveId: control.saveId, version: crypto.randomUUID(), note: note.data, history: [note.data.text] })));
          migrationRequest(progress, 'saveControls.cursor.update · 移除已迁移纸条', () => cursor.update(control));
        }
      }
      migrationRequest(progress, 'saveControls.cursor.continue · 读取下一条旧控制记录', () => {
        cursor.continue();
        return scan;
      });
    } catch (error) {
      if (progress) progress.abort(error);
      else tx.abort();
    }
  };
}
