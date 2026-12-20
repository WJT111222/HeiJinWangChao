import { externalDevMaps } from './scripts/externalDevMaps';
import { assistantKnowledge } from './scripts/assistantKnowledge';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { prototypeSandbox } from './experiments/spreset/devServer';
import { oracleSandbox } from './experiments/meowssiah/plugin';
import { oracle219Sources } from './experiments/meowssiah219/plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

function buildVersion() {
  const isCommit = (value: string) => /^[0-9a-f]{40}$/.test(value);
  const cloudflareCommit = process.env.WORKERS_CI_COMMIT_SHA?.trim().toLowerCase();
  if (cloudflareCommit && isCommit(cloudflareCommit)) return cloudflareCommit;

  try {
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: import.meta.dirname,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (isCommit(commit)) return commit;
  } catch {
    // A source archive may have no Git metadata or git executable.
  }
  return 'unavailable';
}

export default defineConfig(({ command }) => ({
  server: { warmup: { clientFiles: ['./src/main.tsx', './src/ui/game/GameScreen.tsx'] } },
  define: {
    'import.meta.env.VITE_FEEDBACK_BUILD': JSON.stringify(command === 'build' ? buildVersion() : 'development'),
  },
  plugins: [externalDevMaps(), react(), assistantKnowledge(), prototypeSandbox(), oracleSandbox(), oracle219Sources(), {
    name: 'distribution-notices',
    apply: 'build',
    generateBundle() {
      for (const fileName of ['LICENSE.md', 'THIRD_PARTY_NOTICES.md', 'docs/background-music.md']) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(new URL(fileName, import.meta.url)) });
      }
    },
  }],
  build: { rolldownOptions: { input: ['index.html', 'theater-host.html'] }, target: ['ios16', 'safari16', 'chrome111', 'edge111', 'firefox114'] },
  test: {
    environment: 'node',
    setupFiles: ['fake-indexeddb/auto'],
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
}));
