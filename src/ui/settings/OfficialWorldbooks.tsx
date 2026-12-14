import { useState } from 'react';
import {
  officialIds,
  type MainSlot,
  type MainSlots,
  type OfficialId,
  type SlotState,
} from '../../domain/worldbook/mainWorldbook';
import type { ShelfBook } from '../../services/storage/worldbookLibrary';
import { readPromptResource } from '../../prompts/loader';
import { promptManifest } from '../../prompts/manifest';

const purposes = ['时代、地域、社会生活与人物起点', '产业、组织、资本与地下社会的运行逻辑'];
const encode = (slot: MainSlot) => (slot === true ? 'official' : slot === null ? 'off' : 'book:' + slot);
const decode = (value: string): MainSlot => (value === 'official' ? true : value === 'off' ? null : value.slice(5));

export function OfficialWorldbooks({
  selection,
  books,
  busy,
  change,
  confirm,
  copy,
  edit,
  create,
  upload,
}: {
  selection: SlotState;
  books: ShelfBook[];
  busy: boolean;
  change: (index: 0 | 1, value: MainSlot) => void;
  confirm: (slots: MainSlots) => void;
  copy: (id: OfficialId, title: string) => void;
  edit: (id: string) => void;
  create: (index: 0 | 1) => void;
  upload: (index: 0 | 1) => void;
}) {
  const [text, setText] = useState<Partial<Record<OfficialId, string>>>({});
  const [pending, setPending] = useState<MainSlots>([null, null]);
  const { conflict } = selection;
  const slots = conflict ? pending : selection.slots;
  function choose(i: 0 | 1, value: MainSlot) {
    if (!conflict) return change(i, value);
    const next: MainSlots = [...pending];
    next[i] = value;
    setPending(next);
  }
  async function show(id: OfficialId) {
    try {
      const body = await readPromptResource(id);
      setText((old) => ({ ...old, [id]: body }));
    } catch {
      setText((old) => ({ ...old, [id]: '正文资源校验失败，请刷新重试。' }));
    }
  }
  return (
    <section className="wb-official" aria-label="内置主世界书">
      <div className="wb-detail-head">
        <h3>内置主世界书</h3>
        <button className="wb-link" disabled={busy} onClick={() => confirm([true, true])}>
          恢复官方默认开关
        </button>
      </div>
      <p className="field-hint">两个槽位共用基础世界观。替换后原书保留在书库，下次新生成生效，已有草稿沿用原版。</p>
      {conflict && (
        <div role="alert" className="wb-warning">
          旧配置启用了超过两本主世界书，所有书籍均已保留。请重新选择两个槽位并确认后再开始新生成。可将槽位停用。原自定义主书有
          {conflict.map((key) => books.find((b) => b.book.bookId === key)?.book.title ?? key).join('、')}。
        </div>
      )}
      <div className="wb-slots">
        {officialIds.map((id, index) => {
          const i = index as 0 | 1;
          const module = promptManifest.modules.find((m) => m.id === id)!;
          const value = slots[i],
            current = books.find((b) => b.book.bookId === value);
          const title = current ? current.book.title : value ? module.title : '已停用';
          return (
            <article key={id} className="wb-official-book" data-active={!!value}>
              <div className="wb-detail-head">
                <span className="wb-seal">{i === 0 ? '壹' : '贰'}</span>
                <strong>{title}</strong>
                <label className="toggle">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={!!value}
                    aria-label={'启用「' + (current ? title : module.title) + '」'}
                    onChange={(e) => choose(i, e.target.checked || null)}
                  />
                </label>
              </div>
              <small className="muted">
                {current ? (
                  '自定义主书 · ' + current.latest?.versionLabel + ' · ' + current.latest?.entryCount + ' 条'
                ) : (
                  <>
                    <span>官方主世界书 · v{module.version}</span>
                    <span>{purposes[i]}</span>
                  </>
                )}
              </small>
              <select
                aria-label={'主世界书槽位 ' + (i + 1)}
                disabled={busy}
                value={encode(value)}
                onChange={(e) => choose(i, decode(e.target.value))}
              >
                <option value="off">停用此槽位</option>
                <option value="official">官方 · {module.title}</option>
                {books.map(({ book }) => (
                  <option key={book.bookId} value={encode(book.bookId)} disabled={slots[1 - i] === book.bookId}>
                    书库 · {book.title}
                  </option>
                ))}
              </select>
              <div className="wb-slot-actions">
                {!conflict && (
                  <div className="wb-slot-replace">
                    <button disabled={busy} onClick={() => create(i)}>
                      <svg aria-hidden="true" viewBox="0 0 20 20">
                        <path d="M10 3v14M3 10h14" />
                      </svg>
                      新建并替换
                    </button>
                    <button disabled={busy} onClick={() => upload(i)}>
                      <svg aria-hidden="true" viewBox="0 0 20 20">
                        <path d="M10 2v10m-4-4 4 4 4-4M3 12v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4" />
                      </svg>
                      导入并替换
                    </button>
                  </div>
                )}
                <div className="wb-slot-tools">
                  {current && (
                    <button disabled={busy} onClick={() => edit(current.book.bookId)}>
                      编辑与导出
                    </button>
                  )}
                  {value !== true && (
                    <button disabled={busy} onClick={() => choose(i, true)}>
                      恢复此槽官方书
                    </button>
                  )}
                  <button disabled={busy} onClick={() => copy(id, module.title)}>
                    <svg aria-hidden="true" viewBox="0 0 20 20">
                      <rect x="7" y="6" width="10" height="12" rx="1.5" />
                      <path d="M4 14H3.5A1.5 1.5 0 0 1 2 12.5v-9A1.5 1.5 0 0 1 3.5 2h7A1.5 1.5 0 0 1 12 3.5V4" />
                    </svg>
                    复制为自定义世界书
                  </button>
                </div>
              </div>
              <details
                onToggle={(e) => {
                  if (e.currentTarget.open) void show(id);
                }}
              >
                <summary>
                  查看完整正文 <span>· 官方原版</span>
                </summary>
                <pre>{text[id] ?? '正在读取正文…'}</pre>
              </details>
            </article>
          );
        })}
      </div>
      {conflict && (
        <button className="primary" disabled={busy} onClick={() => confirm(pending)}>
          确认两个槽位
        </button>
      )}
    </section>
  );
}
