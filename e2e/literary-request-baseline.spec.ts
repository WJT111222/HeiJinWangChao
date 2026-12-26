import { expect, test } from '@playwright/test';
import { compareLiterary, readArchive, record } from '../src/tests/fixtures/literaryRequestBytes';
import { extensions, matrix, openWriter, replay, writers } from '../src/tests/fixtures/literaryRequestScenarios';

test.use({ locale: 'zh-CN', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' });

// Keep archive reads and live captures separate. Each test gets a fresh Playwright context.
for (const writer of writers) for (const mode of ['opening', 'regular']) {
  test(`Story 实发 · ${writer} · ${mode} · 双模式双世界书五协议`, async ({ page }) => {
    const cases = matrix.filter(row => row.preset === writer && row.mode === mode);
    expect(cases).toHaveLength(20);
    const registration = await openWriter(page, cases[0]);
    const { samples } = readArchive(writer);
    for (const sample of cases) {
      const actual = record(registration, await replay(page, sample));
      const expected = samples.find(row => row.sample.name === sample.name)!;
      compareLiterary(expected, actual);
    }
  });
}

for (const [shard, group] of Object.entries(extensions)) for (const sample of group) {
  test(`Story 专项 · ${shard} · ${sample.name}${sample.key ? ' @literary-key' : ''}`, async ({ page }) => {
    const registration = await openWriter(page, sample);
    const actual = record(registration, await replay(page, sample));
    const expected = readArchive(shard).samples.find(row => row.sample.name === sample.name)!;
    compareLiterary(expected, actual);
  });
}
