import { execFile } from 'node:child_process';
import { log } from 'node:console';
import process from 'node:process';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import baseline from './fixtures/prompt-cache-baseline.json';

interface PrefixSample {
  stage: 'story' | 'variables' | 'world';
  sample: string;
  domains?: string[];
  modules: string[];
  prefixChars: number;
  totalChars: number;
  prefixTokens: number;
  totalTokens: number;
  sharedCharRatio: number;
  sharedTokenRatio: number;
  digest: string;
}

it('measures native prefix changes over adjacent fixture turns without invoking a model', async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ['scripts/measure-prompt-cache.mjs'], { timeout: 30_000 });
  const rows: PrefixSample[] = JSON.parse(stdout);
  expect(rows.map(({ stage, sample, digest }) => ({ stage, sample, digest }))).toEqual(
    baseline.map(({ stage, sample, digest }) => ({ stage, sample, digest })),
  );
  for (const stage of ['story', 'variables', 'world'] as const) {
    const samples = rows.filter(row => row.stage === stage);
    expect(samples.map(row => row.sample)).toEqual([
      'ordinary-1', 'ordinary-2', 'moment', 'after-moment', 'organizations', 'scene-closure',
    ]);
    const [, idle, moment, after, organizations] = samples;
    const previousIdle = baseline.find(row => row.stage === stage && row.sample === idle.sample)!;
    expect(idle.sharedCharRatio).toBeGreaterThanOrEqual(previousIdle.prefixChars / previousIdle.totalChars - 0.02);
    expect(idle.sharedTokenRatio).toBeGreaterThanOrEqual(previousIdle.prefixTokens / previousIdle.totalTokens - 0.02);
    expect(moment.sharedCharRatio).toBeGreaterThan(baseline.find(row => row.stage === stage && row.sample === moment.sample)!.prefixChars / moment.totalChars);
    expect(moment.modules).toContain('shared.moment_actions');
    expect(after.modules).not.toContain('shared.moment_actions');
    if (stage !== 'story') expect(organizations.domains).not.toEqual(after.domains);
  }
  log('PROMPT_CACHE_MEASUREMENT ' + JSON.stringify(rows.map(({ stage, sample, prefixChars, totalChars, prefixTokens, totalTokens, digest }) =>
    ({ stage, sample, prefixChars, totalChars, prefixTokens, totalTokens, digest }))));
}, 35_000);
