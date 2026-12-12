import { useId, useLayoutEffect, useRef, useState } from 'react';
import { importantContactRemovalMessage, isImportantContact } from '../../domain/npc/contacts';
import { pendingContactRemovalReason } from '../../domain/listRemoval';
import type { PhoneOperation } from '../../domain/phoneChat';
import type { GameState } from '../../domain/state';
import type { ListRemovalControls } from '../game/useListRemoval';
import { ListRemovalButton } from '../ListRemoval';

export function PhoneContactMenu({ state, pending, removal, id, name, onViewProfile, onRemoved }: {
  state: GameState;
  pending: PhoneOperation[];
  removal: ListRemovalControls;
  id: string;
  name: string;
  onViewProfile: () => void;
  onRemoved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const viewProfile = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  useLayoutEffect(() => {
    if (!open) return;
    const close = () => {
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    };
    const outside = (event: MouseEvent) => {
      if (event.target instanceof Node && !area.current?.contains(event.target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    viewProfile.current?.focus({ preventScroll: true });
    document.addEventListener('click', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('click', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);

  return (
    <div className="ph-contact-actions" ref={area}>
      <button type="button" ref={trigger} aria-label="更多操作" aria-expanded={open}
        aria-controls={open ? menuId : undefined} onClick={() => setOpen(!open)}>
        ⋯
      </button>
      {open && (
        <div id={menuId} className="ph-contact-menu">
          <button type="button" ref={viewProfile} onClick={() => { setOpen(false); onViewProfile(); }}>
            查看人物档案
          </button>
          <ListRemovalButton kind="contact" id={id} name={name} label="删除联系人"
            protection={isImportantContact(state, id) ? importantContactRemovalMessage : pendingContactRemovalReason(pending, id)}
            controls={{
              ...removal,
              request: (target, opener) => {
                trigger.current?.focus({ preventScroll: true });
                removal.request(target, trigger.current ?? opener, onRemoved);
                setOpen(false);
              },
            }} />
        </div>
      )}
    </div>
  );
}
