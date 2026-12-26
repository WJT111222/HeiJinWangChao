import { readFile, writeFile } from 'node:fs/promises';
import { brotliDecompressSync } from 'node:zlib';
import { expect, type TestInfo } from '@playwright/test';
import { compareNative, wireStats } from './nativeBytes';

const source = '1f13381319db8a97a2e0e89ca9eb1fb7d9254a80';

export async function checkLiteraryUi(info: TestInfo, scenario: string,
  requests: readonly { model: string; body: string; reply?: string }[], evidence: unknown) {
  const actual = { scenario, requests: requests.map(row => ({ ...row, ...wireStats(row.body) })), evidence };
  // A Playwright result is always a separate candidate, never a writer for the tracked archive.
  await writeFile(info.outputPath('literary-ui.json'), JSON.stringify(actual), { flag: 'wx' });
  if (process.env.LITERARY_UI_CAPTURE === '1') return;
  const path = new URL('./literary-ui/' + scenario + '.json.br', import.meta.url);
  const expected = JSON.parse(brotliDecompressSync(await readFile(path)).toString('utf8'));
  expect(expected.source).toBe(source);
  expect(expected.scenario).toBe(scenario);
  expect(expected.requests.map((row: { model: string }) => row.model)).toEqual(requests.map(row => row.model));
  for (const [i, row] of actual.requests.entries()) {
    compareNative(`${scenario}/openai/${i + 1}/${row.model}`,
      { ...expected.requests[i], modules: [] }, { ...row, modules: [] });
  }
  expect(actual.evidence).toEqual(expected.evidence);
}
