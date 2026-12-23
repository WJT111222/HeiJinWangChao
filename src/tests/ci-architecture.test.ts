import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  evaluateGate,
  evaluateTier3Gate,
  loadShardReportsFromDir,
  TIER12_JOB_TITLES,
  TIER3_JOB_TITLES,
  type ShardReport,
} from '../../scripts/ci-gate.mjs';
import {
  analyzeImpact,
  buildDependencyGraph,
  collectGitChangedFiles,
  detectDynamicRuntimeDependency,
  isPureDocumentationFile,
  SPECIALIST_DOMAINS,
  type DependencyGraph,
} from '../../scripts/ci-impact.mjs';
import {
  areAptLocksFree,
  installPlaywrightBrowser,
  runTimedCommand,
  switchUbuntuMirror,
  waitForAptLocksReleased,
  type TimedCommandOptions,
} from '../../scripts/ci-install-browser.mjs';
import {
  buildShardReport,
  inspectTargetRepository,
  resolveTier3Profile,
  validateCommitShaInput,
} from '../../scripts/ci-prepare-tier3.mjs';

const ROOT_DIR = resolve(import.meta.dirname, '../..');
// PR #463 merge commit and the base of PR #464, before the new CI infrastructure.
const PRE_CI_ARCHITECTURE_SHA = '2c5d6fc894e6f727d45aa242fb1cfe86ac6ded66';

function makeAllPassedShards(): ShardReport[] {
  return Array.from({ length: 8 }, (_, idx) => ({
    shard: idx + 1,
    status: 'passed',
    counts: '132 passed',
    failedTests: [],
    targetSha: '2945947294594729459472945947294594729459',
    infraSha: '2945947294594729459472945947294594729459',
  }));
}

describe('三级 CI 架构：真实依赖图影响路由、浏览器镜像容灾、发布严格模式与历史版本隔离', () => {
  let graph: DependencyGraph;

  beforeAll(() => {
    graph = buildDependencyGraph(ROOT_DIR);
  });

  it('场景 1：纯文档修改走轻量检查，但运行时/测试引用的契约文档与提示词绝不能绕过代码检查', () => {
    const pureDocs = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: ['README.md', 'DEVELOPMENT.md', 'docs/CURRENT_ARCHITECTURE.md'],
      graph,
    });
    expect(pureDocs.docs_only).toBe(true);
    expect(pureDocs.fallback).toBe(false);
    expect(pureDocs.run_tier1).toBe(false);
    expect(pureDocs.expected_jobs).toEqual(['docs-check']);
    for (const domain of SPECIALIST_DOMAINS) {
      expect(pureDocs[`run_${domain}`]).toBe(false);
    }

    for (const nonPureFile of [
      'docs/OUTPUT_CONTRACT.md',
      'docs/background-music.md',
      'LICENSE.md',
      'THIRD_PARTY_NOTICES.md',
      'announcements/current.json',
      'prompts/manifest.json',
    ]) {
      expect(isPureDocumentationFile(nonPureFile, graph.referencedAssets)).toBe(false);
      const res = analyzeImpact({
        eventName: 'pull_request',
        changedFiles: ['README.md', nonPureFile],
        graph,
      });
      expect(res.docs_only).toBe(false);
      expect(res.run_tier1).toBe(true);
      expect(res.expected_jobs).toContain('check');
      expect(res.expected_jobs).toContain('core');
    }
  });

  it('场景 2：普通 UI 叶子修改仅触发第一级与界面 WebKit 专项，不扩散至无关后端专项', () => {
    const uiLeaf = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: ['src/ui/panels/NpcPanel.tsx', 'src/ui/game/SceneDetails.tsx', 'src/ui/game/city-night.css'],
      graph,
    });
    expect(uiLeaf.docs_only).toBe(false);
    expect(uiLeaf.fallback).toBe(false);
    expect(uiLeaf.expected_jobs).toEqual(['check', 'core', 'ui-webkit']);
    expect(uiLeaf.run_storage).toBe(false);
    expect(uiLeaf.run_cross_tab).toBe(false);
    expect(uiLeaf.run_worldbook).toBe(false);
    expect(uiLeaf.run_assistant).toBe(false);
    expect(uiLeaf.run_gameplay).toBe(false);
    expect(uiLeaf.run_images).toBe(false);
  });

  it('场景 3：NPC 头像及图片系统修改精确命中图片专项与关联界面（跨备份改动时自动取并集）', () => {
    const avatarUiOnly = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: [
        'src/services/images/avatarImage.ts',
        'src/ui/images/ImageGallery.tsx',
        'src/ui/panels/NpcPanel.tsx',
        'e2e/npc-custom-avatar.spec.ts',
      ],
      graph,
    });
    expect(avatarUiOnly.expected_jobs).toEqual(['check', 'core', 'ui-webkit', 'images']);
    expect(avatarUiOnly.run_assistant).toBe(false);
    expect(avatarUiOnly.run_worldbook).toBe(false);

    const pr463Full = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: [
        'src/services/images/avatarImage.ts',
        'src/services/images/library.ts',
        'src/services/images/model.ts',
        'src/services/storage/backup.ts',
        'src/services/storage/saveRepository.ts',
        'src/ui/images/ImageGallery.tsx',
        'src/ui/images/ImageScope.tsx',
        'src/ui/images/ImageSettings.tsx',
        'src/ui/images/PictureThumb.tsx',
        'src/ui/panels/NpcPanel.tsx',
        'src/ui/phone/PhoneChats.tsx',
        'src/ui/game/StoryReadingView.tsx',
        'src/ui/game/GameScreen.tsx',
        'e2e/npc-custom-avatar.spec.ts',
      ],
      graph,
    });
    expect(pr463Full.run_images).toBe(true);
    expect(pr463Full.run_storage).toBe(true);
    expect(pr463Full.run_cross_tab).toBe(true);
    expect(pr463Full.run_ui_webkit).toBe(true);
    // saveRepository.ts 在真实仓库中被 OracleConsole.tsx 与测试夹具导入，反向依赖闭包如实覆盖关联域，不人为截断
    expect(pr463Full.run_worldbook).toBe(true);
  });

  it('场景 4：存档与数据库底层修改触发数据库升级、存档恢复、跨标签及间接依赖模块', () => {
    const storageCore = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: [
        'src/services/storage/saveDatabaseOpen.ts',
        'src/services/storage/migrations.ts',
        'src/services/storage/backup.ts',
      ],
      graph,
    });
    expect(storageCore.run_storage).toBe(true);
    expect(storageCore.run_cross_tab).toBe(true);
    expect(storageCore.run_images).toBe(true);
    expect(storageCore.expected_jobs).toContain('storage-upgrade');
    expect(storageCore.expected_jobs).toContain('storage-recovery');
    expect(storageCore.expected_jobs).toContain('cross-tab');
  });

  it('场景 5：世界书及提示词修改支持书库独立轻量 WebKit 验收，修改底层共享组装器时自动覆盖下游并去重', () => {
    const worldbookOnly = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: ['src/domain/worldbook/importCharacterBook.ts', 'src/ui/settings/WorldbookLibrary.tsx'],
      graph,
    });
    expect(worldbookOnly.run_worldbook).toBe(true);
    expect(worldbookOnly.run_ui_webkit).toBe(false);
    expect(worldbookOnly.run_worldbook_webkit).toBe(true);
    expect(worldbookOnly.expected_jobs).toContain('worldbook-chromium');
    expect(worldbookOnly.expected_jobs).toContain('worldbook-webkit');
    expect(worldbookOnly.run_images).toBe(false);
    expect(worldbookOnly.run_storage).toBe(false);

    const worldbookPrompt = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: ['src/domain/worldbook/trigger.ts', 'src/prompts/storyPacing.ts'],
      graph,
    });
    expect(worldbookPrompt.run_worldbook).toBe(true);
    expect(worldbookPrompt.run_ui_webkit).toBe(true);
    expect(worldbookPrompt.run_worldbook_webkit).toBe(false);
    expect(worldbookPrompt.run_gameplay).toBe(true);
    expect(worldbookPrompt.run_assistant).toBe(true);
    expect(worldbookPrompt.run_images).toBe(false);
  });

  it('场景 6：正文与变量结算修改精确触发 gameplay，并如实传播至直接调用回合协调器/阶段类的下游测试，跳过无关专项', () => {
    // 6a: 独立记忆摘要记录模块 -> 仅触发 check + core + gameplay
    const memoryLeaf = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: ['src/workflows/memorySummaryRecords.ts'],
      graph,
    });
    expect(memoryLeaf.expected_jobs).toEqual(['check', 'core', 'gameplay']);

    // 6b: 正文、变量与回合提交核心工作流 -> 覆盖 gameplay 及真实导入 storyStage/turnCoordinator 的 WebKit 旅程与世界书契约，跳过存档/跨标签/浮生/图片
    const storyVariables = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: [
        'src/workflows/storyStage.ts',
        'src/workflows/variableStage.ts',
        'src/services/validation/turnCommit.ts',
      ],
      graph,
    });
    expect(storyVariables.run_gameplay).toBe(true);
    expect(storyVariables.run_ui_webkit).toBe(true);
    expect(storyVariables.run_worldbook).toBe(true);
    expect(storyVariables.run_storage).toBe(false);
    expect(storyVariables.run_cross_tab).toBe(false);
    expect(storyVariables.run_images).toBe(false);
    expect(storyVariables.run_assistant).toBe(false);
  });

  it('场景 7：浮生助手修改仅触发第一级与浮生 WebKit 专项', () => {
    const assistantChange = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: ['src/assistant/session.ts', 'src/ui/assistant/AssistantDialog.tsx'],
      graph,
    });
    expect(assistantChange.expected_jobs).toEqual(['check', 'core', 'assistant-webkit']);
    expect(assistantChange.run_ui_webkit).toBe(false);
    expect(assistantChange.run_storage).toBe(false);
    expect(assistantChange.run_worldbook).toBe(false);
    expect(assistantChange.run_images).toBe(false);
  });

  it('场景 8：跨多个共享模块的大型修改触发全套并集且消除 WebKit 子集重复', () => {
    const crossModule = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: ['src/domain/state.ts', 'src/ui/Dialog.tsx', 'src/services/storage/saveRepository.ts'],
      graph,
    });
    for (const domain of SPECIALIST_DOMAINS) {
      expect(crossModule[`run_${domain}`]).toBe(true);
    }
    expect(crossModule.run_worldbook_webkit).toBe(false);
    expect(crossModule.expected_jobs).toEqual([
      'check',
      'core',
      'storage-upgrade',
      'storage-recovery',
      'cross-tab',
      'ui-webkit',
      'worldbook-chromium',
      'assistant-webkit',
      'gameplay',
      'images',
    ]);
  });

  it('专项修复核验（P1）：真实仓库公共 E2E 辅助模块（e2e/helpers/test.ts 等）与 Web Worker 反向依赖传播绝不漏检', () => {
    // 复审离线复现场景：修改 e2e/helpers/test.ts 必须传播至其下游所有 helper 与 spec，覆盖全部七大专项域
    const e2eBaseHelper = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: ['e2e/helpers/test.ts'],
      graph,
    });
    expect(e2eBaseHelper.fallback).toBe(false);
    for (const domain of SPECIALIST_DOMAINS) {
      expect(e2eBaseHelper[`run_${domain}`]).toBe(true);
    }
    expect(e2eBaseHelper.expected_jobs).toEqual([
      'check',
      'core',
      'storage-upgrade',
      'storage-recovery',
      'cross-tab',
      'ui-webkit',
      'worldbook-chromium',
      'assistant-webkit',
      'gameplay',
      'images',
    ]);

    // 浮生 E2E 辅助模块同时被 e2e/assistant-*.spec.ts 与 e2e/city-night-followups.spec.ts 导入 -> 触发 assistant + ui_webkit，但不扩散到 storage/images
    const assistantHelper = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: ['e2e/helpers/assistantActions.ts'],
      graph,
    });
    expect(assistantHelper.run_assistant).toBe(true);
    expect(assistantHelper.run_ui_webkit).toBe(true);
    expect(assistantHelper.run_storage).toBe(false);
    expect(assistantHelper.run_images).toBe(false);

    // 真实仓库 Web Worker `new URL(..., import.meta.url)` 静态边与领域传播验证
    expect(
      graph.reverseRuntime
        .get('src/services/storage/history/codec.worker.ts')
        ?.has('src/services/storage/history/worker.ts'),
    ).toBe(true);
    expect(
      graph.reverseRuntime
        .get('src/services/worldbook/triggerWorker.ts')
        ?.has('src/services/worldbook/triggerHost.ts'),
    ).toBe(true);

    const codecWorkerImpact = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: ['src/services/storage/history/codec.worker.ts'],
      graph,
    });
    expect(codecWorkerImpact.run_storage).toBe(true);

    const triggerWorkerImpact = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: ['src/services/worldbook/triggerWorker.ts'],
      graph,
    });
    expect(triggerWorkerImpact.run_worldbook).toBe(true);
  });

  const unknownModule = 'src/services/unclassified/deep/engine.ts';
  const imageSpec = 'e2e/npc-custom-avatar.spec.ts';
  const worldbookSpec = 'e2e/main-worldbooks.spec.ts';
  const assistantSpec = 'e2e/assistant-chat.spec.ts';
  const allJobs = ['check', 'core', 'storage-upgrade', 'storage-recovery', 'cross-tab', 'ui-webkit',
    'worldbook-chromium', 'assistant-webkit', 'gameplay', 'images'];

  it.each([
    ['单独未知模块', []],
    ['混合图片', [imageSpec]],
    ['混合世界书', [worldbookSpec]],
    ['混合浮生', [assistantSpec]],
  ] as const)('真实仓库依赖图逐文件判断保守降级（%s）', (_scenario, known) => {
    const plan = analyzeImpact({ changedFiles: [...known, unknownModule], graph });
    expect(plan.fallback).toBe(true);
    expect(plan.fallback_reason).toContain(unknownModule);
    expect(plan.expected_jobs).toEqual(allJobs);
  });

  it('真实仓库中多个已知文件取专项并集，纯文档不扩展专项', () => {
    const known = analyzeImpact({ changedFiles: [imageSpec, worldbookSpec, assistantSpec], graph });
    expect(known.fallback).toBe(false);
    expect(known.expected_jobs).toEqual([
      'check', 'core', 'worldbook-chromium', 'worldbook-webkit', 'assistant-webkit', 'images',
    ]);

    const docsAndImage = analyzeImpact({ changedFiles: [imageSpec, 'docs/prompt-review-notes.md'], graph });
    expect(docsAndImage.fallback).toBe(false);
    expect(docsAndImage.expected_jobs).toEqual(['check', 'core', 'images']);
  });

  it('最小图逐个验证未知模块及其反向依赖，兼容同一 PR 中的已知文件', () => {
    const fixtureDir = mkdtempSync(join(tmpdir(), 'ci-impact-graph-'));
    try {
      const imported = 'src/services/unclassified/deep/imported.ts';
      const bridge = 'src/services/unclassified/bridge.ts';
      const image = 'src/services/images/deep/image.ts';
      for (const [file, source] of [
        ['package.json', '{}'],
        ['src/main.tsx', ''],
        [unknownModule, 'export const orphan = 0;'],
        [imported, 'export const payload = 0;'],
        [bridge, "export { payload } from './deep/imported';"],
        [image, "export { payload } from '../../unclassified/bridge';"],
        [imageSpec, ''],
        [worldbookSpec, ''],
        [assistantSpec, ''],
      ]) {
        mkdirSync(join(fixtureDir, file, '..'), { recursive: true });
        writeFileSync(join(fixtureDir, file), source);
      }
      const fixtureGraph = buildDependencyGraph(fixtureDir);
      expect(fixtureGraph.allFilesSet.has(unknownModule)).toBe(true);
      expect(fixtureGraph.reverseRuntime.get(imported)?.has(bridge)).toBe(true);
      expect(fixtureGraph.reverseRuntime.get(bridge)?.has(image)).toBe(true);

      for (const known of [[], [imageSpec], [worldbookSpec], [assistantSpec]]) {
        const plan = analyzeImpact({ changedFiles: [...known, unknownModule], graph: fixtureGraph });
        expect(plan.fallback).toBe(true);
        expect(plan.expected_jobs).toEqual(allJobs);
      }
      const classified = analyzeImpact({ changedFiles: [imported, assistantSpec, 'README.md'], graph: fixtureGraph });
      expect(classified.fallback).toBe(false);
      expect(classified.expected_jobs).toEqual(['check', 'core', 'assistant-webkit', 'images']);
    } finally {
      rmSync(fixtureDir, { recursive: true, force: true });
    }
  });

  it('Git 差异保留多级目录新增、重命名两端和删除，删除的旧依赖图需要保守调度', () => {
    const fixtureDir = mkdtempSync(join(tmpdir(), 'ci-impact-diff-'));
    const git = (...args: string[]) => execFileSync(
      'git', ['-C', fixtureDir, '-c', 'user.name=CI Test', '-c', 'user.email=ci@example.invalid', ...args],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
    try {
      git('init', '-q');
      const knownImage = 'src/services/images/deep/engine.ts';
      mkdirSync(join(fixtureDir, knownImage, '..'), { recursive: true });
      writeFileSync(join(fixtureDir, 'package.json'), '{}');
      writeFileSync(join(fixtureDir, 'src/main.tsx'), '');
      writeFileSync(join(fixtureDir, knownImage), 'export const first = 1;');
      git('add', '.');
      git('commit', '-qm', 'Known image module');
      let baseSha = git('rev-parse', 'HEAD');

      mkdirSync(join(fixtureDir, unknownModule, '..'), { recursive: true });
      mkdirSync(join(fixtureDir, assistantSpec, '..'), { recursive: true });
      writeFileSync(join(fixtureDir, unknownModule), 'export const second = 2;');
      writeFileSync(join(fixtureDir, assistantSpec), '');
      git('add', '.');
      git('commit', '-qm', 'Add nested module and assistant test');
      const checkDiff = (expected: string[]) => {
        const changedFiles = collectGitChangedFiles(fixtureDir, baseSha);
        expect([...changedFiles].sort()).toEqual([...expected].sort());
        const plan = analyzeImpact({ changedFiles, graph: buildDependencyGraph(fixtureDir) });
        expect(plan.fallback).toBe(true);
        expect(plan.expected_jobs).toEqual(allJobs);
      };
      checkDiff([unknownModule, assistantSpec]);

      baseSha = git('rev-parse', 'HEAD');
      const renamed = 'src/services/images/deep/moved.ts';
      git('mv', unknownModule, renamed);
      git('commit', '-qm', 'Move the module into a classified directory');
      checkDiff([unknownModule, renamed]);

      baseSha = git('rev-parse', 'HEAD');
      git('rm', knownImage);
      writeFileSync(join(fixtureDir, assistantSpec), '// update an unrelated test');
      git('add', '.');
      git('commit', '-qm', 'Delete the module and update an assistant test');
      checkDiff([knownImage, assistantSpec]);
    } finally {
      rmSync(fixtureDir, { recursive: true, force: true });
    }
  });

  it('专项修复核验（P1）：未识别的新生产模块、动态运行时依赖及关键 CI 基础设施变更均启用保守全量调度', () => {
    // 1. 未登记的新生产模块路径
    const unknownProd = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: ['src/newSubsystem/experimentalEngine.ts'],
      graph,
    });
    expect(unknownProd.fallback).toBe(true);
    expect(unknownProd.fallback_reason).toContain('未登记的新生产源码模块');
    for (const domain of SPECIALIST_DOMAINS) {
      expect(unknownProd[`run_${domain}`]).toBe(true);
    }

    // 2. 真实仓库中的动态 import.meta.glob（src/prompts/loader.ts）触发保守调度，而代码生成字符串（scriptHost.ts）不误报
    expect(graph.dynamicRuntimeFiles.get('src/prompts/loader.ts')).toBe('import.meta.glob');
    expect(graph.dynamicRuntimeFiles.has('src/presets/tavern/scriptHost.ts')).toBe(false);

    const dynamicLoader = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: ['src/prompts/loader.ts'],
      graph,
    });
    expect(dynamicLoader.fallback).toBe(true);
    expect(dynamicLoader.fallback_reason).toContain('import.meta.glob');

    // 动态 import 语法检测边界核验
    expect(detectDynamicRuntimeDependency('const m = await import(modulePath);')).toBe('import(modulePath)');
    expect(detectDynamicRuntimeDependency('const m = await import(`./plugins/${id}.js`);')).toContain('import(');
    expect(detectDynamicRuntimeDependency("const files = import.meta.glob('./*.md');")).toBe('import.meta.glob');
    expect(detectDynamicRuntimeDependency("const m = await import('./static.js');")).toBeNull();
    expect(detectDynamicRuntimeDependency("type T = import('./types').Foo;")).toBeNull();
    expect(detectDynamicRuntimeDependency("const code = 'import(' + JSON.stringify(url) + ')';")).toBeNull();

    // 3. 关键 CI 工作流、公共 Action 与调度脚本变更
    for (const ciInfraFile of [
      '.github/workflows/ci.yml',
      '.github/workflows/full-regression.yml',
      '.github/actions/setup-ci/action.yml',
      'scripts/ci-impact.mjs',
      'scripts/ci-gate.mjs',
      'scripts/ci-install-browser.mjs',
      'scripts/ci-prepare-tier3.mjs',
    ]) {
      const ciImpact = analyzeImpact({
        eventName: 'pull_request',
        changedFiles: [ciInfraFile],
        graph,
      });
      expect(ciImpact.fallback).toBe(true);
      for (const domain of SPECIALIST_DOMAINS) {
        expect(ciImpact[`run_${domain}`]).toBe(true);
      }
    }
  });

  it('专项修复核验（P1）：浏览器安装器覆盖缓存命中、缓存未命中、缓存不完整、进程组超时清理、apt 锁释放核验及备用镜像切换', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'ci-browser-test-'));
    try {
      const cacheDir = join(tempDir, 'apt-cache');
      const archiveDir = join(tempDir, 'sys-archives');
      mkdirSync(cacheDir, { recursive: true });
      mkdirSync(archiveDir, { recursive: true });

      // 1. 真实子进程组超时清理与内核 flock 锁释放校验（绝不删除锁文件）
      const lockFile = join(tempDir, 'apt-archives-lock');
      writeFileSync(lockFile, '');
      expect(areAptLocksFree([lockFile], false)).toBe(true);

      // 启动持有 flock 锁且带后台子进程的进程组，验证超时后整个进程组退出并释放锁，且锁文件本身完好保留
      const lockHolderScript = `
        const { spawn } = require('node:child_process');
        const sub = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
        setInterval(() => {}, 1000);
      `;
      const timedRes = await runTimedCommand(
        'flock',
        [lockFile, process.execPath, '-e', lockHolderScript],
        { timeoutMs: 350, killGraceMs: 300, asRoot: false, onLog: () => {} },
      );
      expect(timedRes.timedOut).toBe(true);
      expect(timedRes.ok).toBe(false);
      await expect(
        waitForAptLocksReleased({ lockFiles: [lockFile], useSudo: false, maxWaitMs: 3_000, pollIntervalMs: 50 }),
      ).resolves.toBe(true);
      // 锁文件必须依然存在（严禁通过强删锁文件绕过）
      expect(existsSync(lockFile)).toBe(true);

      // 验证当仍有进程长期持锁时，waitForAptLocksReleased 必须如实报错而非强删锁文件
      const activeLocker = spawn('flock', [lockFile, 'sleep', '10'], { detached: true, stdio: 'ignore' });
      try {
        await new Promise((r) => setTimeout(r, 120));
        expect(areAptLocksFree([lockFile], false)).toBe(false);
        await expect(
          waitForAptLocksReleased({ lockFiles: [lockFile], useSudo: false, maxWaitMs: 250, pollIntervalMs: 60 }),
        ).rejects.toThrow('拒绝强删锁文件');
        expect(existsSync(lockFile)).toBe(true);
      } finally {
        if (activeLocker.pid) {
          try {
            process.kill(-activeLocker.pid, 'SIGKILL');
          } catch {
            activeLocker.kill('SIGKILL');
          }
        }
      }
      await waitForAptLocksReleased({ lockFiles: [lockFile], useSudo: false, maxWaitMs: 3_000, pollIntervalMs: 50 });

      // 2. DEB822 ubuntu.sources（含 azure.archive.ubuntu.com 与 security.ubuntu.com）备用镜像重写验证
      const mockSources = join(tempDir, 'ubuntu.sources');
      writeFileSync(
        mockSources,
        [
          'Types: deb',
          'URIs: http://azure.archive.ubuntu.com/ubuntu/',
          'Suites: noble noble-updates',
          '',
          'Types: deb',
          'URIs: http://security.ubuntu.com/ubuntu/',
          'Suites: noble-security',
          '',
        ].join('\n'),
        'utf8',
      );
      const updated = switchUbuntuMirror('https://mirrors.edge.kernel.org/ubuntu', [mockSources], false);
      expect(updated).toEqual([mockSources]);
      const rewritten = readFileSync(mockSources, 'utf8');
      expect(rewritten).not.toContain('azure.archive.ubuntu.com');
      expect(rewritten).not.toContain('security.ubuntu.com');
      expect(rewritten.match(/https:\/\/mirrors\.edge\.kernel\.org\/ubuntu/g)?.length).toBe(2);

      // 3. 热缓存命中（warm-cache）：离线 dpkg -i + 浏览器无头启动自检直接完成，零在线 apt 请求
      const fakeDeb = join(cacheDir, 'libwebkit-mock_1.0_amd64.deb');
      writeFileSync(fakeDeb, 'x'.repeat(128));
      const warmCommands: string[] = [];
      const warmRes = await installPlaywrightBrowser({
        browser: 'webkit',
        cwd: ROOT_DIR,
        aptCacheDir: cacheDir,
        aptCacheHit: true,
        onLog: () => {},
        ops: {
          playwrightCliPath: null,
          clearSystemArchives: false,
          systemArchiveDir: archiveDir,
          configureAptResilience: () => {},
          waitForAptLocksReleased: async () => true,
          verifyBrowserLaunch: async () => {},
          runTimedCommand: async (cmd, args) => {
            warmCommands.push(`${cmd} ${args.join(' ')}`);
            return { ok: true, code: 0, signal: null, timedOut: false, output: '' };
          },
        },
      });
      expect(warmRes).toEqual({ mode: 'warm-cache', mirrorUsed: null });
      expect(warmCommands.some((c) => c.startsWith('dpkg -i'))).toBe(true);
      expect(warmCommands.some((c) => c.includes('install-deps'))).toBe(false);

      // 4. 缓存不完整（dpkg -i 失败或启动自检缺库）-> 自动执行 dpkg --configure -a 恢复并回退在线补齐 + 重新归档 .deb
      writeFileSync(join(archiveDir, 'libicu-repaired_74_amd64.deb'), 'y'.repeat(160));
      const incompleteSteps: string[] = [];
      const repairedRes = await installPlaywrightBrowser({
        browser: 'webkit',
        cwd: ROOT_DIR,
        aptCacheDir: cacheDir,
        aptCacheHit: true,
        onLog: () => {},
        ops: {
          playwrightCliPath: null,
          clearSystemArchives: false,
          systemArchiveDir: archiveDir,
          configureAptResilience: () => {},
          waitForAptLocksReleased: async () => true,
          verifyBrowserLaunch: async () => {},
          runTimedCommand: async (cmd, args) => {
            const full = `${cmd} ${args.join(' ')}`;
            incompleteSteps.push(full);
            if (cmd === 'dpkg' && args[0] === '-i') {
              return { ok: false, code: 1, signal: null, timedOut: false, output: 'dependency problems' };
            }
            return { ok: true, code: 0, signal: null, timedOut: false, output: '' };
          },
        },
      });
      expect(repairedRes.mode).toBe('cold-primary');
      expect(incompleteSteps).toContain('dpkg --configure -a');
      expect(incompleteSteps).toContain('apt-get -y -f install --no-install-recommends');
      expect(existsSync(join(cacheDir, 'libicu-repaired_74_amd64.deb'))).toBe(true);

      // 5. 冷缓存下载超时 + 锁释放确认 + 备用镜像容灾切换（复现 GitHub job 157970178256 场景）
      const failoverEvents: string[] = [];
      let installAttempt = 0;
      const failoverRes = await installPlaywrightBrowser({
        browser: 'webkit',
        cwd: ROOT_DIR,
        aptCacheDir: join(tempDir, 'cold-cache'),
        aptCacheHit: false,
        mirrors: ['http://archive.ubuntu.com/ubuntu', 'https://mirrors.edge.kernel.org/ubuntu'],
        onLog: () => {},
        ops: {
          playwrightCliPath: null,
          clearSystemArchives: false,
          systemArchiveDir: archiveDir,
          configureAptResilience: () => failoverEvents.push('configure-apt'),
          waitForAptLocksReleased: async () => {
            failoverEvents.push('wait-locks-free');
            return true;
          },
          switchUbuntuMirror: (mirror) => {
            failoverEvents.push(`switch-mirror:${mirror}`);
            return [mockSources];
          },
          verifyBrowserLaunch: async () => {
            failoverEvents.push('verify-launch');
          },
          runTimedCommand: async (cmd, args, opts?: TimedCommandOptions) => {
            const label = `${opts?.asRoot ? 'root:' : ''}${cmd} ${args.slice(0, 2).join(' ')}`;
            failoverEvents.push(label);
            if (args.includes('install-deps')) {
              installAttempt++;
              if (installAttempt === 1) {
                return { ok: false, code: 124, signal: null, timedOut: true, output: 'apt download timed out' };
              }
            }
            return { ok: true, code: 0, signal: null, timedOut: false, output: '' };
          },
        },
      });
      expect(failoverRes).toEqual({
        mode: 'cold-failover',
        mirrorUsed: 'http://archive.ubuntu.com/ubuntu',
      });
      const firstInstallIdx = failoverEvents.indexOf('root:npx playwright install-deps');
      const switchIdx = failoverEvents.indexOf('switch-mirror:http://archive.ubuntu.com/ubuntu');
      expect(firstInstallIdx).toBeGreaterThan(-1);
      expect(switchIdx).toBeGreaterThan(firstInstallIdx);
      // 切换镜像前必须已经执行 wait-locks-free 确认锁释放，且切换后执行 root:apt-get update 与 verify-launch
      expect(failoverEvents.slice(firstInstallIdx, switchIdx)).toContain('wait-locks-free');
      expect(failoverEvents.slice(switchIdx)).toContain('root:apt-get update');
      expect(failoverEvents.at(-1)).toBe('verify-launch');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('统一汇总关卡（CI 验收汇总）：覆盖正常跳过、失败、取消、调度遗漏必跑任务拦截及纯文档模式防伪造校验', () => {
    const baseResults = {
      'docs-check': 'skipped',
      check: 'success',
      core: 'success',
      'storage-upgrade': 'skipped',
      'storage-recovery': 'skipped',
      'cross-tab': 'skipped',
      'ui-webkit': 'skipped',
      'worldbook-chromium': 'skipped',
      'worldbook-webkit': 'skipped',
      'assistant-webkit': 'success',
      gameplay: 'skipped',
      images: 'skipped',
      'custom-e2e': 'skipped',
    };

    const passEval = evaluateGate({
      planResult: 'success',
      expectedJobsRaw: JSON.stringify(['check', 'core', 'assistant-webkit']),
      planFlags: { docs_only: false, run_tier1: true, run_assistant: true },
      jobResults: baseResults,
      targetSha: '2945947',
      infraSha: '2945947',
    });
    expect(passEval.ok).toBe(true);
    expect(passEval.summary).toContain('正常未触发（不在影响范围）');
    expect(passEval.summary).toContain('2945947');

    // 调度输出意外遗漏必跑的第一级 core 或已触发的专项 images -> 汇总关卡必须拦截，绝不错误放行
    const omittedCore = evaluateGate({
      planResult: 'success',
      expectedJobsRaw: JSON.stringify(['check', 'assistant-webkit']),
      planFlags: { docs_only: false, run_tier1: true, run_assistant: true },
      jobResults: { ...baseResults, core: 'skipped' },
    });
    expect(omittedCore.ok).toBe(false);
    expect(omittedCore.errors.some((e) => e.includes('遗漏了必跑关卡') && e.includes('core'))).toBe(true);

    const omittedSpecialist = evaluateGate({
      planResult: 'success',
      expectedJobsRaw: JSON.stringify(['check', 'core']),
      planFlags: { docs_only: false, run_tier1: true, run_images: true },
      jobResults: baseResults,
    });
    expect(omittedSpecialist.ok).toBe(false);
    expect(omittedSpecialist.errors.some((e) => e.includes('遗漏了必跑关卡') && e.includes('images'))).toBe(true);

    // 伪造 docs_only=true 但实际 git 变更包含生产代码 -> 汇总关卡独立复核并阻断
    const spoofedDocsOnly = evaluateGate({
      planResult: 'success',
      expectedJobsRaw: JSON.stringify(['docs-check']),
      planFlags: { docs_only: true },
      changedFiles: ['README.md', 'src/workflows/turn.ts'],
      referencedAssets: graph.referencedAssets,
      jobResults: { ...baseResults, 'docs-check': 'success', check: 'skipped', core: 'skipped' },
    });
    expect(spoofedDocsOnly.ok).toBe(false);
    expect(spoofedDocsOnly.errors.some((e) => e.includes('非纯文档变更'))).toBe(true);

    // 必跑任务失败、取消或意外跳过 -> 必须阻断
    expect(
      evaluateGate({
        planResult: 'success',
        expectedJobsRaw: JSON.stringify(['check', 'core', 'assistant-webkit']),
        jobResults: { ...baseResults, 'assistant-webkit': 'failure' },
      }).ok,
    ).toBe(false);
    expect(
      evaluateGate({
        planResult: 'success',
        expectedJobsRaw: JSON.stringify(['check', 'core', 'assistant-webkit']),
        jobResults: { ...baseResults, core: 'cancelled' },
      }).ok,
    ).toBe(false);
  });

  it('专项修复核验（P1）：第三级验收严格区分正式发版（release）与日常/诊断模式，覆盖全过、部分失败、环境失败、取消及结果缺失', () => {
    expect(resolveTier3Profile({ eventName: 'workflow_dispatch', requestedProfile: undefined })).toBe('release');
    expect(resolveTier3Profile({ eventName: 'schedule', requestedProfile: 'release' })).toBe('daily');
    expect(resolveTier3Profile({ eventName: 'workflow_dispatch', requestedProfile: 'diagnostic' })).toBe('diagnostic');

    const tier3Expected = [
      'full-check',
      'e2e-shards',
      'repeat-stability',
      'storage-upgrade-5x',
      'webkit-full',
      'international-5x',
    ];
    const allGreenJobs = Object.fromEntries(tier3Expected.map((id) => [id, 'success']));

    // 1. 全部通过：release 与 daily 均通过
    const allPassRelease = evaluateTier3Gate({
      prepareResult: 'success',
      expectedJobsRaw: tier3Expected,
      jobResults: allGreenJobs,
      profile: 'release',
      shardReports: makeAllPassedShards(),
      targetSha: '2c5d6fc000000000000000000000000000000000',
      infraSha: '2945947000000000000000000000000000000000',
    });
    expect(allPassRelease.ok).toBe(true);
    expect(allPassRelease.degraded).toBe(false);
    expect(allPassRelease.summary).toContain('8/8 组浏览器分片通过');
    expect(allPassRelease.summary).toContain('2c5d6fc000000000000000000000000000000000');
    expect(allPassRelease.summary).toContain('2945947000000000000000000000000000000000');

    // 2. 部分分片断言失败：解析 Playwright 输出生成 failed 分片报告
    const sampleFailLog = [
      'Running 120 tests using 2 workers',
      '  1 failed',
      '    [desktop] › e2e/game.spec.ts:42:5 › 正式回合提交 ────────',
      '  119 passed (4.2m)',
    ].join('\n');
    const failedShard3 = buildShardReport({
      shard: 3,
      stepOutcome: 'failure',
      outputText: sampleFailLog,
    });
    expect(failedShard3.status).toBe('failed');
    expect(failedShard3.failedCount).toBe(1);
    expect(failedShard3.failedTests).toEqual(['[desktop] › e2e/game.spec.ts:42:5 › 正式回合提交']);

    const partialShards = makeAllPassedShards().map((s) => (s.shard === 3 ? failedShard3 : s));

    // 2a. 正式发布验收（release）：任一分片失败必须严格阻断（ok = false）
    const partialRelease = evaluateTier3Gate({
      prepareResult: 'success',
      expectedJobsRaw: tier3Expected,
      jobResults: { ...allGreenJobs, 'e2e-shards': 'failure' },
      profile: 'release',
      shardReports: partialShards,
    });
    expect(partialRelease.ok).toBe(false);
    expect(partialRelease.summary).toContain('正式发布验收未通过（阻断发版）');

    // 2b. 日常回归 / 手动诊断（daily / diagnostic）：非阻断记录（ok = true, degraded = true），严禁显示无条件全绿
    for (const nonBlockingProfile of ['daily', 'diagnostic'] as const) {
      const partialDaily = evaluateTier3Gate({
        prepareResult: 'success',
        expectedJobsRaw: tier3Expected,
        jobResults: allGreenJobs, // continue-on-error makes GitHub job result 'success'
        profile: nonBlockingProfile,
        shardReports: partialShards,
      });
      expect(partialDaily.ok).toBe(true);
      expect(partialDaily.degraded).toBe(true);
      expect(partialDaily.warnings.length).toBe(1);
      expect(partialDaily.summary).toContain('⚠️ 存在失败分片（1/8 组用例未通过，非阻断记录，严禁作为正式发版依据）');
      expect(partialDaily.summary).toContain('[desktop] › e2e/game.spec.ts:42:5 › 正式回合提交');
      expect(partialDaily.summary).not.toContain('8/8 组浏览器分片通过');
    }

    // 3. 环境失败（构建崩溃 / 浏览器未启动 / 0 用例执行）：即使在 daily 模式下也必须失败（ok = false）
    const envCrashShard = buildShardReport({
      shard: 5,
      stepOutcome: 'failure',
      outputText: 'Error: Process from config.webServer was not able to start. Exit code: 1',
    });
    expect(envCrashShard.status).toBe('env_error');
    const envFailEval = evaluateTier3Gate({
      prepareResult: 'success',
      expectedJobsRaw: tier3Expected,
      jobResults: { ...allGreenJobs, 'e2e-shards': 'failure' },
      profile: 'daily',
      shardReports: makeAllPassedShards().map((s) => (s.shard === 5 ? envCrashShard : s)),
    });
    expect(envFailEval.ok).toBe(false);

    // 4. 任务取消（cancelled）：release 与 daily 均必须失败
    const cancelShardEval = evaluateTier3Gate({
      prepareResult: 'success',
      expectedJobsRaw: tier3Expected,
      jobResults: { ...allGreenJobs, 'e2e-shards': 'cancelled' },
      profile: 'daily',
      shardReports: makeAllPassedShards(),
    });
    expect(cancelShardEval.ok).toBe(false);

    // 5. 分片结果文件缺失（例如第 7 组超时未上传 JSON）：release 与 daily 均必须失败
    const tempShardDir = mkdtempSync(join(tmpdir(), 'ci-shards-'));
    try {
      for (const s of makeAllPassedShards().filter((item) => item.shard !== 7)) {
        writeFileSync(join(tempShardDir, `shard-result-${s.shard}.json`), JSON.stringify(s));
      }
      const loadedMap = loadShardReportsFromDir(tempShardDir);
      expect(loadedMap.size).toBe(7);
      const missingDaily = evaluateTier3Gate({
        prepareResult: 'success',
        expectedJobsRaw: tier3Expected,
        jobResults: allGreenJobs,
        profile: 'daily',
        shardReports: loadedMap,
      });
      expect(missingDaily.ok).toBe(false);
      expect(missingDaily.errors.some((e) => e.includes('第 7/8 组结果文件缺失'))).toBe(true);
    } finally {
      rmSync(tempShardDir, { recursive: true, force: true });
    }
  });

  it('专项修复核验（P2）：指定早于 PR #464 的真实历史提交与当前候选提交均可独立完成版本隔离准备与校验', () => {
    expect(() => validateCommitShaInput('not-a-sha')).toThrow('40 位');
    expect(validateCommitShaInput('')).toBe('');

    // 1. 当前候选提交（包含新版 setup-ci 与 ci-*.mjs）
    const currentHeadSha = execFileSync('git', ['-C', ROOT_DIR, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const currentInspection = inspectTargetRepository({
      targetDir: ROOT_DIR,
      infraSha: currentHeadSha,
      profile: 'release',
      includeGlobalization: true,
    });
    expect(currentInspection.hasEmbeddedNewCiInfra).toBe(true);
    expect(currentInspection.webkitMatrix.include.length).toBe(3);
    expect(currentInspection.expectedJobs).toContain('international-5x');

    // A full checkout already has this object. In an isolated depth-one checkout
    // fetch only the pinned commit and leave the checked-out target unchanged.
    const prePr464Sha = PRE_CI_ARCHITECTURE_SHA;
    expect(validateCommitShaInput(prePr464Sha)).toBe(prePr464Sha);
    const historicalCommit = spawnSync('git', ['-C', ROOT_DIR, 'cat-file', '-e', prePr464Sha + '^{commit}'], {
      stdio: 'ignore',
    });
    if (historicalCommit.status !== 0) {
      execFileSync('git', ['-C', ROOT_DIR, 'fetch', '--no-tags', '--depth=1', 'origin', prePr464Sha], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    }

    const archiveDir = mkdtempSync(join(tmpdir(), 'ci-hist-tree-'));
    try {
      execFileSync(
        'bash',
        [
          '-euo', 'pipefail', '-c',
          'git -C "$1" archive "$2" package.json package-lock.json playwright.config.ts playwright.interface.config.ts playwright.international.config.ts playwright.assistant-webkit.config.ts scripts e2e .github | tar -x -C "$3"',
          '--',
          ROOT_DIR,
          prePr464Sha,
          archiveDir,
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );
      // 确认该真实历史提交确实不存在 PR #464 新增的 setup-ci 与 ci-gate.mjs / ci-install-browser.mjs
      expect(existsSync(join(archiveDir, '.github/actions/setup-ci/action.yml'))).toBe(false);
      expect(existsSync(join(archiveDir, 'scripts/ci-gate.mjs'))).toBe(false);
      expect(existsSync(join(archiveDir, 'scripts/ci-install-browser.mjs'))).toBe(false);

      const histInspection = inspectTargetRepository({
        targetDir: archiveDir,
        targetSha: prePr464Sha,
        infraSha: currentHeadSha,
        profile: 'release',
        includeGlobalization: true,
      });
      expect(histInspection.targetSha).toBe(prePr464Sha);
      expect(histInspection.infraSha).toBe(currentHeadSha);
      expect(histInspection.hasEmbeddedNewCiInfra).toBe(false);
      expect(histInspection.compatibilityNote).toContain('早于 PR #464');
      expect(histInspection.expectedJobs).toEqual([
        'full-check',
        'e2e-shards',
        'repeat-stability',
        'storage-upgrade-5x',
        'webkit-full',
        'international-5x',
      ]);

      // 3. 超出支持历史范围（例如缺少 package-lock.json 或 playwright.config.ts 的远古提交）必须明确提示支持范围边界
      rmSync(join(archiveDir, 'playwright.config.ts'), { force: true });
      expect(() =>
        inspectTargetRepository({
          targetDir: archiveDir,
          targetSha: '0123456789abcdef0123456789abcdef01234567',
          infraSha: currentHeadSha,
          profile: 'diagnostic',
        }),
      ).toThrow('超出支持的历史版本范围');
    } finally {
      rmSync(archiveDir, { recursive: true, force: true });
    }
  });

  it('工作流配置一致性与安全边界：只读权限、并发取消、零重试、版本隔离检出及任务标识双向对齐', () => {
    const ciYml = readFileSync(resolve(ROOT_DIR, '.github/workflows/ci.yml'), 'utf8');
    const fullYml = readFileSync(resolve(ROOT_DIR, '.github/workflows/full-regression.yml'), 'utf8');
    expect(existsSync(resolve(ROOT_DIR, '.github/workflows/background-music.yml'))).toBe(true);
    expect(existsSync(resolve(ROOT_DIR, '.github/workflows/publish-announcement.yml'))).toBe(true);
    expect(existsSync(resolve(ROOT_DIR, '.github/actions/setup-ci/action.yml'))).toBe(true);

    expect(ciYml).toContain('contents: read');
    expect(ciYml).toContain('cancel-in-progress: true');
    expect(ciYml).not.toMatch(/--retries=[1-9]/);

    expect(fullYml).toContain('contents: read');
    expect(fullYml).toContain("cron: '17 19 * * *'");
    expect(fullYml).toContain('default: release');
    expect(fullYml).toContain('path: target-repo');
    expect(fullYml).toContain('working-directory: target-repo');
    expect(fullYml).not.toMatch(/--retries=[1-9]/);

    for (const jobId of Object.keys(TIER12_JOB_TITLES)) {
      expect(ciYml).toMatch(new RegExp(`^  ${jobId}:$`, 'm'));
      expect(ciYml).toContain(`"${jobId}": "\${{ needs.${jobId}.result }}"`);
    }
    for (const jobId of Object.keys(TIER3_JOB_TITLES)) {
      expect(fullYml).toMatch(new RegExp(`^  ${jobId}:$`, 'm'));
      expect(fullYml).toContain(`"${jobId}": "\${{ needs.${jobId}.result }}"`);
    }
  });
});
