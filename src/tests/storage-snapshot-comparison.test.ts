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

  it.each([123, undefined, null])('distinguishes an array hole from an own element %s in both directions', value => {
    const sparse = Array<unknown>(1);
    expect([sameValue(sparse, [value]), sameValue([value], sparse)]).toEqual([false, false]);
  });

  it('compares sparse index placement and nested arrays independently of dense array values', () => {
    const sparse = Array<unknown>(3);
    sparse[1] = 'value';
    expect(sameValue(sparse, structuredClone(sparse))).toBe(true);
    expect(sameValue(sparse, Array<unknown>(2))).toBe(false);
    expect(sameValue({ list: [sparse] }, { list: [[undefined, 'value', undefined]] })).toBe(false);
    expect(sameValue(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(sameValue(['a', 'b'], ['b', 'a'])).toBe(false);
  });

  it('checks own array indices even when non-enumerable and handles wide sparse arrays', () => {
    const left = Array<unknown>(1_000_000);
    const right = Array<unknown>(left.length);
    expect(sameValue(left, right)).toBe(true);
    Object.defineProperty(right, '999999', { value: undefined });
    expect(sameValue(left, right)).toBe(false);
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


describe('sameValue with object references', () => {
  function directObjectCycle() {
    const root: { self?: unknown } = {};
    root.self = root;
    return root;
  }

  const cycles = [
    { name: 'direct object cycle', make: directObjectCycle },
    { name: 'direct array cycle', make: () => { const root: unknown[] = []; root.push(root); return root; } },
    { name: 'indirect object cycle', make: () => { const root: { next?: unknown } = {}; root.next = { next: { next: root } }; return root; } },
    { name: 'mixed object/array cycle', make: () => { const root: { children?: unknown[] } = {}; root.children = [{ parent: root }]; return root; } },
  ];
  it.each(cycles)('returns false for a $name', ({ make }) => {
    const value = make();
    expect(sameValue(value, make())).toBe(false);
    expect(sameValue(value, value)).toBe(false);
  });

  it('returns false when only one side contains a back-reference', () => {
    const cyclic = directObjectCycle();
    const finite = { self: { self: {} } };
    expect(sameValue(cyclic, finite)).toBe(false);
    expect(sameValue(finite, cyclic)).toBe(false);
  });

  it('compares acyclic shared children like ordinary nested values', () => {
    const child = { list: [{ value: 2 }] };
    const shared = { first: child, second: [child] };
    const independent = { first: structuredClone(child), second: [structuredClone(child)] };
    expect(sameValue(shared, independent)).toBe(true);
    expect(sameValue(independent, shared)).toBe(true);
    expect(sameValue(shared, { ...independent, second: [{ list: [{ value: 3 }] }] })).toBe(false);
  });

  it('handles deep nesting and deep back-references without exhausting the call stack', () => {
    type Link = { next?: Link };
    function chain(cyclic: boolean) {
      const start: Link = {};
      let tail = start;
      for (let i = 0; i < 12_000; i++) {
        tail.next = {};
        tail = tail.next;
      }
      if (cyclic) tail.next = start;
      return start;
    }
    expect(sameValue(chain(true), chain(true))).toBe(false);
    expect(sameValue(chain(false), chain(false))).toBe(true);
  });
});

function snapshot(turnReceipts: LocalSnapshot['turnReceipts']): LocalSnapshot {
  return { saves: [], drafts: [], turnReceipts, turnUndo: [], saveControls: [], oracleNotes: [], theaters: [], imageVersions: [], workflowInspection: [] };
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
