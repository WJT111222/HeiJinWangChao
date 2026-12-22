// Node 24 built-in only: static dependency graph & CI impact router (Tier 1 & Tier 2).
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, posix, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const SPECIALIST_DOMAINS = [
  'storage',
  'cross_tab',
  'ui_webkit',
  'worldbook',
  'assistant',
  'gameplay',
  'images',
];

export const DOMAIN_LABELS = {
  storage: '存档、数据库与备份',
  cross_tab: '跨标签及状态管理',
  ui_webkit: '界面与公共组件',
  worldbook: '世界书与提示词',
  assistant: '浮生及 API 设置',
  gameplay: '正常回合与变量机制',
  images: '图片系统',
};

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'coverage',
  'test-results',
  'playwright-report',
  '.wrangler',
  '.vite',
  'artifacts',
]);

const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.css']);

// Top-level UI and repository assembly hubs: direct modification triggers their mounted domains,
// while child leaf edits do not fan back out through the hub into unrelated sibling subsystems.
const ASSEMBLY_HUBS = new Set([
  'src/main.tsx',
  'src/bootstrap.ts',
  'src/app/App.tsx',
  'src/ui/game/GameScreen.tsx',
  'src/ui/ArchivePanel.tsx',
  'src/ui/settings/SettingsPanel.tsx',
  'src/ui/home/HomeScreen.tsx',
  'src/ui/home/MobileHomeScreen.tsx',
  'src/services/storage/saveRepository.ts',
]);

// Headless workflow invocation hooks living under src/ui/ that connect AI/turn workflows without defining Safari layout.
const HEADLESS_GAMEPLAY_HOOKS = new Set([
  'src/ui/game/useStoryGeneration.ts',
  'src/ui/game/useVariableGeneration.ts',
  'src/ui/game/useWorldGeneration.ts',
  'src/ui/game/useTurnGeneration.ts',
  'src/ui/game/useMemoryMaintenance.ts',
  'src/ui/creation/useCreationCompletion.ts',
]);

// Docs/static files explicitly read by runtime, build plugins, or contract unit tests — MUST NEVER skip code checks.
const RUNTIME_REFERENCED_DOCS = new Set([
  'docs/OUTPUT_CONTRACT.md',
  'docs/background-music.md',
  'LICENSE.md',
  'THIRD_PARTY_NOTICES.md',
]);

// Global infrastructure/config files whose modification conservatively runs Tier 1 + all Tier 2 specialists.
const GLOBAL_FALLBACK_FILES = new Set([
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'eslint.config.js',
  'index.html',
  'playwright.config.ts',
  '.github/workflows/ci.yml',
  '.github/actions/setup-ci/action.yml',
  'scripts/ci-impact.mjs',
  'scripts/ci-gate.mjs',
]);

const UI_WEBKIT_SPECS = new Set([
  'e2e/geography-visual.spec.ts',
  'e2e/geography-catalog.spec.ts',
  'e2e/global-travel.spec.ts',
  'e2e/global-compat.spec.ts',
  'e2e/partner-variable-edits.spec.ts',
  'e2e/pure-love-creation.spec.ts',
  'e2e/pure-love-diary.spec.ts',
  'e2e/pure-love-archive.spec.ts',
  'e2e/dynasty-theater.spec.ts',
  'e2e/theater-literary.spec.ts',
  'e2e/theater-host.spec.ts',
  'e2e/city-night-followups.spec.ts',
  'e2e/system-flow.spec.ts',
  'e2e/prompt-manager-v2.spec.ts',
  'e2e/story-reading.spec.ts',
  'e2e/story-scroll-navigation.spec.ts',
  'e2e/mobile-reading.spec.ts',
  'e2e/automatic-settlement.spec.ts',
  'e2e/variables-context-recovery.spec.ts',
  'e2e/global-worldbooks.spec.ts',
  'e2e/main-worldbooks.spec.ts',
  'e2e/worldbook-story.spec.ts',
  'e2e/worldbook-version.spec.ts',
  'e2e/worldbook-multi.spec.ts',
  'e2e/creation-completion.spec.ts',
  'e2e/creation-draft-reset.spec.ts',
  'e2e/custom-talent-upgrade.spec.ts',
  'e2e/custom-talent-storage.spec.ts',
  'e2e/custom-talent-requests.spec.ts',
  'e2e/custom-talent-ai.spec.ts',
  'e2e/custom-talents.spec.ts',
  'e2e/international-selector.spec.ts',
  'e2e/international-journey.spec.ts',
]);

function normalizeRepoPath(p) {
  return p.replace(/\\/g, '/').replace(/^\.\//, '').trim();
}

function walkFiles(rootDir, relDir = '', out = []) {
  const absDir = relDir ? join(rootDir, relDir) : rootDir;
  if (!existsSync(absDir)) return out;
  for (const entry of readdirSync(absDir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      walkFiles(rootDir, relDir ? `${relDir}/${entry.name}` : entry.name, out);
    } else if (entry.isFile()) {
      out.push(relDir ? `${relDir}/${entry.name}` : entry.name);
    }
  }
  return out;
}

function resolveModuleSpecifier(fromFile, rawSpec, allFilesSet) {
  const cleanSpec = rawSpec.split('?')[0].split('#')[0];
  if (!cleanSpec) return null;
  let candidateBase;
  if (cleanSpec.startsWith('.')) {
    candidateBase = posix.normalize(posix.join(posix.dirname(fromFile), cleanSpec));
  } else if (/^\/(src|e2e|scripts|experiments|prompts|docs|announcements)\//.test(cleanSpec)) {
    candidateBase = posix.normalize(cleanSpec.slice(1));
  } else if (/^(src|e2e|scripts|experiments|prompts|docs|announcements)\//.test(cleanSpec)) {
    candidateBase = posix.normalize(cleanSpec);
  } else {
    return null;
  }

  const probeSuffixes = [
    '',
    '.ts',
    '.tsx',
    '.js',
    '.mjs',
    '.cjs',
    '.css',
    '.json',
    '/index.ts',
    '/index.tsx',
    '/index.js',
  ];
  for (const suffix of probeSuffixes) {
    const candidate = candidateBase + suffix;
    if (allFilesSet.has(candidate)) return candidate;
  }
  if (/\.[cm]?js$/i.test(candidateBase)) {
    const tsBase = candidateBase.replace(/\.[cm]?js$/i, '');
    for (const ext of ['.ts', '.tsx', '.mts']) {
      if (allFilesSet.has(tsBase + ext)) return tsBase + ext;
    }
  }
  return null;
}

/**
 * Builds the repository's static runtime & test reverse dependency graph and referenced static asset set.
 */
export function buildDependencyGraph(rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')) {
  const allFiles = walkFiles(rootDir).map(normalizeRepoPath);
  const allFilesSet = new Set(allFiles);
  if (!allFilesSet.has('src/main.tsx') || !allFilesSet.has('package.json')) {
    throw new Error(`Invalid repository root for dependency analysis: ${rootDir}`);
  }

  const reverseRuntime = new Map();
  const reverseE2e = new Map();
  const referencedAssets = new Set(RUNTIME_REFERENCED_DOCS);

  const addEdge = (map, target, importer) => {
    if (target === importer) return;
    if (!map.has(target)) map.set(target, new Set());
    map.get(target).add(importer);
  };

  // Matches runtime ES imports/exports (excluding `import type` / `export type`), dynamic `import(...)`, CSS `@import`, and root path strings.
  const runtimeImportPattern =
    /(?:^|[^\w$])(?:import|export)\s+(?!type\s)(?:[^"';\n]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|@import\s+["']([^"']+)["']|["'](\/(?:src|e2e|scripts|experiments)\/[^"']+)["']/gm;
  const assetLiteralPattern =
    /["'`]((?:docs|announcements|prompts|public)\/[A-Za-z0-9._/-]+|(?:LICENSE|THIRD_PARTY_NOTICES)\.md)["'`]/g;

  for (const file of allFiles) {
    const ext = extname(file).toLowerCase();
    if (!CODE_EXTENSIONS.has(ext)) continue;
    const isUnitTest = file.startsWith('src/tests/') || /\.test\.[cm]?[tj]sx?$/.test(file);
    const isE2e = file.startsWith('e2e/') || /^playwright.*\.config\.ts$/.test(file) || file.startsWith('scripts/browser/');
    const isOfflineCliScript =
      file.startsWith('scripts/') &&
      !isE2e &&
      file !== 'scripts/assistantKnowledge.ts' &&
      file !== 'scripts/externalDevMaps.ts';
    const content = readFileSync(join(rootDir, file), 'utf8');

    if (file !== 'src/tests/ci-architecture.test.ts' && file !== 'scripts/ci-impact.mjs') {
      let assetMatch;
      assetLiteralPattern.lastIndex = 0;
      while ((assetMatch = assetLiteralPattern.exec(content)) !== null) {
        const assetPath = posix.normalize(assetMatch[1]);
        if (allFilesSet.has(assetPath)) referencedAssets.add(assetPath);
      }
    }

    if (isUnitTest || isOfflineCliScript) continue;

    let match;
    runtimeImportPattern.lastIndex = 0;
    while ((match = runtimeImportPattern.exec(content)) !== null) {
      const rawSpec = match[1] || match[2] || match[3] || match[4];
      const resolved = resolveModuleSpecifier(file, rawSpec, allFilesSet);
      if (!resolved) continue;
      if (isE2e) {
        addEdge(reverseE2e, resolved, file);
      } else {
        addEdge(reverseRuntime, resolved, file);
      }
    }
  }

  return { allFilesSet, reverseRuntime, reverseE2e, referencedAssets };
}

export function isPureDocumentationFile(file, referencedAssets = RUNTIME_REFERENCED_DOCS) {
  const norm = normalizeRepoPath(file);
  if (!norm || referencedAssets.has(norm)) return false;
  if (norm.startsWith('prompts/') || norm.startsWith('announcements/') || norm.startsWith('public/')) {
    return false;
  }
  if (/^(README|DEVELOPMENT|AGENTS|M[0-9][A-Za-z0-9_.-]*-DEVELOPMENT)\.md$/.test(norm)) {
    return true;
  }
  if (/^src\/[^/]+\/README\.md$/.test(norm)) {
    return true;
  }
  if (/^docs\/.+\.(md|png|jpg|jpeg|webp|gif|txt)$/i.test(norm)) {
    return true;
  }
  return false;
}

function isGlobalFallbackTrigger(file) {
  const norm = normalizeRepoPath(file);
  if (GLOBAL_FALLBACK_FILES.has(norm)) return true;
  if (norm.startsWith('.github/actions/')) return true;
  const top = norm.split('/')[0];
  const knownTop = new Set([
    'src',
    'e2e',
    'scripts',
    'experiments',
    'prompts',
    'public',
    'docs',
    'announcements',
    '.github',
    'README.md',
    'DEVELOPMENT.md',
    'AGENTS.md',
    'LICENSE.md',
    'THIRD_PARTY_NOTICES.md',
    'wrangler.jsonc',
    'theater-host.html',
    'playwright.interface.config.ts',
    'playwright.international.config.ts',
    'playwright.assistant-webkit.config.ts',
    'playwright.music.config.ts',
  ]);
  if (!knownTop.has(top) && !/^M[0-9][A-Za-z0-9_.-]*-DEVELOPMENT\.md$/.test(norm)) {
    return true;
  }
  return false;
}

function computeAffectedClosures(changedFiles, graph) {
  const directSet = new Set(changedFiles.map(normalizeRepoPath));
  const runtimeAffected = new Set(directSet);
  const queue = [...directSet];

  while (queue.length > 0) {
    const current = queue.shift();
    // Assembly hubs have explicit direct domain mappings; never fan out from hubs into unrelated sibling consumers.
    if (ASSEMBLY_HUBS.has(current)) continue;

    const dependents = graph.reverseRuntime.get(current);
    if (!dependents) continue;
    for (const next of dependents) {
      if (
        current === 'src/services/storage/migrations.ts' &&
        !directSet.has('src/services/storage/migrations.ts') &&
        next.startsWith('src/services/images/')
      ) {
        continue;
      }
      if (!runtimeAffected.has(next)) {
        runtimeAffected.add(next);
        queue.push(next);
      }
    }
  }

  // Propagate through E2E helpers/specs that import any affected runtime module or changed E2E helper.
  const e2eAffected = new Set(
    [...directSet].filter(
      (f) => f.startsWith('e2e/') || /^playwright.*\.config\.ts$/.test(f) || f.startsWith('scripts/browser/'),
    ),
  );
  const e2eQueue = [...runtimeAffected, ...e2eAffected];
  const visitedForE2e = new Set(e2eQueue);
  while (e2eQueue.length > 0) {
    const current = e2eQueue.shift();
    if (ASSEMBLY_HUBS.has(current)) continue;
    const dependents = graph.reverseE2e.get(current);
    if (!dependents) continue;
    for (const next of dependents) {
      e2eAffected.add(next);
      if (!visitedForE2e.has(next)) {
        visitedForE2e.add(next);
        if (next.startsWith('e2e/helpers/') || next.startsWith('scripts/browser/')) {
          e2eQueue.push(next);
        }
      }
    }
  }

  return { directSet, runtimeAffected, e2eAffected };
}

function isWorldbookSettingsUi(file) {
  return (
    file.startsWith('src/ui/settings/Worldbook') ||
    file.startsWith('src/ui/settings/Prompt') ||
    file === 'src/ui/settings/prompt-manager.css' ||
    file === 'src/ui/settings/PeintureSettings.tsx' ||
    file.startsWith('src/ui/settings/Literary') ||
    file.startsWith('src/ui/settings/Preset') ||
    file.startsWith('src/ui/settings/meowssiah/')
  );
}

function classifyDomains({ directSet, runtimeAffected, e2eAffected }) {
  const reasons = new Map(SPECIALIST_DOMAINS.map((d) => [d, []]));
  const addReason = (domain, reason) => {
    const list = reasons.get(domain);
    if (list.length < 5 && !list.includes(reason)) list.push(reason);
  };

  for (const file of directSet) {
    if (file === 'src/app/App.tsx' || file === 'src/main.tsx' || file === 'src/bootstrap.ts') {
      addReason('storage', `直接修改入口 ${file}`);
      addReason('cross_tab', `直接修改入口 ${file}`);
      addReason('ui_webkit', `直接修改入口 ${file}`);
      addReason('assistant', `直接修改入口 ${file}`);
    }
    if (file === 'src/services/storage/saveRepository.ts') {
      addReason('storage', `直接修改存档仓库 ${file}`);
      addReason('cross_tab', `直接修改存档仓库 ${file}`);
    }
    if (file === 'src/ui/settings/SettingsPanel.tsx') {
      addReason('cross_tab', `直接修改设置容器 ${file}`);
      addReason('ui_webkit', `直接修改设置容器 ${file}`);
      addReason('worldbook', `直接修改设置容器 ${file}`);
      addReason('assistant', `直接修改设置容器 ${file}`);
      addReason('images', `直接修改设置容器 ${file}`);
    }
    if (file === 'src/ui/home/HomeScreen.tsx' || file === 'src/ui/home/MobileHomeScreen.tsx') {
      addReason('storage', `直接修改首页存档入口 ${file}`);
      addReason('ui_webkit', `直接修改首页界面 ${file}`);
    }
    if (file === 'src/ui/game/GameScreen.tsx' || file === 'src/ui/ArchivePanel.tsx') {
      addReason('ui_webkit', `直接修改主界面容器 ${file}`);
    }
    if (file.startsWith('src/ui/history/')) {
      addReason('storage', `直接修改历史存档界面 ${file}`);
      addReason('ui_webkit', file);
    }
    if (file.startsWith('src/ui/settings/Prompt')) {
      addReason('ui_webkit', file);
    }
  }

  for (const file of runtimeAffected) {
    if (ASSEMBLY_HUBS.has(file) && !directSet.has(file)) continue;

    // 1. storage: 存档、数据库与备份
    if (
      (file.startsWith('src/services/storage/') && file !== 'src/services/storage/worldbookLibrary.ts') ||
      file.startsWith('src/domain/history/') ||
      file === 'src/domain/updateInspection.ts' ||
      file === 'src/ui/SaveCard.tsx' ||
      file === 'src/ui/home/BackupImportDialog.tsx' ||
      file === 'src/ui/home/useBackupExport.ts' ||
      file === 'src/ui/home/SaveDatabaseOpenNotice.tsx' ||
      file.startsWith('scripts/verify-') ||
      file.startsWith('src/tests/fixtures/storage')
    ) {
      addReason('storage', file);
    }

    // 2. cross_tab: 跨标签及状态管理
    if (
      file === 'src/workflows/stageGuard.ts' ||
      file.startsWith('src/services/local/') ||
      file === 'src/app/useAppearance.ts' ||
      (file.startsWith('src/services/storage/') && file !== 'src/services/storage/worldbookLibrary.ts') ||
      file === 'src/services/storage/worldbookLibrary.ts' ||
      file === 'src/services/worldbook/repository.ts' ||
      (file.startsWith('src/ui/settings/') && !isWorldbookSettingsUi(file))
    ) {
      addReason('cross_tab', file);
    }

    // 3. ui_webkit: 界面与公共组件
    if (
      file === 'src/app/styles.css' ||
      file === 'theater-host.html' ||
      file === 'docs/background-music.md' ||
      file.startsWith('public/') ||
      file.startsWith('src/services/geography/') ||
      file.startsWith('src/domain/cities/') ||
      file.startsWith('src/domain/opening') ||
      file.startsWith('src/domain/theater/') ||
      file.startsWith('src/presets/theater') ||
      (file.startsWith('src/ui/') &&
        !HEADLESS_GAMEPLAY_HOOKS.has(file) &&
        !isWorldbookSettingsUi(file) &&
        !file.startsWith('src/ui/assistant/') &&
        !file.startsWith('src/ui/music/'))
    ) {
      addReason('ui_webkit', file);
    }

    // 4. worldbook: 世界书与提示词
    if (
      file.startsWith('src/domain/worldbook/') ||
      file.startsWith('src/services/worldbook/') ||
      file === 'src/services/storage/worldbookLibrary.ts' ||
      isWorldbookSettingsUi(file) ||
      file.startsWith('src/prompts/') ||
      file.startsWith('prompts/') ||
      file.startsWith('src/presets/') ||
      file.startsWith('experiments/') ||
      file === 'docs/OUTPUT_CONTRACT.md' ||
      file === 'scripts/refresh-command-catalog.mjs' ||
      file.includes('prompt')
    ) {
      addReason('worldbook', file);
    }

    // 5. assistant: 浮生及 API 设置
    if (
      file.startsWith('src/assistant/') ||
      file.startsWith('src/ui/assistant/') ||
      file === 'src/workflows/assistantKnowledge.ts' ||
      file === 'scripts/assistantKnowledge.ts' ||
      file.startsWith('src/services/ai/') ||
      file === 'src/ui/settings/AiConnections.tsx'
    ) {
      addReason('assistant', file);
    }

    // 6. gameplay: 正常回合与变量机制
    if (
      (file.startsWith('src/workflows/') &&
        file !== 'src/workflows/assistantKnowledge.ts' &&
        file !== 'src/workflows/theater.ts') ||
      HEADLESS_GAMEPLAY_HOOKS.has(file) ||
      file.startsWith('src/services/validation/') ||
      file.startsWith('src/parsers/') ||
      file.startsWith('src/bridges/') ||
      file.startsWith('src/executors/') ||
      (file.startsWith('src/domain/') &&
        !file.startsWith('src/domain/worldbook/') &&
        !file.startsWith('src/domain/theater/') &&
        !file.startsWith('src/domain/cities/'))
    ) {
      addReason('gameplay', file);
    }

    // 7. images: 图片系统
    if (file.startsWith('src/services/images/') || file.startsWith('src/ui/images/')) {
      addReason('images', file);
    }
  }

  for (const file of e2eAffected) {
    const isDirectE2e = directSet.has(file);
    if (
      file === 'e2e/storage-upgrade.browser.ts' ||
      file.startsWith('scripts/browser/') ||
      (isDirectE2e &&
        /e2e\/(save-list-read-recovery|unreadable-saves|v10-save-reset|save-backup-upgrade|backup-ui|history-saves)\.spec\.ts$/.test(
          file,
        ))
    ) {
      addReason('storage', file);
    }
    if (
      isDirectE2e &&
      /e2e\/(settings-readability|settings-stage-sync|worldbook-library-tabs|backup-ui)\.spec\.ts$/.test(file)
    ) {
      addReason('cross_tab', file);
    }
    if (
      file === 'playwright.interface.config.ts' ||
      file === 'playwright.international.config.ts' ||
      (isDirectE2e && (UI_WEBKIT_SPECS.has(file) || file.startsWith('e2e/helpers/international')))
    ) {
      addReason('ui_webkit', file);
    }
    if (
      isDirectE2e &&
      /e2e\/(worldbook-.*|main-worldbooks|global-worldbooks|settings-worldbook-variables|prompt-.*|peinture-settings)\.spec\.ts$/.test(
        file,
      )
    ) {
      addReason('worldbook', file);
    }
    if (
      file === 'playwright.assistant-webkit.config.ts' ||
      (isDirectE2e &&
        (file.startsWith('e2e/assistant-') ||
          file === 'e2e/helpers/assistantActions.ts' ||
          file === 'e2e/helpers/customAssistant.ts'))
    ) {
      addReason('assistant', file);
    }
    if (
      isDirectE2e &&
      /e2e\/(continuous-turns|memory-summary-safety|memory-settings-scheduling|automatic-settlement|variables-context-recovery|turn-.*|story-.*|variable-.*|world-.*)\.spec\.ts$/.test(
        file,
      )
    ) {
      addReason('gameplay', file);
    }
    if (isDirectE2e && /e2e\/(image-.*|npc-custom-avatar)\.spec\.ts$/.test(file)) {
      addReason('images', file);
    }
  }

  return reasons;
}

/**
 * Pure deterministic impact evaluation function (used by CLI and unit tests).
 */
export function analyzeImpact({
  eventName = 'pull_request',
  changedFiles = null,
  diffError = null,
  mode = 'impact',
  specs = '',
  graph = null,
  rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..'),
} = {}) {
  const trimmedSpecs = (specs ?? '').trim();
  let activeGraph = graph;
  let graphError = null;
  if (!activeGraph) {
    try {
      activeGraph = buildDependencyGraph(rootDir);
    } catch (error) {
      graphError = error instanceof Error ? error.message : String(error);
    }
  }

  // Manual targeted spec run (`workflow_dispatch` with `specs` input)
  if (eventName === 'workflow_dispatch' && trimmedSpecs.length > 0) {
    const flags = {
      docs_only: false,
      fallback: false,
      fallback_reason: '',
      run_tier1: true,
      run_storage: false,
      run_cross_tab: false,
      run_ui_webkit: false,
      run_worldbook: false,
      run_worldbook_webkit: false,
      run_assistant: false,
      run_gameplay: false,
      run_images: false,
      run_custom_e2e: true,
    };
    return {
      ...flags,
      changed_count: changedFiles?.length ?? 0,
      affected_count: 0,
      reasons: {},
      expected_jobs: ['check', 'core', 'custom-e2e'],
    };
  }

  // Manual dispatch without specific files: run Tier 1 + all specialists (or tier1-only if explicitly selected)
  if (eventName === 'workflow_dispatch' && mode !== 'impact') {
    const runAllSpecialists = mode !== 'tier1-only';
    return buildResult({
      docsOnly: false,
      fallback: false,
      fallbackReason: '',
      runTier1: true,
      domains: Object.fromEntries(SPECIALIST_DOMAINS.map((d) => [d, runAllSpecialists])),
      reasons: Object.fromEntries(
        SPECIALIST_DOMAINS.map((d) => [d, runAllSpecialists ? ['手动触发全量专项验收'] : []]),
      ),
      changedCount: changedFiles?.length ?? 0,
      affectedCount: 0,
    });
  }

  // Conservative fallback checks: diff error, graph error, or empty/missing changedFiles
  const normalizedFiles = Array.isArray(changedFiles)
    ? [...new Set(changedFiles.map(normalizeRepoPath).filter(Boolean))]
    : [];

  let fallbackReason = '';
  if (diffError) {
    fallbackReason = `路径差异获取失败（${diffError}），启用保守全量专项策略`;
  } else if (graphError) {
    fallbackReason = `依赖图分析失败（${graphError}），启用保守全量专项策略`;
  } else if (normalizedFiles.length === 0) {
    fallbackReason = '变更文件列表为空或不完整，启用保守全量专项策略';
  } else {
    const globalHit = normalizedFiles.find(isGlobalFallbackTrigger);
    if (globalHit) {
      fallbackReason = `涉及全局构建或基础配置文件（${globalHit}），启用全量专项策略`;
    }
  }

  if (fallbackReason) {
    return buildResult({
      docsOnly: false,
      fallback: true,
      fallbackReason,
      runTier1: true,
      domains: Object.fromEntries(SPECIALIST_DOMAINS.map((d) => [d, true])),
      reasons: Object.fromEntries(SPECIALIST_DOMAINS.map((d) => [d, [fallbackReason]])),
      changedCount: normalizedFiles.length,
      affectedCount: activeGraph ? activeGraph.allFilesSet.size : 0,
    });
  }

  // Check strict pure-documentation allowlist + runtime reference absence
  if (normalizedFiles.every((f) => isPureDocumentationFile(f, activeGraph.referencedAssets))) {
    return buildResult({
      docsOnly: true,
      fallback: false,
      fallbackReason: '',
      runTier1: false,
      domains: Object.fromEntries(SPECIALIST_DOMAINS.map((d) => [d, false])),
      reasons: Object.fromEntries(SPECIALIST_DOMAINS.map((d) => [d, []])),
      changedCount: normalizedFiles.length,
      affectedCount: normalizedFiles.length,
    });
  }

  try {
    const closures = computeAffectedClosures(normalizedFiles, activeGraph);
    const reasonMap = classifyDomains(closures);
    const domains = Object.fromEntries(
      SPECIALIST_DOMAINS.map((d) => [d, (reasonMap.get(d)?.length ?? 0) > 0]),
    );
    const reasons = Object.fromEntries(
      SPECIALIST_DOMAINS.map((d) => [d, reasonMap.get(d) ?? []]),
    );
    return buildResult({
      docsOnly: false,
      fallback: false,
      fallbackReason: '',
      runTier1: true,
      domains,
      reasons,
      changedCount: normalizedFiles.length,
      affectedCount: closures.runtimeAffected.size + closures.e2eAffected.size,
    });
  } catch (error) {
    const reason = `影响范围计算异常（${error instanceof Error ? error.message : String(error)}），启用保守全量专项策略`;
    return buildResult({
      docsOnly: false,
      fallback: true,
      fallbackReason: reason,
      runTier1: true,
      domains: Object.fromEntries(SPECIALIST_DOMAINS.map((d) => [d, true])),
      reasons: Object.fromEntries(SPECIALIST_DOMAINS.map((d) => [d, [reason]])),
      changedCount: normalizedFiles.length,
      affectedCount: 0,
    });
  }
}

function buildResult({
  docsOnly,
  fallback,
  fallbackReason,
  runTier1,
  domains,
  reasons,
  changedCount,
  affectedCount,
}) {
  const runStorage = Boolean(domains.storage);
  const runCrossTab = Boolean(domains.cross_tab);
  const runUiWebkit = Boolean(domains.ui_webkit);
  const runWorldbook = Boolean(domains.worldbook);
  // Deduplicate WebKit worldbook subset when full ui-webkit (which includes all 11 worldbook WebKit tests) is already running.
  const runWorldbookWebkit = runWorldbook && !runUiWebkit;
  const runAssistant = Boolean(domains.assistant);
  const runGameplay = Boolean(domains.gameplay);
  const runImages = Boolean(domains.images);

  const expectedJobs = [];
  if (docsOnly) {
    expectedJobs.push('docs-check');
  } else if (runTier1) {
    expectedJobs.push('check', 'core');
  }
  if (runStorage) expectedJobs.push('storage-upgrade', 'storage-recovery');
  if (runCrossTab) expectedJobs.push('cross-tab');
  if (runUiWebkit) expectedJobs.push('ui-webkit');
  if (runWorldbook) expectedJobs.push('worldbook-chromium');
  if (runWorldbookWebkit) expectedJobs.push('worldbook-webkit');
  if (runAssistant) expectedJobs.push('assistant-webkit');
  if (runGameplay) expectedJobs.push('gameplay');
  if (runImages) expectedJobs.push('images');

  return {
    docs_only: docsOnly,
    fallback,
    fallback_reason: fallbackReason,
    run_tier1: runTier1,
    run_storage: runStorage,
    run_cross_tab: runCrossTab,
    run_ui_webkit: runUiWebkit,
    run_worldbook: runWorldbook,
    run_worldbook_webkit: runWorldbookWebkit,
    run_assistant: runAssistant,
    run_gameplay: runGameplay,
    run_images: runImages,
    run_custom_e2e: false,
    changed_count: changedCount,
    affected_count: affectedCount,
    reasons,
    expected_jobs: expectedJobs,
  };
}

export function collectGitChangedFiles(rootDir, baseSha, headSha = 'HEAD') {
  const zeroSha = /^0+$/;
  if (!baseSha || zeroSha.test(baseSha)) {
    throw new Error('缺少有效的基准提交 SHA');
  }
  execFileSync('git', ['-C', rootDir, 'cat-file', '-e', `${baseSha}^{commit}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  execFileSync('git', ['-C', rootDir, 'cat-file', '-e', `${headSha}^{commit}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // For pull_request, three-dot diff compares merge-base(base, head) -> head; for push, two-dot or three-dot both reflect introduced changes.
  const raw = execFileSync('git', ['-C', rootDir, 'diff', '--name-only', `${baseSha}...${headSha}`], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function formatImpactSummary(result, changedFiles = []) {
  const lines = [
    '## CI 变更影响分析与调度结果',
    '',
    `- **变更文件数**：${result.changed_count}`,
    `- **依赖闭包影响模块数**：${result.affected_count}`,
    `- **纯文档轻量模式**：${result.docs_only ? '是（仅执行轻量校验）' : '否（执行第一级必过检查）'}`,
    `- **保守降级全量模式**：${result.fallback ? `是（${result.fallback_reason}）` : '否'}`,
    `- **本次必须通过的任务（${result.expected_jobs.length} 项）**：\`${result.expected_jobs.join('`, `')}\``,
    '',
    '| 第二级专项领域 | 调度决策 | 触发依据（直接修改或依赖图传播） |',
    '| :--- | :--- | :--- |',
  ];

  for (const domain of SPECIALIST_DOMAINS) {
    const enabled = Boolean(result[`run_${domain}`]);
    const why = result.reasons?.[domain]?.length
      ? result.reasons[domain].map((item) => `\`${item}\``).join('、')
      : '不在本次变更及反向依赖闭包范围内';
    let note = enabled ? '✅ 触发' : '⏭️ 跳过';
    if (domain === 'worldbook' && enabled && !result.run_worldbook_webkit) {
      note = '✅ 触发（WebKit 子集已由界面 WebKit 专项覆盖去重）';
    }
    lines.push(`| ${DOMAIN_LABELS[domain]} | ${note} | ${why} |`);
  }

  if (changedFiles.length > 0) {
    lines.push('', '<details><summary>本次变更文件清单</summary>', '', '```text');
    for (const file of changedFiles.slice(0, 200)) lines.push(file);
    if (changedFiles.length > 200) lines.push(`... 其余 ${changedFiles.length - 200} 个文件`);
    lines.push('```', '</details>');
  }

  return lines.join('\n') + '\n';
}

function parseArgs(argv) {
  const opts = {
    event: process.env.CI_EVENT_NAME || 'pull_request',
    base: process.env.CI_BASE_SHA || '',
    head: process.env.CI_HEAD_SHA || 'HEAD',
    mode: process.env.CI_DISPATCH_MODE || 'impact',
    specs: process.env.CI_DISPATCH_SPECS || '',
    files: process.env.CI_CHANGED_FILES || '',
    githubOutput: process.env.GITHUB_OUTPUT || '',
    summary: process.env.GITHUB_STEP_SUMMARY || '',
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--event') opts.event = argv[++i] ?? '';
    else if (arg === '--base') opts.base = argv[++i] ?? '';
    else if (arg === '--head') opts.head = argv[++i] ?? '';
    else if (arg === '--mode') opts.mode = argv[++i] ?? '';
    else if (arg === '--specs') opts.specs = argv[++i] ?? '';
    else if (arg === '--files') opts.files = argv[++i] ?? '';
    else if (arg === '--github-output') opts.githubOutput = argv[++i] ?? '';
    else if (arg === '--summary') opts.summary = argv[++i] ?? '';
  }
  return opts;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  let changedFiles = null;
  let diffError = null;

  if (opts.files) {
    changedFiles = opts.files
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);
  } else if (opts.event === 'pull_request' || opts.event === 'push') {
    try {
      changedFiles = collectGitChangedFiles(rootDir, opts.base, opts.head);
    } catch (error) {
      diffError = error instanceof Error ? error.message : String(error);
    }
  }

  const result = analyzeImpact({
    eventName: opts.event,
    changedFiles,
    diffError,
    mode: opts.mode,
    specs: opts.specs,
    rootDir,
  });

  const summaryMarkdown = formatImpactSummary(result, changedFiles ?? []);
  process.stdout.write(summaryMarkdown);

  if (opts.summary) {
    appendFileSync(opts.summary, summaryMarkdown, 'utf8');
  }

  if (opts.githubOutput) {
    const scalarKeys = [
      'docs_only',
      'fallback',
      'run_tier1',
      'run_storage',
      'run_cross_tab',
      'run_ui_webkit',
      'run_worldbook',
      'run_worldbook_webkit',
      'run_assistant',
      'run_gameplay',
      'run_images',
      'run_custom_e2e',
    ];
    const outLines = scalarKeys.map((k) => `${k}=${String(result[k])}`);
    outLines.push(`expected_jobs=${JSON.stringify(result.expected_jobs)}`);
    appendFileSync(opts.githubOutput, outLines.join('\n') + '\n', 'utf8');
  }
}
