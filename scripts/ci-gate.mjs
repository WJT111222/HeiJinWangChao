// Node 24 built-in only: unified CI merge-protection & Tier 3 release acceptance gate verifier.
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { buildDependencyGraph, collectGitChangedFiles, isPureDocumentationFile } from './ci-impact.mjs';

export const TIER12_JOB_TITLES = {
  'docs-check': '轻量文档与目录校验',
  check: '检查、单元测试与构建（npm run check）',
  core: '核心关卡（电脑端和手机端）',
  'storage-upgrade': '专项：历史数据库升级（Chromium + WebKit）',
  'storage-recovery': '专项：存档备份与只读恢复（Chromium 双端）',
  'cross-tab': '专项：跨标签同步与设置保护（Chromium 双端）',
  'ui-webkit': '专项：手机界面与国际创角（iPhone WebKit）',
  'worldbook-chromium': '专项：世界书与请求契约（Chromium 双端）',
  'worldbook-webkit': '专项：世界书多书（iPhone WebKit）',
  'assistant-webkit': '专项：浮生、API 设置与会话隔离（iPhone WebKit）',
  gameplay: '专项：回合事务、并发结算与记忆调度（Chromium 双端）',
  images: '专项：图片系统与自定义头像（Chromium 双端）',
  'custom-e2e': '手动定向端到端测试',
};

export const TIER3_JOB_TITLES = {
  'full-check': '全量工程检查、提示词基线与构建',
  'e2e-shards': '八分片全量浏览器回归（1/8 ~ 8/8）',
  'repeat-stability': '三轮重复稳定性与连续十回合矩阵',
  'storage-upgrade-5x': '生产构建历史数据库五轮升级（Chromium + WebKit）',
  'webkit-full': '全量 iPhone WebKit 三套配置验收',
  'international-5x': '国际创角双端五轮与七套预设五协议矩阵',
};

export const JOB_TITLES = {
  ...TIER12_JOB_TITLES,
  ...TIER3_JOB_TITLES,
};

export const TIER3_PROFILES = {
  release: '正式发布验收（严格阻断模式）',
  daily: '每日定时回归（非阻断记录模式）',
  diagnostic: '手动诊断回归（非阻断记录模式）',
};

function parseBool(value) {
  return value === true || value === 'true';
}

function deriveRequiredTier12JobsFromFlags(planFlags) {
  const docsOnly = parseBool(planFlags.docs_only);
  const required = [];
  if (docsOnly) {
    required.push('docs-check');
    return required;
  }
  // Every non-doc run MUST execute Tier 1 `check` and `core`, regardless of plan output omissions.
  required.push('check', 'core');
  if (parseBool(planFlags.run_custom_e2e)) {
    required.push('custom-e2e');
  }
  if (parseBool(planFlags.run_storage)) {
    required.push('storage-upgrade', 'storage-recovery');
  }
  if (parseBool(planFlags.run_cross_tab)) {
    required.push('cross-tab');
  }
  const uiWebkit = parseBool(planFlags.run_ui_webkit);
  if (uiWebkit) {
    required.push('ui-webkit');
  }
  if (parseBool(planFlags.run_worldbook)) {
    required.push('worldbook-chromium');
    if (!uiWebkit || parseBool(planFlags.run_worldbook_webkit)) {
      required.push('worldbook-webkit');
    }
  }
  if (parseBool(planFlags.run_assistant)) {
    required.push('assistant-webkit');
  }
  if (parseBool(planFlags.run_gameplay)) {
    required.push('gameplay');
  }
  if (parseBool(planFlags.run_images)) {
    required.push('images');
  }
  return required;
}

/**
 * Evaluates whether the unified Tier 1 + Tier 2 CI gate passes.
 *
 * Defends against:
 * - Failed, cancelled, timed-out, or unexpectedly skipped required jobs.
 * - Scheduler (`plan`) omissions: independently derives mandatory jobs from `planFlags` and
 *   verifies `docs_only` claims against actual git changed files when provided.
 */
export function evaluateGate({
  planResult,
  expectedJobsRaw,
  jobResults,
  planFlags = null,
  changedFiles = null,
  referencedAssets = undefined,
  targetSha = '',
  infraSha = '',
  compatibilityNote = '',
  title = 'CI 验收汇总',
}) {
  const errors = [];
  const rows = [];

  if (planResult !== 'success') {
    errors.push(`调度分析任务（plan）未成功完成，状态为：${planResult || 'unknown'}`);
  }

  let expectedJobs = [];
  try {
    const parsed = typeof expectedJobsRaw === 'string' ? JSON.parse(expectedJobsRaw) : expectedJobsRaw;
    if (!Array.isArray(parsed) || parsed.length === 0 || !parsed.every((item) => typeof item === 'string' && item.length > 0)) {
      errors.push('调度输出的 expected_jobs 为空或结构无效，拒绝放行');
    } else {
      expectedJobs = [...parsed];
    }
  } catch (error) {
    errors.push(`无法解析 expected_jobs（${error instanceof Error ? error.message : String(error)}），拒绝放行`);
  }

  const expectedSet = new Set(expectedJobs);

  // Guard against scheduler output omitting mandatory Tier 1 or Tier 2 jobs
  if (planFlags && typeof planFlags === 'object') {
    const derivedMandatory = deriveRequiredTier12JobsFromFlags(planFlags);
    for (const mandatoryJob of derivedMandatory) {
      if (!expectedSet.has(mandatoryJob)) {
        errors.push(`调度输出的 expected_jobs 遗漏了必跑关卡「${JOB_TITLES[mandatoryJob] ?? mandatoryJob}」(${mandatoryJob})，拒绝错误放行`);
        expectedSet.add(mandatoryJob);
      }
    }
    if (parseBool(planFlags.docs_only) && Array.isArray(changedFiles)) {
      if (changedFiles.length === 0) {
        errors.push('纯文档模式校验失败：独立核验的变更文件列表为空，不允许跳过第一级代码与浏览器核心关卡');
        expectedSet.add('check');
        expectedSet.add('core');
      } else {
        const illegalNonDoc = changedFiles.find((f) => !isPureDocumentationFile(f, referencedAssets));
        if (illegalNonDoc) {
          errors.push(`纯文档模式校验失败：检测到非纯文档变更（${illegalNonDoc}），拒绝绕过第一级代码与浏览器核心关卡`);
          expectedSet.add('check');
          expectedSet.add('core');
        }
      }
    }
  } else if (expectedSet.size > 0 && !expectedSet.has('docs-check')) {
    // Even without planFlags, any non-doc Tier 1/2 run MUST require both `check` and `core`.
    for (const tier1Job of ['check', 'core']) {
      if (!expectedSet.has(tier1Job)) {
        errors.push(`非文档变更的 expected_jobs 遗漏了第一级必跑关卡「${JOB_TITLES[tier1Job]}」(${tier1Job})，拒绝放行`);
        expectedSet.add(tier1Job);
      }
    }
  }

  const allJobIds = [...new Set([...expectedSet, ...Object.keys(jobResults ?? {})])];

  for (const jobId of allJobIds) {
    const actual = jobResults?.[jobId] ?? 'missing';
    const label = JOB_TITLES[jobId] ?? jobId;
    const required = expectedSet.has(jobId);

    if (required) {
      if (actual === 'success') {
        rows.push({ jobId, label, required: true, actual, verdict: '✅ 通过' });
      } else if (actual === 'failure') {
        rows.push({ jobId, label, required: true, actual, verdict: '❌ 测试失败（阻断合并）' });
        errors.push(`必跑任务「${label}」(${jobId}) 执行失败`);
      } else if (actual === 'cancelled') {
        rows.push({ jobId, label, required: true, actual, verdict: '🚫 任务取消或超时（阻断合并）' });
        errors.push(`必跑任务「${label}」(${jobId}) 被取消或超时，不允许判定通过`);
      } else if (actual === 'skipped') {
        rows.push({ jobId, label, required: true, actual, verdict: '🚫 意外跳过（阻断合并）' });
        errors.push(`必跑任务「${label}」(${jobId}) 被意外跳过，不允许判定通过`);
      } else {
        rows.push({ jobId, label, required: true, actual, verdict: `🚫 状态异常 (${actual})` });
        errors.push(`必跑任务「${label}」(${jobId}) 状态异常：${actual}`);
      }
    } else {
      if (actual === 'skipped') {
        rows.push({ jobId, label, required: false, actual, verdict: '⏭️ 正常未触发（不在影响范围）' });
      } else if (actual === 'success') {
        rows.push({ jobId, label, required: false, actual, verdict: '✅ 额外执行通过' });
      } else {
        rows.push({ jobId, label, required: false, actual, verdict: `❌ 异常状态 (${actual})` });
        errors.push(`非必跑任务「${label}」(${jobId}) 处于非正常状态：${actual}`);
      }
    }
  }

  const metaLines = [];
  if (targetSha || infraSha) {
    metaLines.push(
      `- **被测游戏代码提交（Target Game SHA）**：\`${targetSha || '当前工作区 HEAD'}\``,
      `- **CI 基础设施版本（CI Infrastructure SHA）**：\`${infraSha || '当前工作区 HEAD'}\``,
    );
  }
  if (compatibilityNote) {
    metaLines.push(`- **代码与 CI 隔离说明**：${compatibilityNote}`);
  }

  const ok = errors.length === 0;
  const summaryLines = [
    `## ${title}：${ok ? '✅ 全部必跑关卡通过' : '❌ 验收未通过（阻断合并）'}`,
    ...(metaLines.length > 0 ? ['', ...metaLines] : []),
    '',
    '| 任务标识 | 验收关卡 | 本次要求 | GitHub 状态 | 判定结论 |',
    '| :--- | :--- | :--- | :--- | :--- |',
    ...rows.map(
      (r) =>
        `| \`${r.jobId}\` | ${r.label} | ${r.required ? '**必须通过**' : '按需未触发'} | \`${r.actual}\` | ${r.verdict} |`,
    ),
  ];

  if (!ok) {
    summaryLines.push('', '### 阻断原因', '');
    for (const err of errors) summaryLines.push(`- ${err}`);
  }

  summaryLines.push(
    '',
    '> 合并保护说明：本任务输出稳定的单一汇总状态 `CI 验收汇总`。仓库启用 GitHub 分支保护或 Ruleset 并将 `CI 验收汇总` 设为必过检查后，即由平台强制阻断未通过的 PR 合并。',
  );

  return {
    ok,
    degraded: false,
    errors,
    warnings: [],
    rows,
    summary: summaryLines.join('\n') + '\n',
  };
}

/**
 * Loads per-shard JSON reports (`shard-result-1.json` .. `shard-result-8.json`) recursively from a directory.
 */
export function loadShardReportsFromDir(dirPath) {
  const reports = new Map();
  if (!dirPath || !existsSync(dirPath)) return reports;

  const visit = (currentDir) => {
    for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
      const full = join(currentDir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile() && /^shard-result-[1-8]\.json$/.test(entry.name)) {
        try {
          const parsed = JSON.parse(readFileSync(full, 'utf8'));
          const shardNum = Number(parsed?.shard ?? entry.name.match(/[1-8]/)[0]);
          if (shardNum >= 1 && shardNum <= 8) {
            reports.set(shardNum, parsed);
          }
        } catch {
          const shardNum = Number(entry.name.match(/[1-8]/)[0]);
          reports.set(shardNum, {
            shard: shardNum,
            status: 'env_error',
            counts: 'JSON 结果文件损坏',
            failedTests: [],
          });
        }
      }
    }
  };
  visit(dirPath);
  return reports;
}

/**
 * Evaluates Tier 3 full & release acceptance results across `release` (strict default), `daily`, and `diagnostic` profiles.
 *
 * - `release` (default): ANY failed, cancelled, timed-out, skipped, env_error, or missing shard (1..8) or job MUST fail (`ok: false`).
 * - `daily` / `diagnostic`: environment crashes, cancellations, job timeouts, or missing shard reports STILL fail (`ok: false`);
 *   genuine recorded Playwright assertion failures in `e2e-shards` are recorded non-blockingly (`ok: true, degraded: true`),
 *   and NEVER rendered as unconditional all-green.
 */
export function evaluateTier3Gate({
  prepareResult,
  expectedJobsRaw,
  jobResults,
  profile = 'release',
  includeGlobalization = true,
  shardReports = new Map(),
  totalShards = 8,
  targetSha = '',
  infraSha = '',
  compatibilityNote = '',
  title = '第三级全量与发布验收汇总',
}) {
  const errors = [];
  const warnings = [];
  const rows = [];

  if (!Object.prototype.hasOwnProperty.call(TIER3_PROFILES, profile)) {
    errors.push(`未知的第三级验收模式 profile="${profile}"（仅允许 release / daily / diagnostic），拒绝放行`);
  }
  const isStrictRelease = profile === 'release' || !Object.prototype.hasOwnProperty.call(TIER3_PROFILES, profile);

  if (prepareResult !== 'success') {
    errors.push(`目标版本校验与准备任务（prepare）未成功完成，状态为：${prepareResult || 'unknown'}`);
  }

  let expectedJobs = [];
  try {
    const parsed = typeof expectedJobsRaw === 'string' ? JSON.parse(expectedJobsRaw) : expectedJobsRaw;
    if (!Array.isArray(parsed) || parsed.length === 0 || !parsed.every((item) => typeof item === 'string' && item.length > 0)) {
      errors.push('prepare 输出的 expected_jobs 为空或结构无效，拒绝放行');
    } else {
      expectedJobs = [...parsed];
    }
  } catch (error) {
    errors.push(`无法解析 expected_jobs（${error instanceof Error ? error.message : String(error)}），拒绝放行`);
  }

  const expectedSet = new Set(expectedJobs);
  const mandatoryBaseline = ['full-check', 'e2e-shards', 'repeat-stability', 'storage-upgrade-5x', 'webkit-full'];
  if (includeGlobalization) {
    mandatoryBaseline.push('international-5x');
  }
  for (const mandatoryJob of mandatoryBaseline) {
    if (!expectedSet.has(mandatoryJob)) {
      errors.push(`第三级调度清单遗漏了必跑关卡「${JOB_TITLES[mandatoryJob] ?? mandatoryJob}」(${mandatoryJob})，拒绝放行`);
      expectedSet.add(mandatoryJob);
    }
  }

  // Normalize shardReports into a Map<number, object>
  const normalizedShards = new Map();
  if (shardReports instanceof Map) {
    for (const [k, v] of shardReports.entries()) normalizedShards.set(Number(k), v);
  } else if (Array.isArray(shardReports)) {
    for (const item of shardReports) {
      if (item && typeof item.shard === 'number') normalizedShards.set(item.shard, item);
    }
  } else if (shardReports && typeof shardReports === 'object') {
    for (const [k, v] of Object.entries(shardReports)) normalizedShards.set(Number(k), v);
  }

  const shardRows = [];
  let passedShardCount = 0;
  let assertionFailedShardCount = 0;
  let brokenShardCount = 0;

  for (let i = 1; i <= totalShards; i++) {
    const report = normalizedShards.get(i);
    if (!report) {
      brokenShardCount++;
      shardRows.push({
        shard: i,
        status: 'missing',
        counts: '未收到分片结果文件',
        verdict: '🚫 结果缺失（阻断）',
        failedTests: [],
      });
      errors.push(`八分片回归第 ${i}/${totalShards} 组结果文件缺失（可能发生安装超时、Runner 崩溃或任务被取消）`);
      continue;
    }

    const status = report.status || 'unknown';
    const counts = report.counts || '无统计输出';
    const failedTests = Array.isArray(report.failedTests) ? report.failedTests : [];

    if (status === 'passed') {
      passedShardCount++;
      shardRows.push({
        shard: i,
        status,
        counts,
        verdict: '✅ 通过',
        failedTests: [],
      });
    } else if (status === 'failed') {
      assertionFailedShardCount++;
      if (isStrictRelease) {
        shardRows.push({
          shard: i,
          status,
          counts,
          verdict: '❌ 用例失败（正式发版阻断）',
          failedTests,
        });
        errors.push(`正式发布验收严格模式：第 ${i}/${totalShards} 组存在失败用例（${counts}）`);
      } else {
        shardRows.push({
          shard: i,
          status,
          counts,
          verdict: '⚠️ 用例失败（日常/诊断非阻断记录，不可发版）',
          failedTests,
        });
        warnings.push(`第 ${i}/${totalShards} 组存在失败用例（${counts}），当前为 ${TIER3_PROFILES[profile]}，已记录真实失败结果`);
      }
    } else {
      brokenShardCount++;
      shardRows.push({
        shard: i,
        status,
        counts,
        verdict: `🚫 环境/执行异常 (${status})`,
        failedTests,
      });
      errors.push(`第 ${i}/${totalShards} 组发生非测试断言类环境或取消异常（status=${status}，${counts}），不允许按通过或降级记录放行`);
    }
  }

  const allJobIds = [...new Set([...expectedSet, ...Object.keys(jobResults ?? {})])];
  for (const jobId of allJobIds) {
    const actual = jobResults?.[jobId] ?? 'missing';
    const label = JOB_TITLES[jobId] ?? jobId;
    const required = expectedSet.has(jobId);

    if (jobId === 'e2e-shards' && required) {
      if (actual === 'cancelled' || actual === 'skipped' || actual === 'missing') {
        rows.push({ jobId, label, required: true, actual, verdict: `🚫 任务取消或异常 (${actual})` });
        errors.push(`八分片任务「${label}」GitHub 状态为 ${actual}，拒绝放行`);
      } else if (brokenShardCount > 0) {
        rows.push({ jobId, label, required: true, actual, verdict: `🚫 ${brokenShardCount}/${totalShards} 组结果缺失或环境失败` });
        if (actual === 'failure' && errors.length === 0) {
          errors.push(`八分片任务「${label}」执行失败`);
        }
      } else if (assertionFailedShardCount > 0) {
        if (isStrictRelease) {
          rows.push({
            jobId,
            label,
            required: true,
            actual,
            verdict: `❌ ${assertionFailedShardCount}/${totalShards} 组用例失败（阻断发版）`,
          });
        } else {
          rows.push({
            jobId,
            label,
            required: true,
            actual,
            verdict: `⚠️ ${assertionFailedShardCount}/${totalShards} 组存在失败用例（非阻断记录，不可发版）`,
          });
        }
      } else if (actual === 'success') {
        rows.push({ jobId, label, required: true, actual, verdict: `✅ ${passedShardCount}/${totalShards} 组全部通过` });
      } else {
        rows.push({ jobId, label, required: true, actual, verdict: `❌ 任务失败 (${actual})` });
        errors.push(`八分片任务「${label}」状态为 ${actual}，拒绝放行`);
      }
      continue;
    }

    if (required) {
      if (actual === 'success') {
        rows.push({ jobId, label, required: true, actual, verdict: '✅ 通过' });
      } else if (actual === 'failure') {
        rows.push({ jobId, label, required: true, actual, verdict: '❌ 测试失败（阻断）' });
        errors.push(`必跑任务「${label}」(${jobId}) 执行失败`);
      } else if (actual === 'cancelled') {
        rows.push({ jobId, label, required: true, actual, verdict: '🚫 任务取消或超时（阻断）' });
        errors.push(`必跑任务「${label}」(${jobId}) 被取消或超时`);
      } else if (actual === 'skipped') {
        rows.push({ jobId, label, required: true, actual, verdict: '🚫 意外跳过（阻断）' });
        errors.push(`必跑任务「${label}」(${jobId}) 被意外跳过`);
      } else {
        rows.push({ jobId, label, required: true, actual, verdict: `🚫 状态异常 (${actual})` });
        errors.push(`必跑任务「${label}」(${jobId}) 状态异常：${actual}`);
      }
    } else {
      if (actual === 'skipped') {
        rows.push({ jobId, label, required: false, actual, verdict: '⏭️ 按配置未启用' });
      } else if (actual === 'success') {
        rows.push({ jobId, label, required: false, actual, verdict: '✅ 额外执行通过' });
      } else {
        rows.push({ jobId, label, required: false, actual, verdict: `❌ 异常状态 (${actual})` });
        errors.push(`非必跑任务「${label}」(${jobId}) 处于非正常状态：${actual}`);
      }
    }
  }

  const ok = errors.length === 0;
  const degraded = ok && warnings.length > 0;

  let headingStatus;
  if (!ok) {
    headingStatus = isStrictRelease
      ? '❌ 正式发布验收未通过（阻断发版）'
      : '❌ 第三级回归失败（存在必跑关卡失败、环境异常、取消或结果缺失）';
  } else if (degraded) {
    headingStatus = `⚠️ 存在失败分片（${assertionFailedShardCount}/${totalShards} 组用例未通过，非阻断记录，严禁作为正式发版依据）`;
  } else {
    headingStatus = `✅ 全部必跑关卡与 ${totalShards}/${totalShards} 组浏览器分片通过`;
  }

  const summaryLines = [
    `## ${title}：${headingStatus}`,
    '',
    `- **验收模式**：\`${profile}\`（${TIER3_PROFILES[profile] ?? '未知模式'}）`,
    `- **被测游戏代码提交（Target Game SHA）**：\`${targetSha || '未提供'}\``,
    `- **CI 基础设施版本（CI Infrastructure SHA）**：\`${infraSha || '未提供'}\``,
    ...(compatibilityNote ? [`- **历史兼容信息**：${compatibilityNote}`] : []),
    '',
    '### 总体任务矩阵',
    '',
    '| 任务标识 | 验收关卡 | 本次要求 | GitHub 状态 | 判定结论 |',
    '| :--- | :--- | :--- | :--- | :--- |',
    ...rows.map(
      (r) =>
        `| \`${r.jobId}\` | ${r.label} | ${r.required ? '**必须通过**' : '可选未启用'} | \`${r.actual}\` | ${r.verdict} |`,
    ),
    '',
    '### 八分片浏览器回归真实结果明细',
    '',
    '| 分片 | 分片状态 | 用例统计 | 判定结论 |',
    '| :--- | :--- | :--- | :--- |',
    ...shardRows.map((s) => `| 第 ${s.shard}/${totalShards} 组 | \`${s.status}\` | ${s.counts} | ${s.verdict} |`),
  ];

  const shardsWithFailedTests = shardRows.filter((s) => s.failedTests.length > 0);
  if (shardsWithFailedTests.length > 0) {
    summaryLines.push('', '### 失败分片用例清单', '');
    for (const s of shardsWithFailedTests) {
      summaryLines.push(`#### 第 ${s.shard}/${totalShards} 组`, '', '```text', ...s.failedTests.slice(0, 40), '```', '');
    }
  }

  if (warnings.length > 0) {
    summaryLines.push('', '### 非阻断回归告警（不可用于正式发版放行）', '');
    for (const warn of warnings) summaryLines.push(`- ⚠️ ${warn}`);
  }

  if (!ok) {
    summaryLines.push('', '### 阻断原因', '');
    for (const err of errors) summaryLines.push(`- ${err}`);
  }

  return {
    ok,
    degraded,
    errors,
    warnings,
    rows,
    shardRows,
    summary: summaryLines.join('\n') + '\n',
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const gateMode = process.env.CI_GATE_MODE || 'tier12';
  const title =
    process.env.CI_GATE_TITLE || (gateMode === 'tier3' ? '第三级全量与发布验收汇总' : 'CI 验收汇总');

  let jobResults = {};
  try {
    jobResults = JSON.parse(process.env.CI_JOB_RESULTS || '{}');
  } catch (error) {
    process.stderr.write(
      `::error::CI_JOB_RESULTS JSON 解析失败：${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(1);
  }

  let evaluation;
  if (gateMode === 'tier3') {
    const shardReports = loadShardReportsFromDir(process.env.CI_SHARD_REPORTS_DIR || '');
    evaluation = evaluateTier3Gate({
      prepareResult: process.env.CI_PLAN_RESULT || '',
      expectedJobsRaw: process.env.CI_EXPECTED_JOBS || '',
      jobResults,
      profile: process.env.CI_TIER3_PROFILE || 'release',
      includeGlobalization: process.env.CI_INCLUDE_GLOBALIZATION !== 'false',
      shardReports,
      targetSha: process.env.CI_TARGET_SHA || '',
      infraSha: process.env.CI_INFRA_SHA || '',
      compatibilityNote: process.env.CI_COMPAT_NOTE || '',
      title,
    });
  } else {
    let planFlags = null;
    if (process.env.CI_PLAN_FLAGS) {
      try {
        planFlags = JSON.parse(process.env.CI_PLAN_FLAGS);
      } catch (error) {
        process.stderr.write(
          `::error::CI_PLAN_FLAGS JSON 解析失败：${error instanceof Error ? error.message : String(error)}\n`,
        );
        process.exit(1);
      }
    }

    let changedFiles = null;
    let referencedAssets;
    const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const eventName = process.env.CI_EVENT_NAME || '';
    const baseSha = process.env.CI_BASE_SHA || '';
    const headSha = process.env.CI_HEAD_SHA || 'HEAD';
    if ((eventName === 'pull_request' || eventName === 'push') && baseSha) {
      try {
        changedFiles = collectGitChangedFiles(rootDir, baseSha, headSha);
        referencedAssets = buildDependencyGraph(rootDir).referencedAssets;
      } catch {
        // If baseSha is unreachable in gate, docs_only verification fails closed if changedFiles is needed.
        if (planFlags && parseBool(planFlags.docs_only)) {
          changedFiles = [];
        }
      }
    }

    evaluation = evaluateGate({
      planResult: process.env.CI_PLAN_RESULT || '',
      expectedJobsRaw: process.env.CI_EXPECTED_JOBS || '',
      jobResults,
      planFlags,
      changedFiles,
      referencedAssets,
      targetSha: process.env.CI_TARGET_SHA || '',
      infraSha: process.env.CI_INFRA_SHA || '',
      compatibilityNote: process.env.CI_COMPAT_NOTE || '',
      title,
    });
  }

  process.stdout.write(evaluation.summary);

  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, evaluation.summary, 'utf8');
  }

  for (const warn of evaluation.warnings ?? []) {
    process.stderr.write(`::warning title=${title}::${warn}\n`);
  }

  if (!evaluation.ok) {
    for (const err of evaluation.errors) {
      process.stderr.write(`::error title=${title}::${err}\n`);
    }
    process.exit(1);
  }
}
