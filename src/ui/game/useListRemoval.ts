import { useRef, useState } from 'react';
import { DataError } from '../../domain/common';
import { canRemoveListEntry, listRemovalBusyMessage, type ListRemoval } from '../../domain/listRemoval';
import { npcRemovalReason } from '../../domain/npc/removal';
import { locationRemovalReason } from '../../domain/locationRemoval';
import type { SaveRepository } from '../../services/storage/saveRepository';
import type { NpcManagementResult } from './npcManagement';

type Target = ListRemoval & { name: string };
export type ListRemovalControls = {
  blocked?: string;
  npcProtection: (id: string) => string | undefined;
  locationProtection: (id: string) => string | undefined;
  request: (target: Target, opener: HTMLButtonElement, onRemoved?: () => void) => void;
};

export function useListRemoval(repository: SaveRepository, view: NpcManagementResult,
  busy: boolean, onChanged: (next: NpcManagementResult, target?: ListRemoval) => void) {
  const [selection, select] = useState<{ target: Target; basis: NpcManagementResult; opener: HTMLButtonElement; onRemoved?: () => void }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const blocked = busy || !canRemoveListEntry(view.state, view.draft) ? listRemovalBusyMessage : undefined;

  function request(target: Target, opener: HTMLButtonElement, onRemoved?: () => void) {
    if (blocked || lock.current) return;
    select({ target, basis: view, opener, onRemoved });
    setError('');
  }

  function cancel() {
    if (!lock.current) select(undefined);
  }

  async function confirm() {
    if (!selection || blocked || error || lock.current) return;
    lock.current = true;
    setPending(true);
    const { id, kind } = selection.target;
    try {
      onChanged(await repository.removeListEntry(selection.basis, { id, kind }), { id, kind });
      select(undefined);
      selection.onRemoved?.();
    } catch (cause) {
      const conflict = cause instanceof DataError && ['REVISION_CONFLICT', 'DRAFT_CONFLICT'].includes(cause.code);
      if (conflict) {
        try { onChanged(await repository.loadGame(view.state.saveId)); }
        catch { /* Keep the current view if the latest save cannot be read. */ }
      }
      setError(cause instanceof DataError ? cause.message : '删除未保存，请检查浏览器存储后重试。');
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return { controls: { blocked: pending ? '正在保存' : blocked,
    npcProtection: (id: string) => npcRemovalReason(view.state, id, view.draft),
    locationProtection: (id: string) => locationRemovalReason(view.state, id), request },
    selection, pending, error, cancel, confirm };
}
