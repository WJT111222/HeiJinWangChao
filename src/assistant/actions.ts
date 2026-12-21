import type { VariableSnapshot } from '../services/storage/saveRepository';
import type { Settings } from '../ui/settings/model';
import type { ReadContext, ReadGame } from './readContext';
import type { ToolOutput } from './tools';

export interface ActionHost {
  onVariablesSaved(snapshot: VariableSnapshot): void;
  saveSettings(next: Settings, base: Settings): Settings;
}

export interface ActionContext extends ReadContext, ActionHost {
  observedWorkflow?(snapshot: ReadGame): void;
}

export interface Change {
  path: string;
  before?: unknown;
  after?: unknown;
}

export interface Operation {
  status: 'applied' | 'unchanged' | 'partial' | 'failed' | 'unknown' | 'pending' | 'skipped';
  detail: string;
  changes: Change[];
  replayed?: boolean;
}

export function operation(title: string, status: Operation['status'], changes: Change[], detail: string,
  references: string[] = []): ToolOutput {
  return {
    evidence: { kind: 'live', layer: 'operation', title, references, excerpt: detail, operation: { status, changes, detail } },
  };
}
