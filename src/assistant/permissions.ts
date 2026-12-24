import { z } from 'zod';
import { readDocument, writeDocument } from '../services/local/documents';

const modeSchema = z.enum(['delegated', 'autonomous']);
export const fushengPermissionKey = 'heijin.assistant.fusheng-permission.v1';
export type FushengPermission = z.infer<typeof modeSchema>;

export function readFushengPermission(storage: Pick<Storage, 'getItem'>): FushengPermission {
  try { return readDocument(storage, fushengPermissionKey, modeSchema) ?? 'delegated'; }
  catch { return 'delegated'; }
}

export function saveFushengPermission(storage: Pick<Storage, 'setItem'>, mode: FushengPermission) {
  return writeDocument(storage, fushengPermissionKey, modeSchema, mode);
}
