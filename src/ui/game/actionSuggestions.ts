import type { GameState } from '../../domain/state';

/** A display projection only: choosing a suggestion never authorizes a request. */
export function actionSuggestions(state: Pick<GameState, 'journal' | 'turnNumber'>, story?: GameState['journal'][number]['story']) {
  const current = story?.actionOptions;
  if (current) {
    return current.length ? { options: current.slice(0, 5), previous: false, label: '当前正文建议（本回合尚未结算）' } : undefined;
  }
  const previous = state.journal.at(-1)?.story.actionOptions;
  if (previous?.length) {
    return { options: previous.slice(0, 5), previous: true, label: `上一已结算回合建议 · 第${state.turnNumber}回合` };
  }
}
