import type { Page } from '@playwright/test';
import type { Protocol } from '../../services/ai/configuration';
import controls from '../../presets/resources/peinture-controls.json' with { type: 'json' };
import { literaryOptions } from './literaryOptions';
import { replyCases } from './literaryReplies';
import type * as Browser from './literaryRuntime';

export const writers = ['peinture-1118', 'peinture-1124', 'peinture-1203', 'meowssiah',
  'meowssiah-219', 'huluhulu-120', 'creation-corridor-086', 'native', 'heijin-native-story-delivery'];
export const protocols: Protocol[] = ['openai', 'deepseek', 'anthropic', 'gemini', 'vertex'];

export interface LiteraryCase {
  name: string;
  preset: string;
  protocol: Protocol;
  mode: 'regular' | 'opening';
  edition: 'v2' | 'v3';
  kind: 'exploration' | 'adventure';
  seed?: number;
  love?: boolean;
  key?: boolean;
}

export const matrix = writers.flatMap(preset => protocols.flatMap(protocol =>
  (['v2', 'v3'] as const).flatMap(edition => (['opening', 'regular'] as const).flatMap(mode =>
    (['exploration', 'adventure'] as const).map(kind => ({
      preset, protocol, edition, mode, kind, name: [preset, kind, mode, edition, protocol].join('_'),
    }))))));

type Extension = Pick<LiteraryCase, 'name' | 'preset'> & Partial<LiteraryCase>;
const group = (samples: Extension[], edition: LiteraryCase['edition'] = 'v3'): LiteraryCase[] =>
  samples.map(row => ({ kind: 'exploration', mode: 'regular', edition, protocol: 'openai', ...row }));

const seven = writers.slice(0, 7);
export const extensions: Record<string, LiteraryCase[]> = {
  menus: group(literaryOptions.filter(row => !row.name.startsWith('edit-'))),
  edits: group(literaryOptions.filter(row => row.name.startsWith('edit-')).map(row => ({
    ...row, key: row.name === 'edit-reset' || row.name === 'edit-partial',
  }))),
  replies: group(replyCases.filter(row => row.name !== 'reply-city-handoff'), 'v2'),
  handoff: group(replyCases.filter(row => row.name === 'reply-city-handoff')),
  books: group(seven.map((preset, i) => ({ name: 'books-' + preset, preset,
    edition: i % 2 === 0 ? 'v3' : 'v2', key: i === 0 }))),
  history: group(seven.map(preset => ({ name: 'layered-' + preset, preset }))),
  contexts: group([
    { name: 'system-faction', preset: 'peinture-1124' },
    { name: 'system-custom', preset: 'meowssiah' },
    { name: 'household', preset: 'huluhulu-120' },
    { name: 'legacy-frozen', preset: 'peinture-1118', edition: 'v2' },
    { name: 'after-arrival', preset: 'meowssiah-219', protocol: 'vertex' },
    { name: 'city-blueprint', preset: 'creation-corridor-086', mode: 'opening', kind: 'adventure' },
    ...[0, 1, 4294967295].map(seed => ({ name: 'shield-' + seed, preset: 'peinture-1203', seed })),
  ]),
};

// Installed by Playwright in the page and each isolated frame before application scripts run.
function entropy(seed: number) {
  let state = seed;
  const next = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state;
  };
  Math.random = () => next() / 4294967296;
  Crypto.prototype.getRandomValues = buffer => {
    if (!buffer) throw Error('buffer');
    const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    for (let i = 0; i < bytes.length; i++) bytes[i] = next() >>> 24;
    return buffer;
  };
  Crypto.prototype.randomUUID = () => `72120300-0456-4278-9012-${next().toString(16).padStart(12, '0')}`;
}

// String expressions run as browser ESM even when the CLI loads this module with Vite SSR.
const runtime = "import('/src/tests/fixtures/literaryRuntime.ts')";
export async function openWriter(page: Page, sample: LiteraryCase, natural = false) {
  const { preset, seed = 17 } = sample;
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, route => route.abort());
  await page.route('**/literary-fixture.html', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><html lang="zh-CN"><body></body></html>',
  }));
  if (!natural) {
    await page.clock.setFixedTime(new Date('2026-10-18T00:00:00Z'));
    await page.addInitScript(entropy, seed);
  }
  const delivery = preset === 'heijin-native-story-delivery';
  const literary = preset !== 'native' && !delivery;
  await page.addInitScript(settings => {
    if (window === window.top && !localStorage.getItem('heijin.story-presets.v1'))
      localStorage.setItem('heijin.story-presets.v1', JSON.stringify(settings));
  }, { enabled: literary, selected: literary ? preset : null, packages: delivery
    ? { [preset]: { version: '1', entries: {}, scripts: { [controls.mainScript]: { enabled: true } } } } : {} });
  await page.goto('/literary-fixture.html');
  if (literaryOptions.some(row => row.name === sample.name)) {
    await page.evaluate(`import('/src/tests/fixtures/literaryOptions.ts').then(m => m.applyLiteraryOption(${JSON.stringify(sample.name)}))`);
    await page.reload();
  }
  return page.evaluate(`${runtime}.then(m => m.boot(${JSON.stringify(preset)}))`) as ReturnType<typeof Browser.boot>;
}

export async function replay(page: Page, sample: LiteraryCase, natural = false) {
  if (!natural) {
    await page.evaluate(entropy, sample.seed ?? 17);
    // Session frames (e.g. the Oracle sandbox) are short-lived, seeded on creation above.
    for (const element of await page.locator('iframe[data-tavern-script]').elementHandles()) {
      const frame = await element.contentFrame();
      if (!frame) throw Error('Detached tavern script');
      await frame.evaluate(entropy, sample.seed ?? 17);
    }
  }
  const data = await page.evaluate<string>(`${runtime}.then(m => m.capture(${JSON.stringify(sample)})).then(JSON.stringify)`);
  return JSON.parse(data) as Awaited<ReturnType<typeof Browser.capture>>;
}
