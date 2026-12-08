import { oracleStore } from './oracleNotes';
import type { RawSaveRecord } from './saveManagement';

export const snapshotStores = ['saves', 'drafts', 'turnReceipts', 'turnUndo', 'saveControls', oracleStore, 'theaters', 'imageVersions'] as const;

/** 某个存储键在八类快照集合中的全部原始记录，以真实主键与读取顺序保留。 */
export type LocalSnapshot = Record<(typeof snapshotStores)[number], RawSaveRecord[]>;

/**
 * 同步、逐项比较两份结构化克隆数据。只认识 IndexedDB 中正常存档会出现的类型；
 * 遇到无法确定相等的类型一律视为不同，宁可拒绝导入，也不把变化误判为未变。
 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((value, index) => sameValue(value, other[index]));
  }
  if (a instanceof Date) return a.getTime() === (b as Date).getTime();
  if (a instanceof ArrayBuffer || ArrayBuffer.isView(a)) {
    const left = a instanceof ArrayBuffer ? new Uint8Array(a) : new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const right = b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array((b as ArrayBufferView).buffer, (b as ArrayBufferView).byteOffset, (b as ArrayBufferView).byteLength);
    return left.length === right.length && left.every((byte, index) => byte === right[index]);
  }
  const prototype = Object.getPrototypeOf(a);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const left = Object.keys(a), right = Object.keys(b);
  return left.length === right.length && left.every((key) => Object.prototype.hasOwnProperty.call(b, key)
    && sameValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}
export function sameSnapshot(a: LocalSnapshot, b: LocalSnapshot): boolean {
  return snapshotStores.every((name) => a[name].length === b[name].length
    && a[name].every((record, index) => sameValue(record.key, b[name][index].key) && sameValue(record.value, b[name][index].value)));
}
