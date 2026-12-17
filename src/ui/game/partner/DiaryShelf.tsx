import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { diaryPage, type DiaryPage, type DiaryQuery } from '../../../domain/pureLove/diaryPage';
import type { GameState } from '../../../domain/state';
import { watchDiaries } from '../../../workflows/partnerDiary';
import { dateTime } from '../../panels/playerView';
import { readingStyle } from '../../settings/ReadingPreferences';
import type { Settings } from '../../settings/model';
import { DiaryControls, type DiarySource, type DiaryStatus } from '../DiaryControls';
import './diary.css';

const scrollHost = '.mobile-archive .modal-body, .archive .partner-content, .history-reading';
type Album = { state: GameState; display: Settings['display']; segmentId?: string };

// A saved snapshot is read-only. It must never query or consume jobs from the live timeline.
export function DiaryList({ state, display, segmentId }: Album) {
  const [query, setQuery] = useState<DiaryQuery>({ segmentId });
  return <Book {...{ state, display, segmentId, query, setQuery }} book={diaryPage(state, { ...query, segmentId: segmentId ?? query.segmentId })} />;
}

export function DiaryShelf({ diary, segmentId }: { diary: DiarySource; segmentId?: string }) {
  const { saveId, createdAt } = diary.state;
  return <LiveBook key={JSON.stringify([saveId, createdAt, diary.instance, segmentId])}
    diary={diary} segmentId={segmentId} />;
}

function LiveBook({ diary, segmentId }: { diary: DiarySource; segmentId?: string }) {
  const { state, settings, store, instance } = diary;
  const { saveId, createdAt, revision, npcManagementRevision } = state;
  const [query, setQuery] = useState<DiaryQuery>({ segmentId });
  const [status, setStatus] = useState<DiaryStatus | null>();
  useEffect(() => {
    let generation = 0;
    const refresh = () => {
      const ticket = ++generation;
      void store.status({ saveId, createdAt, revision, npcManagementRevision }, instance, query).then(value => {
        if (ticket === generation) setStatus(value);
      }, () => { if (ticket === generation) setStatus(null); });
    };
    refresh();
    const unsubscribe = watchDiaries(refresh);
    return () => { generation++; unsubscribe(); };
  }, [store, saveId, createdAt, revision, npcManagementRevision, instance, query]);

  if (status === null) return <p role="alert">日记暂时不可用，请检查本地存储并重新打开存档。</p>;
  if (!status) return <p role="status">正在读取日记…</p>;
  // Keep the open article mounted across ordinary turns. Until the refreshed jobs arrive,
  // show only entries retained by the newly committed state, without any stale controls.
  const current = status.revision === revision && status.npcManagementRevision === npcManagementRevision;
  return <Book {...{ state, segmentId, query, setQuery }} display={settings.display}
    book={current ? status.book : diaryPage(state, query)}>
    {current && <DiaryControls diary={diary} status={status} segmentId={query.segmentId} onAutomatic={automatic => {
      setStatus(current => current && { ...current, automatic });
    }} />}
  </Book>;
}

function author(state: GameState, segmentId: string) {
  const segment = state.pureLove!.segments[segmentId];
  const name = state.npc[segment.npcId].name;
  if (segment.status !== 'ended') return name;
  return name + ' · ' + dateTime(segment.history[0].at) + ' 起';
}

function Book({ state, display, segmentId, query, setQuery, book, children }: Album & {
  query: DiaryQuery; setQuery: (query: DiaryQuery) => void; book: DiaryPage; children?: ReactNode;
}) {
  const { reading, rows, page, pages } = book;
  const root = useRef<HTMLElement>(null);
  const previous = useRef<{ top: number; id: string }>(null);
  const segments = Object.values(state.pureLove!.segments).sort((a, b) =>
    Date.parse(b.history[0].at) - Date.parse(a.history[0].at));
  function viewport() {
    return root.current?.closest<HTMLElement>(scrollHost);
  }
  useLayoutEffect(() => {
    const pane = viewport(), saved = previous.current;
    if (pane && !reading && saved) {
      pane.scrollTop = saved.top;
      const buttons = root.current?.querySelectorAll<HTMLButtonElement>('.diary-row') ?? [];
      const opener = Array.from(buttons).find(button => button.value === saved.id);
      opener?.focus({ preventScroll: true });
      const bounds = opener?.getBoundingClientRect(), frame = pane.getBoundingClientRect();
      if (bounds && (bounds.bottom <= frame.top || bounds.top >= frame.bottom))
        opener?.scrollIntoView({ block: 'nearest' });
      previous.current = null;
    }
  }, [reading]);
  const select = (selectedId?: string) => setQuery({ ...query, selectedId });
  function browse(next: DiaryQuery) {
    setQuery({ ...next, anchorId: undefined });
    const pane = viewport();
    if (pane) pane.scrollTop = 0;
  }
  return <section ref={root} className="diary-book" aria-label={reading ? '阅读日记' : '日记目录'}>
    {reading ? <Reader key={reading.id} entry={reading} byline={author(state, reading.segmentId)}
      display={display} select={select} /> : <>
      {children}
      <div className="diary-index">
        <h3>日记目录 <small>共 {book.count} 篇</small></h3>
        {!segmentId && segments.length > 1 && <select aria-label="筛选日记档案" value={query.segmentId ?? ''}
          onChange={event => browse({ oldestFirst: query.oldestFirst, segmentId: event.target.value || undefined })}>
          <option value="">全部档案</option>
          {segments.map(row => <option key={row.id} value={row.id}>
            {author(state, row.id)}{row.status !== 'ended' && ' · 当前'}
          </option>)}
        </select>}
        {book.count > 1 && <button onClick={() => browse({ ...query, oldestFirst: !query.oldestFirst, page: 0 })}>
          {query.oldestFirst ? '最早在前 ↑' : '最新在前 ↓'}
        </button>}
      </div>
      {rows.map(row => <button className="diary-row" key={row.id} value={row.id} onClick={() => {
        previous.current = { top: viewport()?.scrollTop ?? 0, id: row.id };
        setQuery({ ...query, selectedId: row.id, anchorId: row.id });
      }}>
        <time dateTime={row.at}>{dateTime(row.at)}</time>
        <span className="diary-author">{author(state, row.segmentId)}</span>
        <span className="diary-opening">{row.preview}</span>
      </button>)}
      {!book.count && <p className="diary-empty">暂无日记</p>}
      {pages > 1 && <nav className="diary-pager" aria-label="日记分页">
        <button disabled={page === 0} onClick={() => browse({ ...query, page: page - 1 })}>上一页</button>
        <span>{page + 1} / {pages}</span>
        <button disabled={page + 1 >= pages} onClick={() => browse({ ...query, page: page + 1 })}>下一页</button>
      </nav>}
    </>}
  </section>;
}

function Reader({ entry, byline, display, select }: {
  entry: NonNullable<DiaryPage['reading']>; byline: string; display: Settings['display']; select: (id?: string) => void;
}) {
  const back = useRef<HTMLButtonElement>(null);
  const [feedback, setFeedback] = useState('');
  useLayoutEffect(() => {
    const pane = back.current?.closest<HTMLElement>(scrollHost);
    if (pane) pane.scrollTop = 0;
    back.current?.focus({ preventScroll: true });
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(entry.body);
      setFeedback('已复制全文。');
    } catch { setFeedback('复制失败，可以选中正文复制。'); }
  }
  return <div className="diary-reader" {...readingStyle(display)} onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); select(); }
  }}>
    <div className="diary-nav">
      <button ref={back} onClick={() => select()}>返回日记目录</button>
      <button onClick={() => void copy()}>复制全文</button>
    </div>
    {feedback && <p role="status">{feedback}</p>}
    <header>
      <h3><time dateTime={entry.at}>{dateTime(entry.at)}</time></h3>
      <p>{byline}</p>
    </header>
    <article aria-label="日记原文" tabIndex={0}>{entry.body}</article>
    <nav className="diary-pager" aria-label="翻阅日记">
      <button disabled={!entry.older} onClick={() => select(entry.older)}>上一篇</button>
      <button disabled={!entry.newer} onClick={() => select(entry.newer)}>下一篇</button>
    </nav>
  </div>;
}
