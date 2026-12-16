import { execFile } from 'node:child_process';
import { log } from 'node:console';
import process from 'node:process';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import baseline from './fixtures/prompt-cache-baseline.json';

const idleReference = {
  story: { chars: 35990 / 40984, tokens: 42338 / 44800 },
  entities: { chars: 58180 / 62887, tokens: 38049 / 40002 },
  variables: { chars: 69037 / 73825, tokens: 40812 / 42872 },
  world: { chars: 72361 / 78693, tokens: 46904 / 49649 },
} as const;

interface PrefixSample {
  stage: keyof typeof idleReference;
  sample: string;
  domains?: string[];
  modules: string[];
  prefixChars: number;
  totalChars: number;
  prefixTokens: number;
  totalTokens: number;
  sharedCharRatio: number;
  sharedTokenRatio: number;
  wire: Record<string, { sharedCharRatio: number; sharedTokenRatio: number }>;
  digest: string;
}

it('measures native prefix changes over adjacent fixture turns without invoking a model', async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ['scripts/measure-prompt-cache.mjs'], { timeout: 30_000 });
  const rows: PrefixSample[] = JSON.parse(stdout);
  expect(rows.map(({ stage, sample, digest }) => ({ stage, sample, digest }))).toEqual(
    baseline.map(({ stage, sample, digest }) => ({ stage, sample, digest })),
  );
  for (const stage of ['story', 'entities', 'variables', 'world'] as const) {
    const samples = rows.filter(row => row.stage === stage);
    expect(samples.map(row => row.sample)).toEqual([
      'ordinary-1', 'ordinary-2', 'moment', 'after-moment', 'organizations', 'scene-closure',
    ]);
    const [, idle, moment, after, organizations] = samples;
    expect(Object.keys(idle.wire)).toEqual(['openai', 'deepseek', 'gemini', 'anthropic']);
    for (const prefix of [idle, ...Object.values(idle.wire)]) {
      expect(prefix.sharedCharRatio).toBeGreaterThanOrEqual(idleReference[stage].chars - 0.02);
      expect(prefix.sharedTokenRatio).toBeGreaterThanOrEqual(idleReference[stage].tokens - 0.02);
    }
    expect(moment.sharedCharRatio).toBeGreaterThanOrEqual(baseline.find(row => row.stage === stage && row.sample === moment.sample)!.prefixChars / moment.totalChars);
    expect(moment.modules).toContain('shared.moment_actions');
    expect(after.modules).not.toContain('shared.moment_actions');
    if (stage !== 'story') expect(organizations.domains).not.toEqual(after.domains);
  }
  log('PROMPT_CACHE_MEASUREMENT ' + JSON.stringify(rows.map(({ stage, sample, prefixChars, totalChars, prefixTokens, totalTokens, digest }) =>
    ({ stage, sample, prefixChars, totalChars, prefixTokens, totalTokens, digest }))));
}, 35_000);
