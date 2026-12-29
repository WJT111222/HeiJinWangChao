import type { TurnDraft } from '../domain/drafts';
import type { GameState } from '../domain/state';
import { completeTurnDraft, settlementDraft } from '../domain/turnCommit';
import type { AiStage } from '../services/ai/configuration';
import { requireOpeningSettlement } from '../services/validation/turnCommit';
import type { TurnOutcome } from './turnCoordinator';

// 最后一次重读后只组装候选。正式提交由 automaticTurn 在释放整轮锁后发起。
export function assembleTurnOutcome(finalState: GameState, draft: TurnDraft): TurnOutcome {
  const complete = completeTurnDraft(draft);
  if (complete && finalState.openingTimePending) requireOpeningSettlement(finalState, settlementDraft(draft));
  const skipped: AiStage[] = [];
  if (draft.stageStatus.entities === 'skipped') skipped.push('entities');
  if (draft.stageStatus.variables === 'skipped') skipped.push('variables');
  if (draft.stageStatus.world === 'skipped') skipped.push('world');
  return {
    draft,
    skipped,
    status: complete ? 'complete' : draft.world?.validation === 'preview' ? 'preview' : 'skipped',
  };
}
