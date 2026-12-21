import type { TurnDraft } from '../../domain/drafts';
import type { TurnCommitResult } from '../../services/storage/saveRepository';

/** Per invocation. A saved draft can survive a later failure or cancellation. */
export interface GenerationReceipt {
  signal: AbortSignal;
  saved?: TurnDraft;
  committed?: TurnCommitResult;
  failure?: string;
}
