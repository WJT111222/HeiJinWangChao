import type { GameState } from '../../domain/state';
import type { SaveRepository, TurnCommitResult } from '../../services/storage/saveRepository';
import { config as imageConfig } from '../../services/images/config';
import { afterSettlement } from '../../services/images/queue';

interface SettlementContext {
  state: GameState;
  instance?: string;
  repository: Pick<SaveRepository, 'images'>;
  onCommitted: (result: TurnCommitResult) => void;
  setUndoNotice: (message: string) => void;
  memory: { run: (automatic: boolean) => Promise<void> };
}

/** 自动和手动结算共用同一回执处理顺序。重放仍同步存档和日记提示。 */
export function runSettlementEffects(result: TurnCommitResult, context: SettlementContext) {
  const { onCommitted, setUndoNotice, memory, repository, state, instance } = context;
  onCommitted(result);
  if (result.diarySkipped) setUndoNotice('本地空间不足，回合已保存，日记未发起。清理空间后可尝试手动生成。');
  if (!result.replayed) {
    void memory.run(true);
    if (imageConfig().enabled) queueMicrotask(() => afterSettlement(repository.images, state, result.state, instance));
  }
}
