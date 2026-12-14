import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';

// Pin the actual pre-#406 client and its domain code. Never build a "V4 client"
// by passing version 4 to the current implementation.
const revision = 'a20c89adc21e50d94f0a6deb59613b32d154bce4';

export async function openV4Page(page: Page, info: TestInfo) {
  const root = info.outputPath('worldbook-v4');
  mkdirSync(root, { recursive: true });
  const git = spawnSync('git', ['cat-file', '-e', revision]).status === 0 ? [] : ['-C', root];
  if (git.length) {
    // CI checks out a single commit. Fetch the pinned sources into the test
    // directory only, without downloading the game's large media assets.
    execFileSync('git', ['init', '--quiet', root]);
    execFileSync('git', [
      ...git,
      'fetch',
      '--quiet',
      '--depth=1',
      '--filter=blob:limit=64k',
      '--no-tags',
      'https://github.com/WJT111222/HeiJinWangChao.git',
      revision,
    ]);
  }
  const entry = 'src/services/storage/worldbookLibrary.ts';
  const input = execFileSync('git', [
    ...git,
    'archive',
    revision,
    entry,
    'src/services/storage/idb.ts',
    'src/domain/common.ts',
    'src/domain/worldbook',
    'src/prompts/overrides.ts',
  ]);
  execFileSync('tar', ['-xf', '-', '-C', root], { input });
  if (git.length) rmSync(resolve(root, '.git'), { recursive: true });
  const { build } = await import('vite');
  const built = await build({
    root,
    configFile: false,
    publicDir: false,
    logLevel: 'error',
    build: { write: false, lib: { entry: resolve(root, entry), formats: ['es'] } },
  });
  const output = (Array.isArray(built) ? built[0] : built).output[0];
  await page.route('**/legacy-v4.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>main V4</title>' })
  );
  await page.route('**/legacy-v4.js', (route) => route.fulfill({ contentType: 'text/javascript', body: output.code }));
  await page.goto('/legacy-v4.html');
  return page.evaluateHandle(async () => {
    const { WorldbookLibrary, WORLDBOOK_LIBRARY_VERSION } = await import('/legacy-v4.js' as string);
    const opened = await WorldbookLibrary.open();
    if (!opened.ok || WORLDBOOK_LIBRARY_VERSION !== 4) throw Error('V4 open failed');
    const changes: (number | null)[][] = [];
    const db: IDBDatabase = opened.library.database;
    db.addEventListener('versionchange', (event) => changes.push([event.oldVersion, event.newVersion]));
    return { lib: opened.library, open: () => WorldbookLibrary.open(), changes };
  });
}
