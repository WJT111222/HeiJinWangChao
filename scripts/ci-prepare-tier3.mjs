// Node 24 built-in only: Tier 3 target-repo / CI-infrastructure version isolation & shard report builder.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const SUPPORTED_HISTORY_BASELINE = {
  minCommit: 'a6b50aa',
  minDate: '2026-12-12',
  minReleaseCommit: 'a1be6ba',
  minReleaseDate: '2026-12-21',
  description:
    '支持 a6b50aa（2026-12-12，PR #393）及之后具备 Node 24 package-lock.json 与 Playwright 基础配置的历史提交；正式发版模式（release）要求 a1be6ba（2026-12-21）及之后具备完整 WebKit 三套配置与全球篇套件的候选提交。',
};

const WEBKIT_CONFIG_CANDIDATES = [
  { name: '系统面板、提示词编辑与正文阅读', config: 'playwright.interface.config.ts' },
  { name: '国际创角与跨回合', config: 'playwright.international.config.ts' },
  { name: '浮生、API 设置与会话隔离', config: 'playwright.assistant-webkit.config.ts' },
];

export function validateCommitShaInput(rawCommit) {
  const trimmed = (rawCommit ?? '').trim();
  if (!trimmed) return '';
  if (!/^[0-9a-fA-F]{40}$/.test(trimmed)) {
    throw new Error(`指定的 commit 参数「${trimmed}」无效：必须是完整的 40 位十六进制 Git 提交 SHA`);
  }
  return trimmed.toLowerCase();
}

export function resolveTier3Profile({ eventName = 'workflow_dispatch', requestedProfile = 'release' } = {}) {
  if (eventName === 'schedule') {
    return 'daily';
  }
  const normalized = (requestedProfile || 'release').trim();
  if (normalized !== 'release' && normalized !== 'diagnostic' && normalized !== 'daily') {
    throw new Error(`不支持的第三级验收模式「${normalized}」（仅支持 release / diagnostic / daily）`);
  }
  return normalized;
}

export function readGitHeadSha(repoDir) {
  try {
    return execFileSync('git', ['-C', repoDir, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    return '';
  }
}

export function readGitCommitSubject(repoDir) {
  try {
    return execFileSync('git', ['-C', repoDir, 'log', '-1', '--format=%h %ad %s', '--date=short'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    return '';
  }
}

/**
 * Inspects an isolated `targetDir` checkout to verify historical compatibility without requiring
 * any PR #464 CI files (`.github/actions/setup-ci`, `scripts/ci-*.mjs`) inside `targetDir`.
 */
export function inspectTargetRepository({
  targetDir,
  targetSha = '',
  infraSha = '',
  profile = 'release',
  includeGlobalization = true,
} = {}) {
  const absTarget = resolve(targetDir);
  const pkgPath = join(absTarget, 'package.json');
  const lockPath = join(absTarget, 'package-lock.json');
  const basePwPath = join(absTarget, 'playwright.config.ts');
  const storagePwPath = join(absTarget, 'scripts/browser/playwright.config.ts');

  if (!existsSync(pkgPath) || !existsSync(lockPath)) {
    throw new Error(
      `目标提交缺少 package.json 或 package-lock.json，超出支持的历史版本范围。${SUPPORTED_HISTORY_BASELINE.description}`,
    );
  }

  let pkg;
  try {
    pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  } catch (error) {
    throw new Error(`目标提交 package.json 解析失败：${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }

  const scripts = pkg?.scripts ?? {};
  for (const requiredScript of ['check', 'build', 'test:e2e']) {
    if (typeof scripts[requiredScript] !== 'string' || !scripts[requiredScript].trim()) {
      throw new Error(
        `目标提交 package.json 缺少 npm run ${requiredScript} 脚本，超出支持的历史版本范围。${SUPPORTED_HISTORY_BASELINE.description}`,
      );
    }
  }

  if (!existsSync(basePwPath) || !existsSync(storagePwPath)) {
    throw new Error(
      `目标提交缺少 playwright.config.ts 或 scripts/browser/playwright.config.ts，超出支持的历史版本范围。${SUPPORTED_HISTORY_BASELINE.description}`,
    );
  }

  const resolvedTargetSha = targetSha || readGitHeadSha(absTarget);
  const commitSummary = readGitCommitSubject(absTarget);
  const hasEmbeddedNewCiInfra =
    existsSync(join(absTarget, '.github/actions/setup-ci/action.yml')) &&
    existsSync(join(absTarget, 'scripts/ci-install-browser.mjs')) &&
    existsSync(join(absTarget, 'scripts/ci-gate.mjs'));

  const availableWebkitConfigs = WEBKIT_CONFIG_CANDIDATES.filter((c) => existsSync(join(absTarget, c.config)));
  if (availableWebkitConfigs.length === 0) {
    throw new Error(
      `目标提交缺少全部 WebKit Playwright 配置文件，超出支持的历史版本范围。${SUPPORTED_HISTORY_BASELINE.description}`,
    );
  }

  const missingWebkitConfigs = WEBKIT_CONFIG_CANDIDATES.filter((c) => !existsSync(join(absTarget, c.config)));
  const hasGlobalizationSuite =
    existsSync(join(absTarget, 'e2e/international-selector.spec.ts')) &&
    existsSync(join(absTarget, 'e2e/international-journey.spec.ts')) &&
    existsSync(join(absTarget, 'e2e/opening-packs.spec.ts')) &&
    existsSync(join(absTarget, 'e2e/global-worldbook-literary.spec.ts'));
  const hasPromptsCheck = typeof scripts['prompts:check'] === 'string' && scripts['prompts:check'].trim().length > 0;

  if (profile === 'release') {
    if (missingWebkitConfigs.length > 0) {
      throw new Error(
        `正式发布验收模式（release）要求目标提交包含完整三套 WebKit 配置，当前目标缺少：${missingWebkitConfigs.map((c) => c.config).join(', ')}。如需回归更早历史提交请改用 diagnostic 模式。`,
      );
    }
    if (includeGlobalization && !hasGlobalizationSuite) {
      throw new Error(
        '正式发布验收模式（release）启用了国际创角与预设矩阵，但目标历史提交早于全球篇套件引入（2026-12-20/21）。如需回归该历史提交，请使用 diagnostic 模式或将 include_globalization 设为 false。',
      );
    }
  }

  const runInternational5x = Boolean(includeGlobalization && hasGlobalizationSuite);
  const expectedJobs = ['full-check', 'e2e-shards', 'repeat-stability', 'storage-upgrade-5x', 'webkit-full'];
  if (runInternational5x) {
    expectedJobs.push('international-5x');
  }

  const notes = [
    `目标版本 v${pkg.version || 'unknown'}${commitSummary ? `（${commitSummary}）` : ''}`,
    hasEmbeddedNewCiInfra
      ? '目标树包含新版 CI 脚本（仍以独立目录 target-repo 与当前 CI 基础设施隔离执行）'
      : '目标历史提交早于 PR #464（不含新版 setup-ci / ci-gate），已由当前 CI 基础设施通过 target-repo 目录隔离提供安装与汇总能力',
  ];
  if (missingWebkitConfigs.length > 0) {
    notes.push(`历史版本未包含后续新增 WebKit 配置（已按历史实际套件跳过 ${missingWebkitConfigs.map((c) => c.config).join(', ')}）`);
  }
  if (includeGlobalization && !hasGlobalizationSuite) {
    notes.push('历史版本早于全球篇国际创角套件引入，已自动跳过 international-5x');
  }

  return {
    targetSha: resolvedTargetSha,
    infraSha,
    profile,
    packageVersion: String(pkg.version || 'unknown'),
    hasEmbeddedNewCiInfra,
    hasPromptsCheck,
    hasGlobalizationSuite,
    runInternational5x,
    webkitMatrix: { include: availableWebkitConfigs },
    expectedJobs,
    compatibilityNote: notes.join('；'),
  };
}

/**
 * Parses Playwright CLI output and step outcome into a structured per-shard report.
 * Distinguishes clean pass (`passed`), test assertion failure (`failed`), cancellation (`cancelled`),
 * and environment / setup / empty-run failure (`env_error`).
 */
export function buildShardReport({
  shard,
  stepOutcome,
  outputText = '',
  targetSha = '',
  infraSha = '',
}) {
  const shardNum = Number(shard);
  if (!Number.isInteger(shardNum) || shardNum < 1 || shardNum > 8) {
    throw new Error(`无效的分片编号：${shard}`);
  }

  if (stepOutcome === 'cancelled') {
    return {
      shard: shardNum,
      status: 'cancelled',
      counts: '任务被取消或达到超时上限',
      passedCount: 0,
      failedCount: 0,
      failedTests: [],
      targetSha,
      infraSha,
    };
  }

  if (stepOutcome === 'skipped') {
    return {
      shard: shardNum,
      status: 'env_error',
      counts: '前置依赖/浏览器安装失败，测试步骤未启动',
      passedCount: 0,
      failedCount: 0,
      failedTests: [],
      targetSha,
      infraSha,
    };
  }

  const countMatches = [...outputText.matchAll(/^\s*(\d+)\s+(passed|failed|flaky|skipped|did not run|interrupted)\b/gm)];
  const tally = {
    passed: 0,
    failed: 0,
    flaky: 0,
    skipped: 0,
    'did not run': 0,
    interrupted: 0,
  };
  const countParts = [];
  for (const m of countMatches) {
    const n = Number(m[1]);
    const kind = m[2];
    tally[kind] = n;
    countParts.push(`${n} ${kind}`);
  }
  const counts = countParts.join('，') || '未读取到 Playwright 用例汇总（可能发生构建或 WebServer 启动异常）';

  // Extract failed test lines reported under Playwright's `N failed` summary block
  const failedTests = [];
  const lines = outputText.split(/\r?\n/);
  let inFailedBlock = false;
  for (const line of lines) {
    if (/^\s*\d+\s+failed\s*$/.test(line)) {
      inFailedBlock = true;
      continue;
    }
    if (inFailedBlock) {
      if (/^\s*\[[^\]]+\]\s+›/.test(line)) {
        failedTests.push(line.trim().replace(/\s+─+\s*$/, ''));
      } else if (/^\s*\d+\s+(passed|flaky|skipped|did not run|interrupted)\b/.test(line) || (line.trim() === '' && failedTests.length > 0)) {
        break;
      }
    }
  }

  let status;
  if (stepOutcome === 'success' && tally.passed > 0 && tally.failed === 0 && tally.interrupted === 0) {
    status = 'passed';
  } else if (stepOutcome === 'failure' && tally.failed > 0 && tally.interrupted === 0) {
    status = 'failed';
  } else {
    status = 'env_error';
  }

  return {
    shard: shardNum,
    status,
    counts,
    passedCount: tally.passed,
    failedCount: tally.failed,
    failedTests,
    targetSha,
    infraSha,
  };
}

function parseArgs(argv) {
  const opts = {
    mode: 'prepare',
    targetDir: 'target-repo',
    commit: process.env.INPUT_COMMIT || '',
    infraSha: process.env.CI_INFRA_SHA || '',
    eventName: process.env.CI_EVENT_NAME || 'workflow_dispatch',
    profile: process.env.INPUT_PROFILE || 'release',
    includeGlobalization: process.env.INCLUDE_GLOBAL !== 'false',
    shard: process.env.SHARD || '',
    outcome: process.env.OUTCOME || '',
    outputFile: '',
    reportJson: '',
    githubOutput: process.env.GITHUB_OUTPUT || '',
    summary: process.env.GITHUB_STEP_SUMMARY || '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--mode') opts.mode = argv[++i] ?? 'prepare';
    else if (a === '--target-dir') opts.targetDir = argv[++i] ?? 'target-repo';
    else if (a === '--commit') opts.commit = argv[++i] ?? '';
    else if (a === '--infra-sha') opts.infraSha = argv[++i] ?? '';
    else if (a === '--event') opts.eventName = argv[++i] ?? '';
    else if (a === '--profile') opts.profile = argv[++i] ?? 'release';
    else if (a === '--include-globalization') opts.includeGlobalization = argv[++i] !== 'false';
    else if (a === '--shard') opts.shard = argv[++i] ?? '';
    else if (a === '--outcome') opts.outcome = argv[++i] ?? '';
    else if (a === '--e2e-log') opts.outputFile = argv[++i] ?? '';
    else if (a === '--report-json') opts.reportJson = argv[++i] ?? '';
    else if (a === '--github-output') opts.githubOutput = argv[++i] ?? '';
    else if (a === '--summary') opts.summary = argv[++i] ?? '';
  }
  return opts;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  const infraRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const infraSha = opts.infraSha || readGitHeadSha(infraRoot);

  try {
    if (opts.mode === 'validate-inputs') {
      const validatedCommit = validateCommitShaInput(opts.commit);
      const profile = resolveTier3Profile({ eventName: opts.eventName, requestedProfile: opts.profile });
      const checkoutRef = validatedCommit || infraSha;
      if (opts.githubOutput) {
        appendFileSync(
          opts.githubOutput,
          [`checkout_ref=${checkoutRef}`, `profile=${profile}`, `infra_sha=${infraSha}`].join('\n') + '\n',
          'utf8',
        );
      }
      process.exit(0);
    }

    if (opts.mode === 'shard-report') {
      const profile = resolveTier3Profile({ eventName: opts.eventName, requestedProfile: opts.profile });
      const logText = opts.outputFile && existsSync(opts.outputFile) ? readFileSync(opts.outputFile, 'utf8') : '';
      const targetSha = process.env.CI_TARGET_SHA || '';
      const report = buildShardReport({
        shard: Number(opts.shard),
        stepOutcome: opts.outcome,
        outputText: logText,
        targetSha,
        infraSha,
      });

      if (opts.reportJson) {
        mkdirSync(dirname(resolve(opts.reportJson)), { recursive: true });
        writeFileSync(resolve(opts.reportJson), JSON.stringify(report, null, 2) + '\n', 'utf8');
      }

      const mdLines = [
        `### 端到端测试 第 ${report.shard}/8 组（\`${report.status}\`）：${report.counts}`,
        `- 被测游戏提交：\`${targetSha || 'unknown'}\` ｜ CI 基础设施：\`${infraSha || 'unknown'}\``,
      ];
      if (report.failedTests.length > 0) {
        mdLines.push('', '失败用例：', '```text', ...report.failedTests.slice(0, 50), '```');
      }
      const md = mdLines.join('\n') + '\n';
      process.stdout.write(md);
      if (opts.summary) {
        appendFileSync(opts.summary, md, 'utf8');
      }

      if (report.status === 'env_error' || report.status === 'cancelled') {
        process.stderr.write(`::error title=端到端测试 第 ${report.shard}/8 组环境或中断异常::${report.counts}\n`);
        process.exit(1);
      }
      if (report.status === 'failed') {
        if (profile === 'release') {
          process.stderr.write(`::error title=正式发版阻断（第 ${report.shard}/8 组失败）::${report.counts}\n`);
          process.exit(1);
        } else {
          process.stderr.write(
            `::warning title=日常/诊断回归记录（第 ${report.shard}/8 组失败）::${report.counts}\n`,
          );
        }
      }
      process.exit(0);
    }

    // Default: `--mode prepare`
    validateCommitShaInput(opts.commit);
    const profile = resolveTier3Profile({ eventName: opts.eventName, requestedProfile: opts.profile });
    const info = inspectTargetRepository({
      targetDir: opts.targetDir,
      infraSha,
      profile,
      includeGlobalization: opts.includeGlobalization,
    });

    const summaryMd = [
      '## 第三级全量与发布验收准备结果',
      '',
      `- **验收模式（Profile）**：\`${info.profile}\``,
      `- **被测游戏代码提交（Target Game SHA）**：\`${info.targetSha}\``,
      `- **CI 基础设施版本（CI Infrastructure SHA）**：\`${info.infraSha}\``,
      `- **历史兼容与隔离状态**：${info.compatibilityNote}`,
      `- **必跑任务清单（${info.expectedJobs.length} 项）**：\`${info.expectedJobs.join('`, `')}\``,
      '',
    ].join('\n');

    process.stdout.write(summaryMd);
    if (opts.summary) {
      appendFileSync(opts.summary, summaryMd, 'utf8');
    }

    if (opts.githubOutput) {
      const outLines = [
        `target_sha=${info.targetSha}`,
        `infra_sha=${info.infraSha}`,
        `profile=${info.profile}`,
        `has_prompts_check=${String(info.hasPromptsCheck)}`,
        `run_international_5x=${String(info.runInternational5x)}`,
        `webkit_matrix=${JSON.stringify(info.webkitMatrix)}`,
        `expected_jobs=${JSON.stringify(info.expectedJobs)}`,
        `compatibility_note=${info.compatibilityNote.replace(/[\r\n]+/g, ' ')}`,
      ];
      appendFileSync(opts.githubOutput, outLines.join('\n') + '\n', 'utf8');
    }
  } catch (error) {
    process.stderr.write(
      `::error title=第三级目标版本准备失败::${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(1);
  }
}
