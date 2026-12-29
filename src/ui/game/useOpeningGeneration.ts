import { useEffect } from 'react';
import type { TurnDraft } from '../../domain/drafts';
import type { GameState } from '../../domain/state';
import type { OpeningStart } from './openingStart';

export function useOpeningGeneration(
  openingStart: OpeningStart | undefined,
  state: GameState,
  draft: TurnDraft | undefined,
  generate: (expected?: TurnDraft) => Promise<string | undefined>,
) {
  // 延后一微任务，让 StrictMode 的首次 effect 清理先完成。单次授权只由 openingStart 消费。
  useEffect(() => {
    if (!openingStart) return;
    let disposed = false;
    queueMicrotask(() => {
      if (disposed) return;
      if (window.location.hash !== `#game/${state.saveId}`) { openingStart.revoke(); return; }
      if (openingStart.claim(state, draft)) void generate(draft);
    });
    return () => { disposed = true; };
  }, [openingStart, state, draft, generate]);
}
