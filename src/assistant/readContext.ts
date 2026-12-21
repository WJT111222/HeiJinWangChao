import type { SaveRepository } from '../services/storage/saveRepository';
import type { RuntimeLogEntry, RuntimeLogScope } from '../ui/game/runtimeLog';
import type { Settings } from '../ui/settings/model';
import type { AssistantScope } from './threads';

export class StaleRead extends Error {}

export type ReadGame = Awaited<ReturnType<SaveRepository['loadGame']>>;

export interface WorkflowView {
  actions?: import('./actions/workflow').WorkflowActions;
  entries: readonly RuntimeLogEntry[];
  diagnosticScope: RuntimeLogScope;
  workflowLabel: string;
  diagnosticRecovery: string;
  activeStage?: string;
  busy: boolean;
}

/** Local task bindings. Never serialize this object, the repository, or the credential set. */
export interface ReadContext {
  scope: AssistantScope;
  repository?: SaveRepository;
  settings(): Settings;
  game(): Promise<ReadGame>;
  readonly workflow?: WorkflowView;
  question: string;
  secrets: readonly string[];
  allowDiary: boolean;
  allowRequestContent: boolean | 'request' | 'response';
}
