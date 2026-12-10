import { workflowInspectionStore } from './updateInspection';
import { oracleStore } from './oracleNotes';
import type { RawSaveRecord } from './saveManagement';

export const snapshotStores = ['saves', 'drafts', 'turnReceipts', 'turnUndo', 'saveControls', oracleStore, 'theaters', 'imageVersions', workflowInspectionStore] as const;

/** 某个存储键在八类快照集合中的全部原始记录，以真实主键与读取顺序保留。 */
export type LocalSnapshot = Record<(typeof snapshotStores)[number], RawSaveRecord[]>;

type RecordValue = Record<string, unknown>;
type ComparisonFrame = { left: RecordValue; right: RecordValue; keys: string[]; next: number };

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

function arrayIndexKeys(array: unknown[]): string[] {
  // A sparse array can have a very large length and only a few own indices.
  return Object.getOwnPropertyNames(array).filter(key => {
    const index = Number(key);
    return Number.isInteger(index) && index >= 0 && index < array.length && String(index) === key;
  });
}

/** A boolean settles the comparison here. A list of keys requires comparing children. */
function compareObjects(a: object, b: object): boolean | string[] {
  const prototype = Object.getPrototypeOf(a);
  if (prototype !== Object.getPrototypeOf(b)) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    const keys = arrayIndexKeys(a);
    return keys.length === arrayIndexKeys(b).length ? keys : false;
  }
  if (a instanceof Date) return a === b || a.getTime() === (b as Date).getTime();
  if (a instanceof ArrayBuffer || ArrayBuffer.isView(a)) {
    if (a === b) return true;
    const left = a instanceof ArrayBuffer ? new Uint8Array(a) : new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const right = b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array((b as ArrayBufferView).buffer, (b as ArrayBufferView).byteOffset, (b as ArrayBufferView).byteLength);
    return left.length === right.length && left.every((byte, index) => byte === right[index]);
  }
  if (prototype !== Object.prototype && prototype !== null) return a === b;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length ? keys : false;
}

/**
 * 同步逐项比较结构化克隆数据。无法判定的循环引用视为不同，让调用方拒绝导入。
 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (!isObject(a) || !isObject(b)) return Object.is(a, b);
  const leftPath = new WeakSet<object>();
  const rightPath = new WeakSet<object>();
  const stack: ComparisonFrame[] = [];
  let left: unknown = a, right: unknown = b;
  while (true) {
    if (isObject(left) && isObject(right)) {
      if (leftPath.has(left) || rightPath.has(right)) return false;
      const comparison = compareObjects(left, right);
      if (comparison === false) return false;
      if (comparison !== true) {
        leftPath.add(left);
        rightPath.add(right);
        stack.push({ left: left as RecordValue, right: right as RecordValue, keys: comparison, next: 0 });
      }
    } else if (!Object.is(left, right)) return false;

    // Drop finished branches so shared children can still be visited along another path.
    let frame = stack.at(-1);
    while (frame && frame.next === frame.keys.length) {
      leftPath.delete(frame.left);
      rightPath.delete(frame.right);
      stack.pop();
      frame = stack.at(-1);
    }
    if (!frame) return true;
    const key = frame.keys[frame.next++];
    if (!Object.hasOwn(frame.right, key)) return false;
    left = frame.left[key];
    right = frame.right[key];
  }
}

export function sameSnapshot(a: LocalSnapshot, b: LocalSnapshot): boolean {
  return snapshotStores.every((name) => a[name].length === b[name].length
    && a[name].every((record, index) => sameValue(record.key, b[name][index].key) && sameValue(record.value, b[name][index].value)));
}
