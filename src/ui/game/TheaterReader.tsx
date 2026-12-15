import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { OpenTheater } from '../../services/storage/theaters';
import { parseStoryReading } from './storyReading';

/** 只在浏览器记住这篇作品的阅读位置，不写入作品或存档。 */
function positionKey({ owner, record }: OpenTheater) {
  return 'heijin.theater.reading.' + JSON.stringify([owner.saveId, owner.instance ?? owner.createdAt, record.id]);
}

export function clearTheaterPosition(item: OpenTheater) {
  try { localStorage.removeItem(positionKey(item)); } catch { /* 本地偏好不可用不影响阅读。 */ }
}

function position(key: string, length: number) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (saved?.length === length && Number.isInteger(saved.page) && Number.isFinite(saved.offset)) {
      return { page: Number(saved.page), offset: Number(saved.offset) };
    }
  } catch { /* 从头开始阅读。 */ }
}

/** 沿用主线台词排版，正文只在显示时分段。 */
const TheaterProse = memo(function TheaterProse({ text, protagonist }: { text: string; protagonist: string }) {
  return <div className="story-reading">
    {parseStoryReading(text, protagonist).map((block, index) => block.kind === 'dialogue' ? (
      <div className={`story-dialogue${block.isProtagonist ? ' story-dialogue-hero' : ''}`} key={index}>
        <span className="avatar story-avatar" aria-hidden="true">{Array.from(block.speaker)[0]}</span>
        <div className="story-speech">
          <p className="story-speaker">{block.speaker}</p>
          <p className="prose story-bubble">{block.text.trim()}</p>
        </div>
      </div>
    ) : block.text.split(/\r?\n/u).map(line => line.trim()).filter(Boolean).map((line, part) =>
      <p className="prose story-narration" key={`${index}:${part}`}>{line}</p>))}
  </div>;
});

/** 流式时重用已经排版的段落，玩家回看时不移除开头、也不随增量重排整篇。 */
export function TheaterStream({ text, protagonist }: { text: string; protagonist: string }) {
  const chunks = [];
  let start = 0;
  while (start < text.length) {
    const newline = text.indexOf('\n', start + 2000);
    const end = newline === -1 ? text.length : newline + 1;
    chunks.push(<TheaterProse key={start} text={text.slice(start, end)} protagonist={protagonist} />);
    start = end;
  }
  return <article aria-label="小剧场正文" className="th-novel" data-live="">{chunks}</article>;
}

function pageStarts(text: string) {
  const starts = [0];
  let start = 0;
  while (start + 24_000 < text.length) {
    let end = start + 24_000;
    const newline = text.lastIndexOf('\n', end);
    if (newline > start + 12_000) end = newline + 1;
    else if (/^[\uDC00-\uDFFF]$/u.test(text[end])) end--;
    if (end === text.length) break;
    starts.push(end);
    start = end;
  }
  return starts;
}

// 续写可能从一段未完的长句中间开始，按原文字符定位，避免在重复段落中找错。
function additionTop(article: HTMLElement, text: string, index: number) {
  let offset = 0;
  for (const paragraph of article.querySelectorAll('.prose')) {
    const node = paragraph.firstChild;
    if (!(node instanceof Text)) continue;
    const start = text.indexOf(node.data, offset);
    if (start < 0) continue;
    offset = start + node.length;
    if (index >= offset) continue;
    const range = document.createRange();
    const at = Math.max(0, index - start);
    range.setStart(node, at);
    range.setEnd(node, at + 1);
    return range.getBoundingClientRect().top;
  }
  return article.getBoundingClientRect().top;
}

export function TheaterReader({ item, preview, startAt }: {
  item: OpenTheater; preview?: string; startAt?: number;
}) {
  const { body, background } = item.record;
  const text = preview ?? body;
  const key = positionKey(item);
  const starts = useMemo(() => pageStarts(text), [text]);
  const [initial] = useState(() => {
    if (preview !== undefined || startAt === 0) return { page: 0 };
    if (startAt !== undefined) {
      const at = startAt + (text.slice(startAt).match(/^\s*/u)?.[0].length ?? 0);
      const next = starts.findIndex(start => start > at);
      return { page: (next < 0 ? starts.length : next) - 1, at };
    }
    return position(key, text.length) ?? { page: 0 };
  });
  const [page, setPage] = useState(Math.max(0, Math.min(initial.page, starts.length - 1)));
  const part = text.slice(starts[page], starts[page + 1]);
  const article = useRef<HTMLElement>(null);
  const first = useRef(true);

  useLayoutEffect(() => {
    const paper = article.current;
    const reader = paper?.closest('.theater-scroll');
    if (!paper || !reader) return;
    const top = () => paper.getBoundingClientRect().top - reader.getBoundingClientRect().top;
    if (first.current && 'at' in initial && initial.at) {
      reader.scrollTop += additionTop(paper, part, initial.at - starts[page]) - reader.getBoundingClientRect().top - 12;
    } else if (first.current && 'offset' in initial && initial.offset !== undefined) {
      reader.scrollTop += top() - initial.offset;
    } else reader.scrollTop = 0;
    if (preview !== undefined) return;
    // 退回戏单时标题可能先于正文卸载。滚动时记下相对正文的位置，离开时才落盘。
    let offset = top();
    const track = () => { offset = top(); };
    const remember = (opening = false) => {
      try {
        if (opening || localStorage.getItem(key) !== null)
          localStorage.setItem(key, JSON.stringify({ length: text.length, page, offset }));
      } catch { /* 存储空间不足时仍可正常阅读和复制。 */ }
    };
    const leave = () => remember();
    remember(true);
    reader.addEventListener('scroll', track);
    window.addEventListener('pagehide', leave);
    return () => {
      reader.removeEventListener('scroll', track);
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [key, page, initial, part, preview, starts, text.length]);

  function goTo(target: number) { first.current = false; setPage(target); }
  return <>
    <article ref={article} aria-label="小剧场正文" className="th-novel">
      <TheaterProse text={part} protagonist={background.protagonist} />
    </article>
    {starts.length > 1 && <nav className="th-pager" aria-label="正文分页">
      <button className="th-btn ghost" disabled={page === 0} onClick={() => goTo(page - 1)}>上一段</button>
      <span className="th-dots" aria-hidden="true">{starts.length <= 12 && starts.map((start, index) => <i key={start} data-on={index === page || undefined} />)}</span>
      <span>第 {page + 1} / {starts.length} 段</span>
      <button className="th-btn ghost" disabled={page + 1 >= starts.length} onClick={() => goTo(page + 1)}>下一段</button>
    </nav>}
  </>;
}
