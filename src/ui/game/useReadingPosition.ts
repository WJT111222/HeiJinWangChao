import { useLayoutEffect, useRef, type RefObject } from 'react';

type Anchor =
  | { edge: 'start' | 'end' }
  | { node: Text; index: number; offset: number; excerpt: string; turn: string | undefined };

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
  return { node, index: lo, offset: characterTop(node, lo) - top, excerpt: node.data.slice(lo, lo + 28).split('\n')[0],
    turn: block.closest<HTMLElement>('[data-reading-turn]')?.dataset.readingTurn };
}

function restore(reader: HTMLElement, anchor: Anchor) {
  if ('edge' in anchor) {
    reader.scrollTop = anchor.edge === 'end' ? reader.scrollHeight : 0;
    return;
  }
  let { node, index } = anchor;
  // Streaming, saved draft and committed history have different DOM trees.
  if (!reader.contains(node) || index >= node.length) {
    if (!anchor.turn || !anchor.excerpt) return;
    const article = [...reader.querySelectorAll<HTMLElement>('[data-reading-turn]')]
      .find(el => el.dataset.readingTurn === anchor.turn);
    const match = [...article?.querySelectorAll(passages) ?? []].find(p => p.textContent?.includes(anchor.excerpt));
    if (!(match?.firstChild instanceof Text)) return;
    node = match.firstChild;
    index = node.data.indexOf(anchor.excerpt);
    if (index < 0) return;
  }
  reader.scrollTop += characterTop(node, index) - readingTop(reader) - anchor.offset;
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
