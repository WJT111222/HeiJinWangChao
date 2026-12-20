import { useEffect, useState, useSyncExternalStore } from 'react';
import { DataError } from '../../domain/common';
import {
  officialResources,
  type MainSlot,
  type MainSlots,
  type OfficialEdition,
  type OfficialResourceId,
  type SlotState,
} from '../../domain/worldbook/mainWorldbook';
import type { SaveRepository } from '../../services/storage/saveRepository';
import type { ShelfBook } from '../../services/storage/worldbookLibrary';
import { readPromptResource } from '../../prompts/loader';
import { promptManifest } from '../../prompts/manifest';
import { promptOverride, promptOverrides, savePromptOverrides, subscribePromptOverrides } from '../../prompts/overrides';
import { Segments } from './ExtensionSettings';
import { announceWorldbookChange, watchWorldbookChanges } from './worldbookChanges';

export type EditionTarget =
  | { repository: SaveRepository; saveId: string; instance?: string }
  | { edition: OfficialEdition; change: (edition: OfficialEdition) => void };
const editions = [['v2', 'V2.0 · 现代中国'], ['v3', 'V3.0 · 全球篇']] as const;
const purposes = ['时代、地域、社会生活与人物起点', '产业、组织、资本与地下社会的运行逻辑'];
const encode = (slot: MainSlot) => (slot === true ? 'official' : slot === null ? 'off' : 'book:' + slot);
const decode = (value: string): MainSlot => (value === 'official' ? true : value === 'off' ? null : value.slice(5));

function OfficialTextRestore({ edition, busy }: { edition: OfficialEdition; busy: boolean }) {
  const overrides = useSyncExternalStore(subscribePromptOverrides, promptOverrides);
  const [confirming, setConfirming] = useState<typeof overrides>();
  const [error, setError] = useState('');
  const ids = officialResources(edition);
  if (!ids.some(id => promptOverride(id, overrides) !== undefined)) return null;
  function restore() {
    const latest = promptOverrides();
    setConfirming(undefined);
    if (ids.some(id => promptOverride(id, latest) !== promptOverride(id, confirming))) {
      setError('本地修改已变化，请重新确认。');
      return;
    }
    const next = { ...latest };
    for (const id of ids) delete next[id];
    try { savePromptOverrides(next); }
    catch { setError('浏览器未能保存恢复操作。'); }
  }
  return (
    <div className="wb-restore">
      {confirming === overrides ? <>
        <span>将移除本机所有存档共用的此版原文修改，保留另一版本、书库副本和槽位设置。停用的主书需另行启用。</span>
        <span className="wb-confirm">
          <button className="danger" disabled={busy} onClick={restore}>确认恢复原文</button>
          <button onClick={() => setConfirming(undefined)}>取消</button>
        </span>
      </> : <>
        <span>此版在提示词管理中有本地修改。</span>
        <button className="wb-link" disabled={busy} onClick={() => { setError(''); setConfirming(overrides); }}>
          恢复此版官方原文
        </button>
      </>}
      {error && <span role="alert" className="wb-warning">{error}</span>}
    </div>
  );
}

// 首页不读取最近存档，创角只写当前草稿。游戏内在写入时校对实例和刚才看到的版本。
function useOfficialEdition(target?: EditionTarget) {
  const { repository, saveId, instance } = target && 'saveId' in target ? target : {};
  const [stored, setStored] = useState<OfficialEdition>();
  const [preview, setPreview] = useState<OfficialEdition>('v2');
  const [saving, setSaving] = useState(false);
  const [readError, setReadError] = useState('');
  const [writeError, setWriteError] = useState('');
  useEffect(() => {
    if (!repository || !saveId) return;
    let ticket = 0;
    const refresh = async () => {
      const current = ++ticket;
      try {
        const edition = await repository.readOfficialEdition(saveId, instance ?? null);
        if (current !== ticket) return;
        setStored(edition);
        setReadError('');
      } catch (error) {
        if (current !== ticket) return;
        setStored(undefined);
        setReadError(error instanceof DataError ? error.message : '未能读取世界书版本，请重新打开存档。');
      }
    };
    void refresh();
    const stop = watchWorldbookChanges(refresh);
    return () => { ticket++; stop(); };
  }, [repository, saveId, instance]);
  async function select(next: OfficialEdition) {
    if (!target) return setPreview(next);
    if ('change' in target) return target.change(next);
    if (!stored || stored === next || saving) return;
    setSaving(true);
    setWriteError('');
    try {
      await target.repository.setOfficialEdition(target.saveId, target.instance, stored, next);
      setStored(next);
      announceWorldbookChange();
    } catch (error) {
      setWriteError(error instanceof DataError ? error.message : '未能保存世界书版本，请重新打开存档后再试。');
    } finally { setSaving(false); }
  }
  return {
    edition: !target ? preview : 'edition' in target ? target.edition : stored,
    scope: !target ? '版本预览' : 'edition' in target ? '当前创角草稿' : '当前存档',
    saving, select, error: readError || writeError,
  };
}

export function OfficialWorldbooks({
  target,
  selection,
  books,
  busy: libraryBusy,
  change,
  confirm,
  copy,
  edit,
  create,
  upload,
}: {
  target?: EditionTarget;
  selection: SlotState;
  books: ShelfBook[];
  busy: boolean;
  change: (index: 0 | 1, value: MainSlot) => void;
  confirm: (slots: MainSlots) => void;
  copy: (id: OfficialResourceId, title: string) => void;
  edit: (id: string) => void;
  create: (index: 0 | 1) => void;
  upload: (index: 0 | 1) => void;
}) {
  const { edition, scope, select, saving, error } = useOfficialEdition(target);
  const busy = libraryBusy || saving;
  const [text, setText] = useState<Partial<Record<OfficialResourceId, string>>>({});
  const [pending, setPending] = useState<MainSlots>([null, null]);
  const { conflict } = selection;
  const slots = conflict ? pending : selection.slots;
  function choose(i: 0 | 1, value: MainSlot) {
    if (!conflict) return change(i, value);
    const next: MainSlots = [...pending];
    next[i] = value;
    setPending(next);
  }
  async function show(id: OfficialResourceId) {
    try {
      const body = await readPromptResource(id);
      setText((old) => ({ ...old, [id]: body }));
    } catch {
      setText((old) => ({ ...old, [id]: '正文资源校验失败，请刷新重试。' }));
    }
  }
  if (!edition) return error ? <p role="alert" className="wb-warning">{error}</p> : <p>正在读取世界书版本…</p>;
  return (
    <section className="wb-official" aria-label="内置主世界书">
      <div className="wb-detail-head">
        <h3>内置主世界书</h3>
        <button className="wb-link" disabled={busy} onClick={() => confirm([true, true])}
          title="两个槽位都启用官方书，各存档沿用各自所选版本">
          恢复官方默认开关
        </button>
      </div>
      <div className="wb-edition">
        <span>{scope}</span>
        <Segments label="官方世界书版本" choices={editions} value={edition} change={select} disabled={busy} />
      </div>
      <p className="field-hint">
        {!target ? '尚未打开存档，预览不会更改任何存档的版本。' :
          'edition' in target ? '所选版本将用于本次创角与新存档。' :
          '切换版本仅影响本存档之后的新生成，已有剧情与草稿不变。'}
        两个槽位的开关、替换与书库由所有存档共享。
      </p>
      {error && <p role="alert" className="wb-warning">{error}</p>}
      <OfficialTextRestore key={edition} edition={edition} busy={busy} />
      {conflict && (
        <div role="alert" className="wb-warning">
          旧配置启用了超过两本主世界书，所有书籍均已保留。请重新选择两个槽位并确认后再开始新生成。可将槽位停用。原自定义主书有
          {conflict.map((key) => books.find((b) => b.book.bookId === key)?.book.title ?? key).join('、')}。
        </div>
      )}
      <div className="wb-slots">
        {officialResources(edition).map((id, index) => {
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
                  查看完整正文 <span>· 官方原文</span>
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
