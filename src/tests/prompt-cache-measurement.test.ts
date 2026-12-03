import { execFile } from 'node:child_process';
import { log } from 'node:console';
import process from 'node:process';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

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
  for (const stage of ['story', 'variables', 'world']) {
    const samples = rows.filter(row => row.stage === stage);
    expect(samples.map(row => row.sample)).toEqual([
      'ordinary-1', 'ordinary-2', 'moment', 'after-moment', 'organizations', 'scene-closure',
    ]);
    const [, idle, moment, after, organizations] = samples;
    expect(idle.sharedCharRatio).toBeGreaterThan(0);
    expect(idle.sharedTokenRatio).toBeGreaterThan(0);
    expect(moment.modules).toContain('shared.moment_actions');
    expect(after.modules).not.toContain('shared.moment_actions');
    if (stage !== 'story') expect(organizations.domains).not.toEqual(after.domains);
  }
  log('PROMPT_CACHE_BASELINE ' + JSON.stringify(rows.map(({ stage, sample, prefixChars, totalChars, prefixTokens, totalTokens, digest }) =>
    ({ stage, sample, prefixChars, totalChars, prefixTokens, totalTokens, digest }))));
}, 35_000);
