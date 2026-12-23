export type SpecialistDomain =
  | 'storage'
  | 'cross_tab'
  | 'ui_webkit'
  | 'worldbook'
  | 'assistant'
  | 'gameplay'
  | 'images';

export const SPECIALIST_DOMAINS: readonly SpecialistDomain[];
export const DOMAIN_LABELS: Readonly<Record<SpecialistDomain, string>>;

export interface DependencyGraph {
  allFilesSet: Set<string>;
  reverseRuntime: Map<string, Set<string>>;
  reverseE2e: Map<string, Set<string>>;
  referencedAssets: Set<string>;
  dynamicRuntimeFiles: Map<string, string>;
}

export interface ImpactAnalysisInput {
  eventName?: 'pull_request' | 'push' | 'workflow_dispatch' | string;
  changedFiles?: readonly string[] | null;
  diffError?: string | null;
  mode?: 'impact' | 'all-specialists' | 'tier1-only' | string;
  specs?: string;
  graph?: DependencyGraph | null;
  rootDir?: string;
}

export interface ImpactAnalysisResult {
  docs_only: boolean;
  fallback: boolean;
  fallback_reason: string;
  run_tier1: boolean;
  run_storage: boolean;
  run_cross_tab: boolean;
  run_ui_webkit: boolean;
  run_worldbook: boolean;
  run_worldbook_webkit: boolean;
  run_assistant: boolean;
  run_gameplay: boolean;
  run_images: boolean;
  run_custom_e2e: boolean;
  changed_count: number;
  affected_count: number;
  reasons: Record<SpecialistDomain, string[]>;
  expected_jobs: string[];
}

export function detectDynamicRuntimeDependency(sourceText: string): string | null;
export function buildDependencyGraph(rootDir?: string): DependencyGraph;
export function isPureDocumentationFile(file: string, referencedAssets?: ReadonlySet<string>): boolean;
export function analyzeImpact(input?: ImpactAnalysisInput): ImpactAnalysisResult;
export function collectGitChangedFiles(rootDir: string, baseSha: string, headSha?: string): string[];
export function formatImpactSummary(result: ImpactAnalysisResult, changedFiles?: readonly string[]): string;
