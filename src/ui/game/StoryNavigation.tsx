import { useEffect, useId, useRef, useState } from 'react';
import './story-navigation.css';

const controls = [
  { action: 'previous', label: '上一回合开头', short: '上一回合', path: 'M12 19V5m-5 5 5-5 5 5' },
  { action: 'latest', label: '最新回合开头', short: '最新回合', path: 'M5 5h14m-7 14V9m-4 4 4-4 4 4' },
  { action: 'end', label: '回到底部', short: '回到底部', path: 'M12 5v14m-5-5 5 5 5-5' },
] as const;

export function StoryNavigation({ layout, inert, hasTurns, hasPrevious, navigate, scrollToEnd }: {
  layout: 'sidebar' | 'toolbar' | 'immersive';
  inert?: boolean;
  hasTurns: boolean;
  hasPrevious: boolean;
  navigate: (direction: 'previous' | 'latest') => void;
  scrollToEnd: () => void;
}) {
  const [open, setOpen] = useState(false);
  const popup = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !popup.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  const closeAndFocus = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  const shortcuts = (
    <nav className="story-navigation" aria-label="正文快捷导航" inert={inert}
      id={layout === 'sidebar' ? undefined : id} hidden={layout !== 'sidebar' && !open}>
      {controls.map(({ action, label, short, path }) => (
        <button key={action} type="button" aria-label={label} title={label} aria-controls="story-reader"
          disabled={action === 'previous' ? !hasPrevious : !hasTurns}
          onClick={() => {
            if (action === 'end') scrollToEnd();
            else navigate(action);
            if (open) closeAndFocus();
          }}>
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
            strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d={path} />
          </svg>
          {layout !== 'sidebar' && <span>{short}</span>}
        </button>
      ))}
    </nav>
  );

  if (layout === 'sidebar') return shortcuts;
  return (
    <div ref={popup} className="story-jump" data-layout={layout} onKeyDown={event => {
      if (event.key === 'Escape' && open) {
        event.stopPropagation();
        closeAndFocus();
      }
    }}>
      <button ref={trigger} type="button" className="story-jump-trigger" aria-controls={id} aria-expanded={open}
        onClick={() => setOpen(value => !value)}>跳转</button>
      {shortcuts}
    </div>
  );
}
