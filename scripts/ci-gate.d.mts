export const TIER12_JOB_TITLES: Readonly<Record<string, string>>;
export const TIER3_JOB_TITLES: Readonly<Record<string, string>>;
export const JOB_TITLES: Readonly<Record<string, string>>;
export const TIER3_PROFILES: Readonly<Record<'release' | 'daily' | 'diagnostic', string>>;

export interface GateRow {
  jobId: string;
  label: string;
  required: boolean;
  actual: string;
  verdict: string;
}

export interface PlanFlagsInput {
  docs_only?: boolean | string;
  run_tier1?: boolean | string;
  run_storage?: boolean | string;
  run_cross_tab?: boolean | string;
  run_ui_webkit?: boolean | string;
  run_worldbook?: boolean | string;
  run_worldbook_webkit?: boolean | string;
  run_assistant?: boolean | string;
  run_gameplay?: boolean | string;
  run_images?: boolean | string;
  run_custom_e2e?: boolean | string;
}

export interface GateEvaluationInput {
  planResult: string;
  expectedJobsRaw: string | readonly string[];
  jobResults: Readonly<Record<string, string>>;
  planFlags?: PlanFlagsInput | null;
  changedFiles?: readonly string[] | null;
  referencedAssets?: ReadonlySet<string>;
  targetSha?: string;
  infraSha?: string;
  compatibilityNote?: string;
  title?: string;
}

export interface GateEvaluationResult {
  ok: boolean;
  degraded: boolean;
  errors: string[];
  warnings: string[];
  rows: GateRow[];
  summary: string;
}

export interface ShardReport {
  shard: number;
  status: 'passed' | 'failed' | 'env_error' | 'cancelled' | 'timed_out' | 'skipped' | string;
  counts?: string;
  failedTests?: string[];
  targetSha?: string;
  infraSha?: string;
}

export interface ShardGateRow {
  shard: number;
  status: string;
  counts: string;
  verdict: string;
  failedTests: string[];
}

export interface Tier3GateEvaluationInput {
  prepareResult: string;
  expectedJobsRaw: string | readonly string[];
  jobResults: Readonly<Record<string, string>>;
  profile?: 'release' | 'daily' | 'diagnostic' | string;
  includeGlobalization?: boolean;
  shardReports?: ReadonlyMap<number, ShardReport> | readonly ShardReport[] | Readonly<Record<string | number, ShardReport>>;
  totalShards?: number;
  targetSha?: string;
  infraSha?: string;
  compatibilityNote?: string;
  title?: string;
}

export interface Tier3GateEvaluationResult extends GateEvaluationResult {
  shardRows: ShardGateRow[];
}

export function evaluateGate(input: GateEvaluationInput): GateEvaluationResult;
export function loadShardReportsFromDir(dirPath: string): Map<number, ShardReport>;
export function evaluateTier3Gate(input: Tier3GateEvaluationInput): Tier3GateEvaluationResult;
