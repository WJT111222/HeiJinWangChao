export const JOB_TITLES: Readonly<Record<string, string>>;

export interface GateRow {
  jobId: string;
  label: string;
  required: boolean;
  actual: string;
  verdict: string;
}

export interface GateEvaluationInput {
  planResult: string;
  expectedJobsRaw: string | readonly string[];
  jobResults: Readonly<Record<string, string>>;
  title?: string;
}

export interface GateEvaluationResult {
  ok: boolean;
  errors: string[];
  rows: GateRow[];
  summary: string;
}

export function evaluateGate(input: GateEvaluationInput): GateEvaluationResult;
