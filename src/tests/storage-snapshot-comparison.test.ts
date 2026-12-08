import { describe, expect, it } from 'vitest';
import { sameSnapshot, sameValue } from '../services/storage/snapshotComparison';
import type { LocalSnapshot } from '../services/storage/snapshotComparison';

describe('sameValue', () => {
  it.each([
    { left: undefined, right: undefined, equal: true },
    { left: null, right: null, equal: true },
    { left: null, right: undefined, equal: false },
    { left: NaN, right: NaN, equal: true },
    { left: 0, right: -0, equal: false },
    { left: -0, right: -0, equal: true },
    { left: 1, right: '1', equal: false },
  ])('retains Object.is for $left versus $right', ({ left, right, equal }) => {
    expect(sameValue(left, right)).toBe(equal);
  });

  it('accepts matching null prototypes but distinguishes plain and custom prototypes', () => {
    const dictionary = () => Object.assign(Object.create(null), { payload: [1] });
    class State {
      payload = [1];
    }
    expect(sameValue(dictionary(), dictionary())).toBe(true);
    expect(sameValue(dictionary(), { payload: [1] })).toBe(false);
    expect(sameValue(new State(), new State())).toBe(false);
    const state = new State();
    expect(sameValue(state, state)).toBe(true);
  });

  it('compares enumerable own string properties and their presence', () => {
    const key = Symbol('raw');
    const value = Object.defineProperty({ [key]: 1 }, 'hidden', { value: 2 });
    expect(sameValue(value, {})).toBe(true);
    expect(sameValue({ a: undefined }, {})).toBe(false);
    expect(sameValue({ a: undefined }, { b: undefined })).toBe(false);
  });

  it('retains the left-hand sparse array behavior', () => {
    const sparse = Array<unknown>(1);
    expect(sameValue(sparse, [123])).toBe(true);
    expect(sameValue([123], sparse)).toBe(false);
    expect(sameValue([undefined], sparse)).toBe(true);
  });

  it('compares Date values and rejects distinct invalid dates and unsupported objects', () => {
    expect(sameValue(new Date(10), new Date(10))).toBe(true);
    expect(sameValue(new Date(NaN), new Date(NaN))).toBe(false);
    expect(sameValue(new Set([1]), new Set([1]))).toBe(false);
    expect(sameValue(/a/g, /a/g)).toBe(false);
  });

  it('compares only the visible bytes after checking the buffer or view prototype', () => {
    const first = Uint8Array.of(9, 1, 2, 7);
    const last = Uint8Array.of(1, 2, 8);
    expect(sameValue(first.buffer, last.buffer)).toBe(false);
    expect(sameValue(first.subarray(1, 3), last.subarray(0, 2))).toBe(true);
    expect(sameValue(new DataView(first.buffer, 1, 2), new DataView(last.buffer, 0, 2))).toBe(true);
    expect(sameValue(new DataView(first.buffer, 1, 1), new DataView(last.buffer, 0, 2))).toBe(false);
    expect(sameValue(first.subarray(1, 3), new DataView(first.buffer, 1, 2))).toBe(false);
  });
});

function snapshot(turnReceipts: LocalSnapshot['turnReceipts']): LocalSnapshot {
  return { saves: [], drafts: [], turnReceipts, turnUndo: [], saveControls: [], oracleNotes: [], theaters: [], imageVersions: [] };
}

describe('sameSnapshot', () => {
  const first = { key: ['save-a', 'turn-a'], value: { payload: 1 } };
  const last = { key: ['save-a', 'turn-z'], value: { payload: 2 } };
  const original = snapshot([first, last]);

  it('compares primary keys structurally and keeps the record order', () => {
    expect(sameSnapshot(original, structuredClone(original))).toBe(true);
    expect(sameSnapshot(original, snapshot([last, first]))).toBe(false);
  });

  it('detects isolated changes to a key, record count or record value', () => {
    expect(sameSnapshot(original, snapshot([first, { ...last, key: ['save-a', 'other'] }]))).toBe(false);
    expect(sameSnapshot(original, snapshot([first]))).toBe(false);
    expect(sameSnapshot(original, snapshot([first, { ...last, value: { payload: 3 } }]))).toBe(false);
  });
});
