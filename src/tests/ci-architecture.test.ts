import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { evaluateGate, JOB_TITLES } from '../../scripts/ci-gate.mjs';
import {
  analyzeImpact,
  buildDependencyGraph,
  isPureDocumentationFile,
  SPECIALIST_DOMAINS,
  type DependencyGraph,
} from '../../scripts/ci-impact.mjs';

const ROOT_DIR = resolve(import.meta.dirname, '../..');

describe('三级 CI 架构：依赖图影响路由、八类 PR 场景与合并汇总保护', () => {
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

    // 防绕过核验：被测试、构建插件或运行时读取的文档/JSON/提示词文件必须触发正式代码检查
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

  it('场景 2：普通 UI 修改仅触发第一级与界面 WebKit 专项，不扩散至无关后端专项', () => {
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

    // 对照历史 PR #463 完整 18 文件（同时涉及 backup.ts / saveRepository.ts）：自动取图片 + 界面 + 存档 + 跨标签并集，仍跳过无关的浮生与世界书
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
    expect(pr463Full.run_worldbook).toBe(false);
  });

  it('场景 4：存档与数据库底层修改触发数据库升级、存档恢复、跨标签及间接依赖它的模块', () => {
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
    // migrations.ts 被 images/library.ts 直接导入用于历史快照迁移，依赖图自动识别间接影响
    expect(storageCore.run_images).toBe(true);
    expect(storageCore.expected_jobs).toContain('storage-upgrade');
    expect(storageCore.expected_jobs).toContain('storage-recovery');
    expect(storageCore.expected_jobs).toContain('cross-tab');
    expect(storageCore.run_worldbook).toBe(false);
  });

  it('场景 5：世界书及提示词修改支持书库独立轻量 WebKit 验收，修改底层共享组装器时自动覆盖下游剧场/回合/助手并去重', () => {
    // 5a: 独立世界书导入与书库界面修改 -> 仅跑 worldbook-chromium + 轻量 worldbook-webkit (+ cross-tab)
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

    // 5b: 底层触发器与共享提示词组装修改 -> 自动传播至剧场/创角(ui-webkit)、回合(gameplay)与助手(assistant)，并自动合并去重 worldbook-webkit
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

  it('场景 6：正文与变量结算工作流修改触发第一级与回合事务/记忆调度专项', () => {
    const storyVariables = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: [
        'src/workflows/storyStage.ts',
        'src/workflows/variableStage.ts',
        'src/services/validation/turnCommit.ts',
      ],
      graph,
    });
    expect(storyVariables.expected_jobs).toEqual(['check', 'core', 'gameplay']);
    expect(storyVariables.run_storage).toBe(false);
    expect(storyVariables.run_images).toBe(false);
    expect(storyVariables.run_ui_webkit).toBe(false);
    expect(storyVariables.run_worldbook).toBe(false);
    expect(storyVariables.run_assistant).toBe(false);
  });

  it('场景 7：浮生助手修改仅触发第一级与浮生 WebKit 专项，不再连带运行全量界面与存档专项', () => {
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

  it('场景 8：跨多个共享模块（核心状态、公共弹窗、存档仓库）的大型修改自动触发全套并集且消除 WebKit 子集重复', () => {
    const crossModule = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: ['src/domain/state.ts', 'src/ui/Dialog.tsx', 'src/services/storage/saveRepository.ts'],
      graph,
    });
    for (const domain of SPECIALIST_DOMAINS) {
      expect(crossModule[`run_${domain}`]).toBe(true);
    }
    // ui-webkit 已完整包含 worldbook-webkit 的 11 项 WebKit 测试，同轮自动去重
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

  it('间接依赖传播：修改底层公共组件 Dialog.tsx 或底层 IDB 工具 idb.ts 时自动覆盖所有上游消费者模块', () => {
    const dialogImpact = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: ['src/ui/Dialog.tsx'],
      graph,
    });
    expect(dialogImpact.run_ui_webkit).toBe(true);
    expect(dialogImpact.run_assistant).toBe(true);
    expect(dialogImpact.run_images).toBe(true);
    expect(dialogImpact.run_storage).toBe(true);
    expect(dialogImpact.run_cross_tab).toBe(true);
    expect(dialogImpact.run_worldbook).toBe(true);

    const idbImpact = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: ['src/services/storage/idb.ts'],
      graph,
    });
    expect(idbImpact.run_storage).toBe(true);
    expect(idbImpact.run_images).toBe(true);
    expect(idbImpact.run_worldbook).toBe(true);
    expect(idbImpact.run_assistant).toBe(true);
  });

  it('异常与手动模式：路径识别失败、空变更列表、全局配置修改均启用保守全量策略，手动触发支持全量及定向 specs', () => {
    const diffFailure = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: null,
      diffError: 'fatal: bad object 000000',
      graph,
    });
    expect(diffFailure.fallback).toBe(true);
    expect(diffFailure.docs_only).toBe(false);
    for (const domain of SPECIALIST_DOMAINS) {
      expect(diffFailure[`run_${domain}`]).toBe(true);
    }

    const emptyDiff = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: [],
      graph,
    });
    expect(emptyDiff.fallback).toBe(true);

    const pkgConfig = analyzeImpact({
      eventName: 'pull_request',
      changedFiles: ['package.json'],
      graph,
    });
    expect(pkgConfig.fallback).toBe(true);

    const manualAll = analyzeImpact({
      eventName: 'workflow_dispatch',
      mode: 'all-specialists',
      graph,
    });
    for (const domain of SPECIALIST_DOMAINS) {
      expect(manualAll[`run_${domain}`]).toBe(true);
    }

    const manualSpecs = analyzeImpact({
      eventName: 'workflow_dispatch',
      mode: 'all-specialists',
      specs: 'e2e/npc-custom-avatar.spec.ts',
      graph,
    });
    expect(manualSpecs.run_custom_e2e).toBe(true);
    expect(manualSpecs.expected_jobs).toEqual(['check', 'core', 'custom-e2e']);
  });

  it('统一汇总关卡（CI 验收汇总）：正常跳过放行；必跑任务失败、取消、超时跳过或调度异常均严格阻断', () => {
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

    // 1. 选中的第一级 + 专项通过，未触发专项正常 skipped -> 放行
    const passEval = evaluateGate({
      planResult: 'success',
      expectedJobsRaw: JSON.stringify(['check', 'core', 'assistant-webkit']),
      jobResults: baseResults,
    });
    expect(passEval.ok).toBe(true);
    expect(passEval.summary).toContain('正常未触发（不在影响范围）');

    // 2. 选中的专项测试失败 -> 必须阻断
    const failEval = evaluateGate({
      planResult: 'success',
      expectedJobsRaw: JSON.stringify(['check', 'core', 'assistant-webkit']),
      jobResults: { ...baseResults, 'assistant-webkit': 'failure' },
    });
    expect(failEval.ok).toBe(false);
    expect(failEval.errors[0]).toContain('执行失败');

    // 3. 必跑任务被取消或超时（cancelled）-> 必须阻断
    const cancelEval = evaluateGate({
      planResult: 'success',
      expectedJobsRaw: JSON.stringify(['check', 'core', 'assistant-webkit']),
      jobResults: { ...baseResults, core: 'cancelled' },
    });
    expect(cancelEval.ok).toBe(false);
    expect(cancelEval.errors[0]).toContain('取消或超时');

    // 4. 必跑任务意外跳过（skipped）-> 必须阻断
    const unexpectedSkip = evaluateGate({
      planResult: 'success',
      expectedJobsRaw: JSON.stringify(['check', 'core', 'images']),
      jobResults: baseResults,
    });
    expect(unexpectedSkip.ok).toBe(false);
    expect(unexpectedSkip.errors[0]).toContain('意外跳过');

    // 5. plan 任务本身失败或 expected_jobs 缺失 -> 必须阻断
    expect(
      evaluateGate({
        planResult: 'failure',
        expectedJobsRaw: JSON.stringify(['check', 'core']),
        jobResults: baseResults,
      }).ok,
    ).toBe(false);
    expect(
      evaluateGate({
        planResult: 'success',
        expectedJobsRaw: '[]',
        jobResults: baseResults,
      }).ok,
    ).toBe(false);
  });

  it('工作流配置一致性与安全边界：只读权限、并发取消、零重试及任务标识双向对齐', () => {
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
    expect(fullYml).not.toMatch(/--retries=[1-9]/);

    // Every job ID known to ci-gate.mjs must be declared in ci.yml and listed in gate.needs
    for (const jobId of Object.keys(JOB_TITLES)) {
      expect(ciYml).toMatch(new RegExp(`^  ${jobId}:$`, 'm'));
      expect(ciYml).toContain(`"${jobId}": "\${{ needs.${jobId}.result }}"`);
    }
  });
});
