import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { TurnDraft } from '../../domain/drafts';
import { presetReadingPosition } from './presetPresentation';
import { storyReadingPosition } from './storyReading';

type Anchor =
  | { edge: 'start' | 'end' }
  | { node: Text; index: number; offset: number; turn?: string; paragraph?: number };

const paragraphs = '.story-reading .story-narration, .story-reading .story-bubble';
// Collapsed appendices have no on-screen position. Their prose can still be read
// and anchored while expanded, but is not a numbered narrative paragraph.
const passages = `${paragraphs}, .story-reading details[open] .prose, .player-action-text, [data-testid=stream-narrative], .story-stream-thinking .prose`;
const turnSelector = '[data-reading-turn]';

function characterTop(text: Text, index: number) {
  const range = document.createRange();
  range.setStart(text, index);
  range.setEnd(text, index + 1);
  return range.getBoundingClientRect().top;
}

function readingTop(reader: HTMLElement) {
  return reader.getBoundingClientRect().top + parseFloat(getComputedStyle(reader).paddingTop);
}

function turnReadingTop(reader: HTMLElement) {
  const style = getComputedStyle(reader);
  return reader.getBoundingClientRect().top + Math.max(parseFloat(style.paddingTop), parseFloat(style.scrollPaddingTop) || 0);
}

function turns(reader: HTMLElement) {
  return reader.querySelectorAll<HTMLElement>(turnSelector);
}

function currentTurn(reader: HTMLElement, entries: NodeListOf<HTMLElement>, selected?: string) {
  if (!entries.length) return -1;
  if (selected) {
    for (const [index, entry] of entries.entries()) if (entry.dataset.readingTurn === selected) return index;
  }
  if (reader.scrollTop > 1 && reader.scrollHeight - reader.scrollTop - reader.clientHeight <= 1) return entries.length - 1;
  const top = turnReadingTop(reader) + 1;
  let lo = 1, hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (entries[mid].getBoundingClientRect().top <= top) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

function jumpBehavior(): ScrollBehavior {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
}

// A single streamed paragraph can span hundreds of lines. Locate a character,
// not just the paragraph's top, without splitting or re-rendering the prose.
function locate(reader: HTMLElement): Anchor | undefined {
  if (reader.scrollTop <= 1) return { edge: 'start' };
  if (reader.scrollHeight - reader.scrollTop - reader.clientHeight <= 1) return { edge: 'end' };
  const top = readingTop(reader);
  const blocks = reader.querySelectorAll(passages);
  let lo = 0, hi = blocks.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (blocks[mid].getBoundingClientRect().bottom <= top) lo = mid + 1;
    else hi = mid;
  }
  const block = blocks[lo];
  const node = block?.firstChild;
  if (!(node instanceof Text) || !node.length) return;
  lo = 0;
  hi = node.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (characterTop(node, mid) < top) lo = mid + 1;
    else hi = mid;
  }
  const article = block.closest<HTMLElement>('[data-reading-turn]');
  const paragraph = article && block.matches(paragraphs)
    ? [...article.querySelectorAll(paragraphs)].indexOf(block) : undefined;
  return { node, index: lo, offset: characterTop(node, lo) - top, paragraph,
    turn: paragraph !== undefined || block.matches('[data-testid=stream-narrative]') ? article?.dataset.readingTurn : undefined };
}

function restore(reader: HTMLElement, anchor: Anchor, presetId?: string, narrative?: string) {
  if ('edge' in anchor) {
    reader.scrollTop = anchor.edge === 'end' ? reader.scrollHeight : 0;
    return;
  }
  if (!reader.contains(anchor.node)) {
    if (!anchor.turn) return;
    const article = [...reader.querySelectorAll<HTMLElement>('[data-reading-turn]')]
      .find(el => el.dataset.readingTurn === anchor.turn);
    // Convert raw stream coordinates once. From the draft onwards, retain the
    // paragraph ordinal and DOM character offset, even for identical dialogue.
    let { paragraph, index } = anchor;
    if (paragraph === undefined) {
      const projected = presetId && narrative ? presetReadingPosition(presetId, narrative, index) : undefined;
      ({ paragraph, index } = projected ?? storyReadingPosition(anchor.node.data, index));
    }
    const node = article?.querySelectorAll(paragraphs)[paragraph]?.firstChild;
    if (!(node instanceof Text) || !node.length) return;
    anchor.node = node;
    anchor.paragraph = paragraph;
    anchor.index = Math.min(index, node.length - 1);
  }
  if (anchor.index >= anchor.node.length) return;
  reader.scrollTop += characterTop(anchor.node, anchor.index) - readingTop(reader) - anchor.offset;
}

export function useReadingPosition(reader: RefObject<HTMLDivElement | null>, mobile: boolean, layout: string, draft?: TurnDraft) {
  const anchor = useRef<Anchor | undefined>(undefined);
  const adjusted = useRef<number | undefined>(undefined);
  const follow = useRef(true);
  // A chapter selection stays authoritative until the reader scrolls by hand.
  // A smooth jump may still be between chapters when the player clicks again.
  const selection = useRef<string | undefined>(undefined);
  const returningToEnd = useRef(false);
  const [availability, setAvailability] = useState<'empty' | 'first' | 'later'>('empty');

  function updateAvailability(el: HTMLElement) {
    const index = currentTurn(el, turns(el), selection.current);
    setAvailability(index < 0 ? 'empty' : index === 0 ? 'first' : 'later');
  }

  function moveToTurn(el: HTMLElement, entry: HTMLElement, behavior: ScrollBehavior) {
    const offset = entry.getBoundingClientRect().top - turnReadingTop(el);
    const end = el.querySelector<HTMLElement>('.story-scroll-end');
    // A short final chapter still needs enough scroll range to align its start.
    if (end) {
      const padding = parseFloat(getComputedStyle(el).paddingBottom);
      const space = el.getBoundingClientRect().bottom - end.getBoundingClientRect().top + offset - padding;
      el.style.setProperty('--story-jump-space', `${Math.max(0, Math.ceil(space))}px`);
    }
    el.scrollTo({ top: el.scrollTop + entry.getBoundingClientRect().top - turnReadingTop(el), behavior });
  }

  function navigate(direction: 'previous' | 'latest') {
    const el = reader.current;
    if (!el) return;
    const entries = turns(el);
    const index = direction === 'latest' ? entries.length - 1 : currentTurn(el, entries, selection.current) - 1;
    const target = entries[index];
    if (!target) return;
    selection.current = target.dataset.readingTurn;
    returningToEnd.current = false;
    follow.current = false;
    anchor.current = undefined;
    moveToTurn(el, target, jumpBehavior());
    updateAvailability(el);
  }

  function manualScroll() {
    const el = reader.current;
    if (!el || (!selection.current && !returningToEnd.current)) return;
    selection.current = undefined;
    returningToEnd.current = false;
    adjusted.current = undefined;
    el.style.removeProperty('--story-jump-space');
    updateAvailability(el);
  }

  function onScroll(el: HTMLElement) {
    updateAvailability(el);
    if (selection.current || adjusted.current === el.scrollTop) return;
    const remaining = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (returningToEnd.current && remaining > 1) return;
    returningToEnd.current = false;
    follow.current = remaining < 64;
  }

  function restoreSelection(el: HTMLElement) {
    if (!selection.current) return false;
    const entry = el.querySelector<HTMLElement>(`[data-reading-turn="${CSS.escape(selection.current)}"]`);
    if (entry) {
      moveToTurn(el, entry, 'instant');
      return true;
    }
    manualScroll();
    return false;
  }

  useLayoutEffect(() => {
    const el = reader.current;
    if (!el) return;
    let width = el.clientWidth, height = el.clientHeight;
    const remember = () => {
      if (!mobile || selection.current || returningToEnd.current ||
        el.clientWidth !== width || el.clientHeight !== height || adjusted.current === el.scrollTop) return;
      adjusted.current = undefined;
      anchor.current = locate(el);
    };
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width && el.clientHeight === height) return;
      width = el.clientWidth;
      height = el.clientHeight;
      if (restoreSelection(el)) adjusted.current = el.scrollTop;
      else if (mobile && anchor.current) {
        restore(el, anchor.current);
        adjusted.current = el.scrollTop;
      }
      updateAvailability(el);
    });
    remember();
    if (mobile) el.addEventListener('scroll', remember);
    observer.observe(el);
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', remember);
      anchor.current = undefined;
      adjusted.current = undefined;
    };
  }, [reader, mobile]);
  const presetId = draft?.storyWriting?.source === 'preset' ? draft.storyWriting.id : undefined;
  const narrative = presetId ? draft?.story?.narrative : undefined;
  const turnId = presetId ? draft?.turnId : undefined;
  useLayoutEffect(() => {
    const el = reader.current;
    const current = anchor.current;
    if (!el) return;
    if (restoreSelection(el)) adjusted.current = el.scrollTop;
    else if (mobile && current) {
      restore(el, current, 'turn' in current && current.turn === turnId ? presetId : undefined, narrative);
      adjusted.current = el.scrollTop;
    }
    updateAvailability(el);
  }, [reader, mobile, layout, turnId, presetId, narrative]);
  function scrollToEnd() {
    const el = reader.current;
    if (!el) return;
    manualScroll();
    follow.current = true;
    anchor.current = { edge: 'end' };
    returningToEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight > 1;
    el.scrollTo({ top: el.scrollHeight, behavior: jumpBehavior() });
  }
  return { follow, onScroll, navigate, manualScroll, scrollToEnd, hasTurns: availability !== 'empty', hasPrevious: availability === 'later' };
}
