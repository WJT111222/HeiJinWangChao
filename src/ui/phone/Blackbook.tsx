import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BookSource, bookRefreshScope } from '../../domain/blackbook';
import { DataError } from '../../domain/common';
import { visibleRefreshedPosts, type CachedPost, type RefreshedPost } from '../../services/storage/bookCache';
import type { PrivateChatControls } from './PrivateChatComposer';
import { PhoneGenerationStatus } from './PhoneGenerationStatus';
import { phoneDateTime } from './phoneView';

const covers = ['#634b48', '#385157', '#435845', '#554866', '#655139'];
function Avatar({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className="ph-avatar">
      {Array.from(name)[0]}
    </span>
  );
}
function cover(id: string) {
  return covers[Array.from(id).reduce((n, c) => (31 * n + c.charCodeAt(0)) >>> 0, 0) % covers.length];
}

export function Blackbook({
  topics,
  hot,
  controls,
  detail,
  select,
  scope,
  markBookRead,
}: {
  topics: BookSource[];
  hot: BookSource[];
  controls: PrivateChatControls;
  detail?: string;
  select: (key?: string) => void;
  scope: ReturnType<typeof bookRefreshScope>;
  markBookRead: (keys: string[]) => void;
}) {
  const [tab, setTab] = useState<'推荐' | '热榜'>('推荐');
  const [records, store] = useState<Record<string, CachedPost>>({});
  const [history, setHistory] = useState<{ saveId: string; posts: RefreshedPost[] }>();
  const [refreshRevision, markRefreshed] = useState(0);
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<number[]>([]);
  const [retry, bump] = useState(0);
  // The phone keeps the operation alive when the feed is unmounted.
  const refreshing = controls.chat.operation?.target === 'blackbook-refresh';
  const { books, reportBookCacheRead } = controls.chat;
  const { saveId, version } = scope;
  useEffect(() => {
    let active = true;
    void books.refreshed(saveId).then((posts) => {
      if (active) setHistory({ saveId, posts });
    }).catch(error => {
      if (!active) return;
      reportBookCacheRead('blackbook-refresh', error);
      setStatus('读取缓存失败');
    });
    return () => { active = false; };
  }, [books, saveId, version, refreshing, refreshRevision, reportBookCacheRead]);
  const manual = visibleRefreshedPosts(history?.saveId === saveId ? history.posts : [], scope).map(entry => ({
    key: `refresh:${entry.batchId}:${entry.index}`,
    seedId: `${entry.batchId}:${entry.index}`,
    title: entry.post.title,
    summary: entry.post.subtitle,
    related: false,
    entry,
  }));
  const refreshedPost = manual.find((post) => post.key === detail);
  const topic = (tab === '热榜' ? [...hot, ...topics] : [...topics, ...hot]).find((s) => s.key === detail);
  const selected = refreshedPost ?? topic;
  const wanted = topic
    ? topic.kind === 'topic'
      ? topics
      : [topic]
    : detail
      ? []
      : tab === '推荐'
        ? topics
        : [];
  const signature = JSON.stringify(wanted.map((s) => s.key));
  const latest = useRef({ controls, wanted, markBookRead });
  useLayoutEffect(() => {
    latest.current = { controls, wanted, markBookRead };
  });
  useEffect(() => {
    let active = true;
    const { controls, wanted, markBookRead } = latest.current;
    setStatus('');
    async function read() {
      if (!wanted.length) return;
      const cached = await controls.chat.books.read(wanted.map((s) => s.key)).catch(error => {
        if (active) controls.chat.reportBookCacheRead('blackbook-posts', error);
        throw error;
      });
      if (!active) return;
      store((old) => ({ ...old, ...cached }));
      markBookRead(Object.keys(cached));
      const missing = wanted.filter((s) => !cached[s.key]);
      const current = latest.current.controls;
      const operation = current.chat.operation;
      if (!missing.length || current.frozen || current.inactive ||
        (current.chat.busy && operation?.target !== 'blackbook')) return;
      setStatus('loading');
      const result = await controls.chat.book(wanted, () => active);
      if (!active) return;
      if (!result) throw Error('展开失败');
      store((old) => ({ ...old, ...result }));
      markBookRead(Object.keys(result));
      setStatus('');
    }
    void read().catch(() => {
      if (active) setStatus('展开失败');
    });
    return () => {
      active = false;
    };
  }, [signature, retry]);
  const busy = controls.chat.busy || controls.inactive;
  const cards = tab === '推荐' ? [...manual, ...topics] : manual;
  const record = refreshedPost?.entry ?? (topic && records[topic.key]);
  const refreshError = controls.chat.error?.target === 'blackbook-refresh' ? controls.chat.error.message : undefined;
  const expansionError = controls.chat.error?.target === 'blackbook' ? controls.chat.error.message : undefined;
  async function refresh() {
    if (busy || controls.frozen) return;
    setStatus('');
    if (await controls.chat.refreshBook()) markRefreshed(revision => revision + 1);
  }
  async function like(item: string) {
    if (!selected) return;
    try {
      if (refreshedPost) {
        const { batchId, index } = refreshedPost.entry;
        const updated = await books.likeRefreshed(saveId, batchId, index, item);
        setHistory(current => current?.saveId === saveId ? {
          saveId,
          posts: current.posts.map(entry => entry.batchId === batchId && entry.index === index ? updated : entry),
        } : current);
      } else {
        const updated = await books.like(selected.key, item);
        store((old) => ({ ...old, [selected.key]: updated }));
      }
    } catch (error) {
      setStatus(refreshedPost && error instanceof DataError && error.code === 'NOT_FOUND' ? error.message : '点赞未保存');
    }
  }
  const likes = (item: string, count: number) => (
    <button aria-pressed={record?.liked.includes(item) ?? false} onClick={() => void like(item)}>
      赞 {count + Number(record?.liked.includes(item) ?? false)}
    </button>
  );
  return (
    <section className="ph-feed">
      {!detail && (
        <>
          <div className="ph-book-refresh">
            <button disabled={busy || controls.frozen} onClick={() => void refresh()}>
              刷新小黑书
            </button>
            <small>会调用一次模型</small>
          </div>
          <div className="ph-tabs">
            {['推荐', '热榜'].map((t) => (
              <button key={t} aria-pressed={t === tab} onClick={() => setTab(t as typeof tab)}>
                {t}
              </button>
            ))}
          </div>
        </>
      )}
      {(controls.chat.operation?.kind === 'book' || status === 'loading') && (
        <div>
          <PhoneGenerationStatus kind="book" />
          <div className="ph-cards" aria-hidden="true">
            <span className="ph-skeleton" />
            <span className="ph-skeleton" />
          </div>
        </div>
      )}
      {refreshError && (
        <div className="ph-generation-error" role="alert">
          刷新失败，请重试。{refreshError}
          <button disabled={busy || controls.frozen} onClick={() => void refresh()}>重试刷新</button>
        </div>
      )}
      {(status === '展开失败' || expansionError) && (
        <div className="ph-generation-error" role="alert">
          展开失败，请重试。{expansionError}
          <button disabled={busy || controls.frozen} onClick={() => {
            if (!wanted.length) {
              select(undefined);
              setTab('推荐');
            }
            bump((n) => n + 1);
          }}>重试</button>
        </div>
      )}
      {status && status !== 'loading' && status !== '展开失败' && (
        <p className="ph-generation-error" role="alert">{status}</p>
      )}
      {detail && !selected && <p>当前时间线已无此话题。</p>}
      {selected && record && (
        <article>
          <div className="ph-byline">
            <Avatar name={record.post.author} /> @{record.post.author} <button disabled>关注</button>
          </div>
          <h4 className="ph-cover" style={{ backgroundColor: cover(selected.seedId) }}>
            {record.post.title}
          </h4>
          {selected.related && <small className="ph-related">与你有关</small>}
          <p className="ph-post-body">{record.post.body}</p>
          <p className="ph-tags">{record.post.tags.map((t) => '#' + t).join(' ')}</p>
          <small>
            {phoneDateTime(record.post.at)} · {record.post.location}
          </small>
          <h4>共 {record.post.comments.length} 条评论</h4>
          {record.post.comments.map((c, i) => (
            <div className="ph-comment" key={i}>
              <b className="ph-byline">
                <Avatar name={c.author} />@{c.author} {c.byAuthor && '作者'}
              </b>
              <p>
                {c.replyTo && '回复 ' + c.replyTo + '：'}
                {c.text}
              </p>
              <small>
                {phoneDateTime(c.at)} · IP 属地 {c.region}
              </small>
              {likes('c' + i, c.likes)}
              {c.replies.slice(0, open.includes(i) ? undefined : 1).map((r, j) => (
                <div className="ph-comment" key={j}>
                  <b className="ph-byline">
                    <Avatar name={r.author} />@{r.author} {r.byAuthor && '作者'}
                  </b>
                  <p>
                    {r.replyTo && '回复 ' + r.replyTo + '：'}
                    {r.text}
                  </p>
                  <small>
                    {phoneDateTime(r.at)} · IP 属地 {r.region}
                  </small>
                  {likes('r' + i + '-' + j, r.likes)}
                </div>
              ))}
              {c.replies.length > 1 && (
                <button
                  onClick={() => setOpen(open.includes(i) ? open.filter((x) => x !== i) : [...open, i])}
                >
                  {open.includes(i) ? '收起' : '展开 ' + (c.replies.length - 1) + ' 条回复'}
                </button>
              )}
            </div>
          ))}
          <div className="ph-post-actions">
            <span>说点什么… 第一版不能发帖评论</span>
            {likes('post', record.post.likes)} · 收藏 {record.post.saves} · 评论{' '}
            {record.post.comments.length}
          </div>
          <p className="ph-foot">帖子和评论只作城市氛围，不算正式事实。</p>
        </article>
      )}
      {!detail && cards.length > 0 && (
        <>
          {tab === '热榜' && <p className="ph-foot">手动刷新的帖子</p>}
          <div className="ph-cards">
            {cards.map((s) => {
              const entry = 'entry' in s ? s.entry : records[s.key];
              return (
                <button
                  key={s.key}
                  disabled={busy && !entry}
                  onClick={() => {
                    select(s.key);
                    setOpen([]);
                  }}
                >
                  <b className="ph-cover" style={{ backgroundColor: cover(s.seedId) }}>
                    {entry?.post.title ?? s.title}
                  </b>
                  <span>{entry?.post.subtitle ?? s.summary}</span>
                  {s.related && <small className="ph-related">与你有关</small>}
                  {entry && (
                    <small>
                      @{entry.post.author} · 赞 {entry.post.likes + Number(entry.liked.includes('post'))}
                    </small>
                  )}
                </button>
              );
            })}
          </div>
        </>
      )}
      {!detail && tab === '热榜' && hot.length > 0 && (
        <ol>
          {hot.map((s) => (
            <li key={s.key}>
              <button
                onClick={() => {
                  select(s.key);
                  setOpen([]);
                }}
              >
                {s.title}
                <small>{s.summary}</small>
                <small>主事件 · 公开话题</small>
              </button>
            </li>
          ))}
        </ol>
      )}
      {!detail && !cards.length && (tab === '推荐' || !hot.length) && <p className="ph-foot">暂无话题</p>}
      {selected && !record && !status && controls.frozen && (
        <p className="ph-foot">当前回合只能查看已缓存的帖子。</p>
      )}
    </section>
  );
}
