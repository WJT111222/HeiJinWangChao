import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';

const revision = '8bd6bc19cfaa34fc49c57f3a499ff07bbf5fe388';

// 加载更新前 main 的真实 UI、存档仓储与备份入口。仅旧页面的静态资源来自旧构建，两页共享同一来源。
export async function buildSaveV15(info: TestInfo) {
  const root = info.outputPath('main-v15');
  mkdirSync(root, { recursive: true });
  const files = ['src', 'prompts', 'tsconfig.json'];
  if (spawnSync('git', ['cat-file', '-e', revision]).status === 0) {
    const tar = resolve(root, 'main.tar');
    execFileSync('git', ['archive', '--output=' + tar, revision, ...files]);
    execFileSync('tar', ['-xf', tar, '-C', root]);
    rmSync(tar);
  } else {
    // CI 浅克隆不一定包含旧提交。只在临时目录取固定版本，不动当前工作树。
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root });
    git('init', '--quiet');
    git('remote', 'add', 'origin', 'https://github.com/WJT111222/HeiJinWangChao.git');
    git('fetch', '--quiet', '--depth=1', '--filter=blob:none', '--no-tags', 'origin', revision);
    git('restore', '--source=' + revision, '--worktree', '--', ...files);
    rmSync(resolve(root, '.git'), { recursive: true });
  }
  symlinkSync(resolve('node_modules'), resolve(root, 'node_modules'), 'junction');
  const entry = resolve(root, 'client.ts');
  writeFileSync(
    entry,
    `
    import './src/main';
    export { SaveRepository, saveDatabaseVersion } from './src/services/storage/saveRepository';
    export { parseBackup, serializeBackup } from './src/services/storage/backup';
    export { initialCompanionCreation } from './src/tests/fixtures/initialCompanions';
    export { createProfileSave } from './src/ui/creation/model';
    export { defaultSettings } from './src/ui/settings/model';
    export { OpeningPackStore } from './src/ui/creation/openingPacks';
  `
  );
  const { build } = await import('vite');
  const built = await build({
    root,
    define: { 'process.env.NODE_ENV': '"production"' },
    configFile: false,
    publicDir: false,
    logLevel: 'error',
    base: '/legacy-v15/',
    build: {
      write: false,
      target: 'safari16',
      lib: { entry, formats: ['es'], fileName: () => 'client.js', cssFileName: 'legacy' },
    },
  });
  const bundle = Array.isArray(built) ? built[0] : built;
  if (!('output' in bundle)) throw Error('V15 build failed');
  rmSync(root, { recursive: true });
  return bundle.output;
}

export async function openSaveV15(page: Page, assets: Awaited<ReturnType<typeof buildSaveV15>>) {
  await page.route('**/legacy-v15/**', (route) => {
    const name = new URL(route.request().url()).pathname.slice('/legacy-v15/'.length);
    if (name === 'index.html')
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="legacy.css"><div id="root"></div>',
      });
    const file = assets.find((f) => f.fileName === name);
    if (!file) return route.abort();
    return route.fulfill({
      contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript',
      body: file.type === 'chunk' ? file.code : Buffer.from(file.source),
    });
  });
  await page.goto('/legacy-v15/index.html#create');
  return page.evaluateHandle(async () => {
    const client = await import('/legacy-v15/client.js' as string);
    if (client.saveDatabaseVersion !== 15) throw Error('expected main V15');
    let superseded = 0;
    const repo = await client.SaveRepository.open(undefined, indexedDB, () => superseded++);
    return { client, repo, closed: () => superseded };
  });
}
