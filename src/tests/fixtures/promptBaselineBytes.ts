import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { expect } from 'vitest';

export function readBaseline(file: URL): Record<string, unknown> {
  return JSON.parse(brotliDecompressSync(readFileSync(file)).toString('utf8'));
}

export function expectBaselineBytes(baseline: Record<string, unknown>, name: string, value: unknown) {
  expect(baseline, name).toHaveProperty([name]);
  const actual = Buffer.from(JSON.stringify(value));
  const expected = Buffer.from(JSON.stringify(baseline[name]));
  if (actual.equals(expected)) return;
  let offset = 0;
  const limit = Math.min(actual.length, expected.length);
  while (offset < limit && actual[offset] === expected[offset]) offset++;
  expect(actual.equals(expected), `${name} diverges at UTF-8 byte ${offset} (before ${expected.length}, after ${actual.length})`).toBe(true);
}
