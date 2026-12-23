export interface SupportedHistoryBaseline {
  readonly minCommit: string;
  readonly minDate: string;
  readonly minReleaseCommit: string;
  readonly minReleaseDate: string;
  readonly description: string;
}

export const SUPPORTED_HISTORY_BASELINE: SupportedHistoryBaseline;

export interface WebkitConfigEntry {
  name: string;
  config: string;
}

export interface TargetRepositoryInspection {
  targetSha: string;
  infraSha: string;
  profile: 'release' | 'daily' | 'diagnostic';
  packageVersion: string;
  hasEmbeddedNewCiInfra: boolean;
  hasPromptsCheck: boolean;
  hasGlobalizationSuite: boolean;
  runInternational5x: boolean;
  webkitMatrix: { include: WebkitConfigEntry[] };
  expectedJobs: string[];
  compatibilityNote: string;
}

export interface ParsedShardReport {
  shard: number;
  status: 'passed' | 'failed' | 'env_error' | 'cancelled';
  counts: string;
  passedCount: number;
  failedCount: number;
  failedTests: string[];
  targetSha: string;
  infraSha: string;
}

export function validateCommitShaInput(rawCommit?: string | null): string;
export function resolveTier3Profile(input?: {
  eventName?: string;
  requestedProfile?: string;
}): 'release' | 'daily' | 'diagnostic';
export function readGitHeadSha(repoDir: string): string;
export function readGitCommitSubject(repoDir: string): string;
export function inspectTargetRepository(input: {
  targetDir: string;
  targetSha?: string;
  infraSha?: string;
  profile?: 'release' | 'daily' | 'diagnostic' | string;
  includeGlobalization?: boolean;
}): TargetRepositoryInspection;
export function buildShardReport(input: {
  shard: number;
  stepOutcome: string;
  outputText?: string;
  targetSha?: string;
  infraSha?: string;
}): ParsedShardReport;
