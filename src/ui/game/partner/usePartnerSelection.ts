import { useLayoutEffect, useRef, useState } from 'react';
import { DataError } from '../../../domain/common';
import type { PartnerRef } from '../../../domain/pureLove/schema';
import { awaitingPlayerAction } from '../../../domain/turnCommit';
import type { SaveRepository } from '../../../services/storage/saveRepository';
import type { NpcManagementResult } from '../npcManagement';

export type PartnerSelectionControls = ReturnType<typeof usePartnerSelection>;

export function usePartnerSelection(repository: SaveRepository, basis: NpcManagementResult,
  busy: boolean, onChanged: (result: NpcManagementResult) => void) {
  const { state, draft, instance } = basis;
  const owner = JSON.stringify([state.saveId, state.createdAt, instance]);
  const live = useRef<string | undefined>(undefined);
  const lock = useRef(false);
  const [pending, setPending] = useState(false);
  useLayoutEffect(() => {
    live.current = owner;
    return () => { live.current = undefined; };
  }, [owner]);

  // Mirror setManualPartner's round boundary. The repository still checks the
  // original instance, draft fingerprint and identities under the save lock.
  const blocked = busy || !state.turnNumber || (draft && (!awaitingPlayerAction(state, draft) || draft.storyPartial))
    ? '请在回合结算后、下一次行动开始前修改伴侣档案。' : undefined;
  async function change(target: PartnerRef | null) {
    if (blocked || lock.current) return blocked;
    lock.current = true;
    setPending(true);
    try {
      const result = await repository.setManualPartner(basis, target);
      if (live.current === owner) onChanged(result);
    } catch (error) {
      if (error instanceof DataError) {
        if (error.code === 'REVISION_CONFLICT' || error.code === 'DRAFT_CONFLICT')
          return '存档或草稿已变化，本次修改未保存。请重新读档后再选择。';
        return error.message;
      }
      return '伴侣档案未保存，请检查浏览器存储后重试。';
    } finally {
      setPending(false);
      lock.current = false;
    }
  }

  return { change, pending, blocked, owner };
}
