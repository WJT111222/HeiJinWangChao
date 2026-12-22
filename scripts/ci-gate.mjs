// Node 24 built-in only: unified CI merge-protection gate verifier.
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const JOB_TITLES = {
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

/**
 * Evaluates whether the unified CI gate passes.
 *
 * Rules:
 * 1. `planResult` must be `'success'` and `expectedJobsRaw` must parse to a non-empty string array.
 * 2. Every job in `expectedJobs` MUST exist in `jobResults` and have `result === 'success'`
 *    (`'failure'`, `'cancelled'`, `'skipped'`, or missing all fail the gate).
 * 3. Every job in `jobResults` NOT in `expectedJobs` must be `'skipped'` (normal non-triggered)
 *    or `'success'`; if an unselected job ran and failed/cancelled, the gate also fails.
 */
export function evaluateGate({ planResult, expectedJobsRaw, jobResults, title = 'CI 验收汇总' }) {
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
      expectedJobs = parsed;
    }
  } catch (error) {
    errors.push(`无法解析 expected_jobs（${error instanceof Error ? error.message : String(error)}），拒绝放行`);
  }

  const expectedSet = new Set(expectedJobs);
  const allJobIds = [...new Set([...expectedJobs, ...Object.keys(jobResults ?? {})])];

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

  const ok = errors.length === 0;
  const summaryLines = [
    `## ${title}：${ok ? '✅ 全部必跑关卡通过' : '❌ 验收未通过（阻断合并）'}`,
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

  return {
    ok,
    errors,
    rows,
    summary: summaryLines.join('\n') + '\n',
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const planResult = process.env.CI_PLAN_RESULT || '';
  const expectedJobsRaw = process.env.CI_EXPECTED_JOBS || '';
  const title = process.env.CI_GATE_TITLE || 'CI 验收汇总';
  let jobResults = {};
  try {
    jobResults = JSON.parse(process.env.CI_JOB_RESULTS || '{}');
  } catch (error) {
    process.stderr.write(`::error::CI_JOB_RESULTS JSON 解析失败：${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }

  const evaluation = evaluateGate({ planResult, expectedJobsRaw, jobResults, title });
  process.stdout.write(evaluation.summary);

  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, evaluation.summary, 'utf8');
  }

  if (!evaluation.ok) {
    for (const err of evaluation.errors) {
      process.stderr.write(`::error title=${title}::${err}\n`);
    }
    process.exit(1);
  }
}
