import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

// PR #463 merge commit, before PR #464 introduced the CI infrastructure.
const PRE_CI_ARCHITECTURE_SHA = '2c5d6fc894e6f727d45aa242fb1cfe86ac6ded66';
const root = resolve(import.meta.dirname, '../../..');

function hasHistory(cwd: string) {
  return spawnSync('git', ['cat-file', '-e', PRE_CI_ARCHITECTURE_SHA + '^{commit}'], {
    cwd, stdio: 'ignore',
  }).status === 0;
}

export function requireHistory() {
  if (!hasHistory(root)) {
    throw new Error('缺少历史隔离测试基准，请先执行 node src/tests/fixtures/ciHistory.ts');
  }
  return PRE_CI_ARCHITECTURE_SHA;
}

// Run explicitly before the suite. Never fetch during test discovery or execution.
if (import.meta.main) {
  const cwd = resolve(process.argv[2] ?? root);
  if (!hasHistory(cwd)) {
    execFileSync('git', ['fetch', '--no-tags', '--depth=1', '--no-write-fetch-head', 'origin', PRE_CI_ARCHITECTURE_SHA], {
      cwd, stdio: 'inherit',
    });
  }
}
