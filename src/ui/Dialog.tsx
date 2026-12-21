import { useEffect, useId, useRef, useLayoutEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useDesktopFeedback } from './Feedback';
import type { FeedbackLevel } from './Feedback';
import './feedback.css';
import { DialogHeading } from './DialogHeading';
import { ArchiveHeader } from './ArchiveHeader';
import { useSheetGesture } from './useSheetGesture';
import './mobile-sheet.css';
import './mobile-feedback.css';
import './paper-dialog.css';
import type { ArchiveHeading } from './ArchiveHeader';

// One body lock for all native modal instances, including viewport transitions.
const modalLocks=new Set<HTMLDialogElement>();
let bodyOverflow='';
function lockBody(dialog:HTMLDialogElement){if(!modalLocks.size)bodyOverflow=document.body.style.overflow;modalLocks.add(dialog);document.body.style.overflow='hidden';}
function unlockBody(dialog:HTMLDialogElement){modalLocks.delete(dialog);if(!modalLocks.size)document.body.style.overflow=bodyOverflow;}

export function Dialog({
  title,
  onClose,
  children,
  small = false,
  className = '',
  closeLabel = '关闭资料界面',
  feedback,
  seal,
  eyebrow,
  subtitle,
  badge,
  headerAction,
  tone = 'ink',
  paperPalette = false,
  nonmodal=false,archiveHeading,returnFocus,mobileVariant,sheetFull=false,sheetExpandable=false,footer,beforeBody,closeDisabled=false,fitVisualViewport=false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  small?: boolean;
  className?: string;
  closeLabel?: string;
  feedback?: FeedbackLevel;
  seal?: string;
  eyebrow?: string;
  subtitle?: ReactNode;
  badge?: ReactNode;
  headerAction?: ReactNode;
  tone?: 'ink' | 'paper' | 'system' | 'document';
  paperPalette?: boolean;
  nonmodal?:boolean;archiveHeading?:ArchiveHeading;returnFocus?:()=>HTMLElement|null;
  mobileVariant?:'sheet'|'actions'|'confirm'|'select';sheetFull?:boolean;sheetExpandable?:boolean;footer?:ReactNode;beforeBody?:ReactNode;closeDisabled?:boolean;
  fitVisualViewport?: boolean;
}) {
  const desktop = useDesktopFeedback();
  const sheet = !desktop && !nonmodal && Boolean(mobileVariant);
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const close = useRef(onClose),restore=useRef<HTMLElement|null>(null);
  const initialOpener=useRef<HTMLElement|null>(null),previousMode=useRef<boolean|undefined>(undefined);
  const focusReturn=useRef(returnFocus);focusReturn.current=returnFocus;
  const [expanded, setExpanded] = useState(false);
  const scrollRestore = useRef<{ top: number; atBottom: boolean } | undefined>(undefined);
  const expansion = useRef<{ expanded: boolean; setExpanded: (value: boolean) => void } | undefined>(undefined);
  const resizeSheet = (value: boolean) => {
    if (value === expanded) return;
    const body = ref.current?.querySelector<HTMLElement>('.modal-body');
    if (body) scrollRestore.current = { top: body.scrollTop, atBottom: body.scrollHeight - body.clientHeight - body.scrollTop < 2 };
    setExpanded(value);
  };
  expansion.current = sheet && sheetExpandable ? { expanded, setExpanded: resizeSheet } : undefined;
  useLayoutEffect(() => {
    const saved = scrollRestore.current, body = ref.current?.querySelector<HTMLElement>('.modal-body');
    if (saved && body) body.scrollTop = saved.atBottom ? body.scrollHeight : saved.top;
    scrollRestore.current = undefined;
  }, [expanded]);
  useSheetGesture(ref,sheet,close,expansion);
  useLayoutEffect(() => {
    const viewport = window.visualViewport, dialog = ref.current;
    if (!fitVisualViewport || !sheet || !viewport || !dialog) return;
    const clear = () => {
      dialog.style.removeProperty('--game-viewport-height');
      dialog.style.removeProperty('--game-viewport-top');
    };
    const update = () => {
      if (viewport.scale !== 1) { clear(); return; }
      dialog.style.setProperty('--game-viewport-height', `${viewport.height}px`);
      dialog.style.setProperty('--game-viewport-top', `${viewport.offsetTop}px`);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      clear();
    };
  }, [fitVisualViewport, sheet]);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const dialog = ref.current!;
    if(!initialOpener.current)initialOpener.current=document.activeElement as HTMLElement|null;
    const opener=initialOpener.current;
    const transitioning=previousMode.current!==undefined&&previousMode.current!==nonmodal;previousMode.current=nonmodal;
    const focused=document.activeElement as HTMLElement|null;
    const covering=[...document.querySelectorAll<HTMLDialogElement>('dialog:modal')];
    // A sheet layout change also reopens a modal. Its own confirmation may
    // already be open if Back arrived before the parent's media query update.
    const above=transitioning?covering:covering.filter(modal=>dialog.contains(modal));
    // A pre-existing confirmation stays above settings across either viewport transition.
    above.sort((a,b)=>Number(a.contains(focused))-Number(b.contains(focused)));
    const body=dialog.querySelector<HTMLElement>('.modal-body,.ar-body'),scroll=body?.scrollTop??0;
    if(nonmodal)dialog.show();else{lockBody(dialog);dialog.showModal();}
    if(restore.current?.isConnected&&dialog.contains(restore.current))restore.current.focus({preventScroll:true});
    else if(nonmodal||sheet)dialog.focus({preventScroll:true});
    for(const modal of above){modal.close();modal.showModal();}
    if((nonmodal?covering:above).some(modal=>modal.contains(focused)))focused?.focus({preventScroll:true});
    if(body)body.scrollTop=scroll;
    const escape=(event:KeyboardEvent)=>{
      if(!nonmodal||event.key!=='Escape'||event.defaultPrevented||document.querySelector('dialog:modal'))return;
      event.preventDefault();close.current();
    };
    if(nonmodal)document.addEventListener('keydown',escape);
    return () => {
      const active=document.activeElement as HTMLElement|null;
      const overlay=active?.closest('dialog:modal');
      const keepOverlayFocus=Boolean(overlay&&overlay!==dialog);
      restore.current=dialog.contains(active)?active:null;
      dialog.close();
      if(!nonmodal)unlockBody(dialog);
      if(keepOverlayFocus)active?.focus({preventScroll:true});
      else if(!nonmodal||document.activeElement===document.body||dialog.contains(document.activeElement))
        (nonmodal||sheet?focusReturn.current?.()??opener:opener)?.focus({preventScroll:true});
      document.removeEventListener('keydown',escape);
    };
  }, [nonmodal,sheet]);
  return (
    <dialog
      ref={ref}
      className={`${nonmodal?'archive':small ? 'modal modal-small' : 'modal'} ${className} ${feedback ? `feedback-dialog l-${feedback}` : ''} ${sheet?`mobile-sheet${sheetFull?' sheet-full':''}${sheetExpandable?` sheet-expandable${expanded?' sheet-expanded':''}`:''}${mobileVariant==='actions'?' mobile-actions':''}${mobileVariant==='confirm'?' mobile-confirm':''}${mobileVariant==='select'?' mobile-select-sheet':''}`:''}`.trim()}
      aria-labelledby={titleId}
      aria-modal={nonmodal?false:sheet?true:undefined}
      tabIndex={nonmodal||sheet?-1:undefined}
      data-tone={tone}
      data-paper-palette={tone === 'paper' && paperPalette ? '' : undefined}
      onKeyDown={(event) => {
        if (nonmodal || event.key !== 'Tab' || (!desktop && (event.target as Element).closest('dialog') !== event.currentTarget)) return;
        const controls = [
          ...event.currentTarget.querySelectorAll<HTMLElement>(
            'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],summary,[tabindex]:not([tabindex="-1"])',
          ),
        ].filter((element) => element.getClientRects().length > 0 && (!sheet || element.tabIndex >= 0));
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (sheet && document.activeElement === event.currentTarget) {
          event.preventDefault();(event.shiftKey?last:first)?.focus();
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
      onCancel={(event) => {
        // React bubbles cancel from nested native dialogs. Only its owner closes.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        close.current();
      }}
    >
      {sheet && mobileVariant!=='actions' && <div className="mobile-sheet-grab" aria-hidden="true"><i/></div>}
      {archiveHeading ? <ArchiveHeader {...archiveHeading} titleId={titleId} onClose={onClose} closeLabel={closeLabel}/> :
        <DialogHeading className="modal-heading" titleId={titleId} title={title} seal={seal ?? '档'}
          eyebrow={eyebrow ?? (feedback === 'warn' ? 'CONFIRMATION' : tone === 'paper' ? 'EDITOR' : 'HEIJIN / ARCHIVE')} subtitle={subtitle}>
        {desktop && badge}
        {headerAction}
        {sheet && sheetExpandable && <button type="button" className="mobile-sheet-size-toggle" aria-expanded={expanded}
          aria-controls={`${titleId}-body`} aria-label={expanded ? '收起面板' : '展开面板'} onClick={() => resizeSheet(!expanded)}>
          {expanded ? '收起' : '展开'}
        </button>}
        <button type="button" onClick={onClose} disabled={closeDisabled||undefined} className="dialog-close" aria-label={closeLabel}>
          关闭 <span aria-hidden="true">×</span>
        </button>
      </DialogHeading>}
      {sheet&&badge&&<div className="mobile-sheet-badge">{badge}</div>}
      {beforeBody}
      <div id={sheet && sheetExpandable ? `${titleId}-body` : undefined} className={nonmodal?"ar-body":"modal-body"}>{children}</div>
      {sheet&&footer&&<footer className="mobile-sheet-footer">{footer}</footer>}
    </dialog>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}
export function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="detail">
      <dt>{label}</dt>
      <dd>
        {children === '' || children === undefined || children === null ? '未填写' : children}
      </dd>
    </div>
  );
}
