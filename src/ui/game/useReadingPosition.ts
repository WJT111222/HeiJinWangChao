import { useLayoutEffect, useRef, type RefObject } from 'react';
import { storyReadingPosition } from './storyReading';

type Anchor =
  | { edge: 'start' | 'end' }
  | { node: Text; index: number; offset: number; turn?: string; paragraph?: number };

const passages = '.story-reading .prose, .player-action-text, [data-testid=stream-narrative], .story-stream-thinking .prose';

function characterTop(text: Text, index: number) {
  const range = document.createRange();
  range.setStart(text, index);
  range.setEnd(text, index + 1);
  return range.getBoundingClientRect().top;
}

function readingTop(reader: HTMLElement) {
  return reader.getBoundingClientRect().top + parseFloat(getComputedStyle(reader).paddingTop);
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
  const paragraph = article && block.matches('.story-reading .prose')
    ? [...article.querySelectorAll('.story-reading .prose')].indexOf(block) : undefined;
  return { node, index: lo, offset: characterTop(node, lo) - top, paragraph,
    turn: paragraph !== undefined || block.matches('[data-testid=stream-narrative]') ? article?.dataset.readingTurn : undefined };
}

function restore(reader: HTMLElement, anchor: Anchor) {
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
    const { paragraph, index } = anchor.paragraph === undefined
      ? storyReadingPosition(anchor.node.data, anchor.index) : { paragraph: anchor.paragraph, index: anchor.index };
    const node = article?.querySelectorAll('.story-reading .prose')[paragraph]?.firstChild;
    if (!(node instanceof Text) || !node.length) return;
    anchor.node = node;
    anchor.paragraph = paragraph;
    anchor.index = Math.min(index, node.length - 1);
  }
  if (anchor.index >= anchor.node.length) return;
  reader.scrollTop += characterTop(anchor.node, anchor.index) - readingTop(reader) - anchor.offset;
}

export function useReadingPosition(reader: RefObject<HTMLDivElement | null>, mobile: boolean, layout: string) {
  const anchor = useRef<Anchor | undefined>(undefined);
  const adjusted = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const el = reader.current;
    if (!mobile || !el) return;
    let width = el.clientWidth, height = el.clientHeight;
    const remember = () => {
      if (el.clientWidth !== width || el.clientHeight !== height || adjusted.current === el.scrollTop) return;
      adjusted.current = undefined;
      anchor.current = locate(el);
    };
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width && el.clientHeight === height) return;
      width = el.clientWidth;
      height = el.clientHeight;
      if (anchor.current) restore(el, anchor.current);
      adjusted.current = el.scrollTop;
    });
    remember();
    el.addEventListener('scroll', remember);
    observer.observe(el);
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', remember);
      anchor.current = undefined;
      adjusted.current = undefined;
    };
  }, [reader, mobile]);
  useLayoutEffect(() => {
    const el = reader.current;
    if (!el || !mobile || !anchor.current) return;
    restore(el, anchor.current);
    adjusted.current = el.scrollTop;
  }, [reader, mobile, layout]);
  function scrollToEnd() {
    // Removing the follow button resizes the reader before the next scroll event.
    // An explicit jump takes precedence over the old history anchor.
    anchor.current = { edge: 'end' };
    if (reader.current) reader.current.scrollTop = reader.current.scrollHeight;
  }
  return { adjusted, scrollToEnd };
}
