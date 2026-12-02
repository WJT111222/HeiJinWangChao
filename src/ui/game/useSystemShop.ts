import { useLayoutEffect, useRef, useState } from 'react';
import { DataError } from '../../domain/common';
import type { GameState } from '../../domain/state';
import type { TurnDraft } from '../../domain/drafts';
import { readAiConfig } from '../../services/ai/configuration';
import { CredentialVault } from '../../services/ai/credentials';
import { AiError } from '../../services/ai/errors';
import type { SaveRepository } from '../../services/storage/saveRepository';
import { StageGuard } from '../../workflows/stageGuard';
import { convertSystemAttention, redeemSystemShop, refreshSystemShop, systemShopFailureResponse } from '../../workflows/systemShop';
import type { Settings } from '../settings/model';
import type { RuntimeLogReporter } from './runtimeLog';

type Operation = { kind: 'refresh' } | { kind: 'convert' } | { kind: 'redeem'; productId: string };
type ShopFeedback = { message: string; error?: boolean; raw?: { responseId?: string } };

export function useSystemShop(
  repository: SaveRepository, state: GameState, draft: TurnDraft | undefined, instance: string | null,
  settings: Settings, onSaved: (game: Awaited<ReturnType<SaveRepository['loadGame']>>) => void,
  report: RuntimeLogReporter,
) {
  const guardRef = useRef<StageGuard | null>(null);
  const [operation, setOperation] = useState<Operation>();
  const [feedback, setFeedback] = useState<ShopFeedback>();
  useLayoutEffect(() => {
    setOperation(undefined);
    setFeedback(undefined);
    return () => {
      guardRef.current?.dispose();
      guardRef.current = null;
    };
  }, [repository, state.saveId, instance]);

  async function run(next: Operation) {
    if (!state.system || guardRef.current) return;
    const guard = new StageGuard();
    guardRef.current = guard;
    setOperation(next);
    setFeedback(undefined);
    try {
      const view = { state, draft, instance };
      const saved = next.kind === 'convert'
        ? await convertSystemAttention(repository, guard, view)
        : await runShop(next, view, guard);
      if (guardRef.current !== guard || (saved.instance ?? null) !== instance) return;
      onSaved(saved);
      setFeedback({ message: next.kind === 'refresh' ? '商品已刷新。'
        : next.kind === 'convert' ? '关注度已换成积分。' : '兑换成功，奖励已发放。' });
    } catch (failure) {
      if (guardRef.current !== guard) return;
      const refreshing = next.kind === 'refresh';
      if (refreshing) report('system-shop-refresh', 'failed', failure);
      const reason = failure instanceof AiError || failure instanceof DataError ? failure.message : '请检查模型配置或本机存储后重试。';
      setFeedback({ error: true, message: (refreshing ? '刷新失败。' : '兑换失败。') + reason,
        ...(refreshing ? { raw: { responseId: systemShopFailureResponse(failure) } } : {}) });
      if (failure instanceof DataError && ['REVISION_CONFLICT', 'DRAFT_CONFLICT'].includes(failure.code)) {
        const current = await repository.loadGame(state.saveId).catch(() => undefined);
        if (guardRef.current === guard && current) onSaved(current);
      }
    } finally {
      if (guardRef.current === guard) {
        guardRef.current = null;
        setOperation(undefined);
      }
    }
  }
  function runShop(next: { kind: 'refresh' } | { kind: 'redeem'; productId: string }, view: { state: GameState; draft?: TurnDraft; instance: string | null }, guard: StageGuard) {
    const input = { ...view, settings, config: readAiConfig(localStorage), vault: new CredentialVault(sessionStorage, localStorage) };
    return next.kind === 'refresh' ? refreshSystemShop(repository, guard, input)
      : redeemSystemShop(repository, guard, input, next.productId);
  }
  return { operation, feedback, refresh: () => run({ kind: 'refresh' }), redeem: (productId: string) => run({ kind: 'redeem', productId }),
    convertAttention: () => run({ kind: 'convert' }) };
}
