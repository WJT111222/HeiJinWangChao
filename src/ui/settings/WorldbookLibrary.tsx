import { WorldbookControls, WorldbookReports } from './WorldbookControls';
import type { WorldbookPreferences } from '../../domain/worldbook/preferences';
import { useCallback, useEffect, useRef, useState } from 'react';
import { OfficialWorldbooks, type EditionTarget } from './OfficialWorldbooks';
import { readPromptResource } from '../../prompts/loader';
import { announceWorldbookChange, watchWorldbookChanges } from './worldbookChanges';
import type { OfficialResourceId, SlotState, MainSlot, MainSlots } from '../../domain/worldbook/mainWorldbook';
import { createBlankRelease, reviseRelease, type BookChange } from '../../domain/worldbook/release';
import type { ImportNotice, WorldbookRelease } from '../../domain/worldbook/schema';
import { MAX_ENABLED_BOOKS, WorldbookLibrary, worldbookVersionMessages, type LibraryFailureCode, type ShelfBook } from '../../services/storage/worldbookLibrary';
import { importIntoLibrary, type ImportOutcome } from '../../services/worldbook/libraryImport';
import { STORY_WORLDBOOK_CONNECTED } from '../../services/worldbook/storyWorldbook';
import { Feedback, type FeedbackLevel } from '../Feedback';
import { WorldbookBookDetail, entryTitle } from './WorldbookBookDetail';
import './worldbook-library.css';

/**
 * 玩家世界书（简化版）：导入酒馆世界书、全局开关、删除；点开一本书可查看条目、
 * 单条启用 / 停用、选择关键词唤醒或常驻、导出、触发预览。
 * 启用状态对所有存档生效，保存在独立的世界书书库里，不改动存档。
 */
const LIBRARY_TEXT: Partial<Record<LibraryFailureCode, string>> = {
  slots_full: '两个主书槽位都已占用。请在上方选择替换对象，或先关闭整本开关再更改用途。',
  slot_duplicate: '同一本书不能占用两个槽位。',
  slot_conflict: '请先确认旧配置的两个主书槽位。',
  unavailable: '本地书库暂不可用，存档不受影响。请刷新页面后重试。',
  ...worldbookVersionMessages,
  invalid: '书库记录损坏。',
  too_large: '这本世界书超过单本上限，未导入。',
  library_full: '书库容量已满，请先删除不用的世界书。',
  quota: '浏览器存储空间不足，未导入。',
  not_found: '这本世界书已不在书库中，可能已在其他页面删除。',
  version_conflict: '这本书刚在其他页面被修改过，已重新读取，请再改一次。',
  too_many_enabled: `最多同时启用 ${MAX_ENABLED_BOOKS} 本，请先关闭不用的。`,
};
const EFFECT = STORY_WORLDBOOK_CONNECTED ? '从下一次生成正文开始生效' : '正文接入完成后生效';
const failureText = (code: string) => LIBRARY_TEXT[code as LibraryFailureCode] ?? '操作失败，书库没有变化。';

type LibraryMessage = { level: FeedbackLevel; text: string };
type SlotImport = { index: 0 | 1; expected: MainSlot };
type FileResult = LibraryMessage & { name: string; notices: ImportNotice[]; bookId?: string };

function importMessage(outcome: ImportOutcome): LibraryMessage {
  if (outcome.ok) {
    const { summary } = outcome;
    if (summary.status !== 'installed') return { level: 'info', text: `「${summary.title}」已经在书库里了，没有重复导入。` };
    return { level: 'ok', text: `已导入「${summary.title}」，共 ${summary.entryCount} 条。` };
  }
  switch (outcome.code) {
    case 'import_failed': return { level: 'err', text: '无法导入。' + (outcome.notices.find(n => n.level === 'error')?.message ?? '请核对文件格式。') };
    case 'timeout': return { level: 'err', text: '导入超时，文件可能过大。' };
    case 'cancelled': return { level: 'info', text: '已取消导入。' };
    case 'worker_unavailable': return { level: 'err', text: '浏览器无法在后台导入，且文件较大，未导入。' };
    case 'worker_error': case 'internal': return { level: 'err', text: '导入出错，书库没有变化。' };
    default: return { level: 'err', text: failureText(outcome.code) };
  }
}

function ImportResults({ results }: { results: FileResult[] }) {
  if (!results.length) return null;
  return (
    <div className="wb-import-summary">
      <h4>最近导入结果</h4>
      <ul className="wb-import-results" aria-label="世界书导入结果" aria-live="polite">
        {results.map(({ name, level, text, notices }, index) => (
          <li key={index}>
            <strong>{name}</strong>
            <Feedback level={level} className="field-hint">{text}</Feedback>
            {notices.length > 0 && (
              <details className="wb-notices">
                <summary>导入提示 {notices.length} 条</summary>
                <ul>{notices.slice(0, 50).map((n, i) => <li key={i} data-level={n.level}>{n.entryRef ? `条目 ${n.entryRef}：` : ''}{n.message}</li>)}
                  {notices.length > 50 && <li>另有 {notices.length - 50} 条提示。</li>}
                </ul>
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function WorldbookLibraryPanel({ onDirtyChange, target }: {
  onDirtyChange?: (dirty: boolean) => void;
  target?: EditionTarget;
}) {
  const [selection, setSelection] = useState<SlotState | null>(null);
  const [preferences, setPreferences] = useState<WorldbookPreferences>();
  const [editingPreferences, setEditingPreferences] = useState(false);
  const importTarget = useRef<SlotImport | undefined>(undefined);
  const refreshTicket = useRef(0);
  const [openIssue, setOpenIssue] = useState<LibraryFailureCode | null>(null);
  const [books, setBooks] = useState<ShelfBook[] | null>(null);
  const [message, setMessage] = useState<LibraryMessage | null>(null);
  const [importResults, setImportResults] = useState<FileResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [release, setRelease] = useState<WorldbookRelease | null>(null);
  const [dirty, setDirty] = useState(0);
  const hasChanges = dirty > 0 || editingPreferences;
  useEffect(() => { onDirtyChange?.(hasChanges); }, [hasChanges, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const fileInput = useRef<HTMLInputElement>(null);
  const slotFileInput = useRef<HTMLInputElement>(null);
  const libraryHeading = useRef<HTMLHeadingElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const importing = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; importing.current?.abort(); }; }, []);

  /** 每次操作都单独打开、用完关闭，不长期占用连接（避免阻塞书库升级）。 */
  const withLibrary = useCallback(async <T,>(work: (library: WorldbookLibrary) => Promise<T>): Promise<T | { ok: false; code: LibraryFailureCode }> => {
    const opened = await WorldbookLibrary.open();
    if (!opened.ok) return { ok: false, code: opened.code };
    try { return await work(opened.library); } finally { opened.library.close(); }
  }, []);

  const refresh = useCallback(async () => {
    const ticket = ++refreshTicket.current;
    const result = await withLibrary((library) => library.shelf());
    if (!mounted.current || ticket !== refreshTicket.current) return;
    setOpenIssue(result.ok ? null : result.code);
    if (result.ok) { setBooks(result.books); setSelection(result.selection); setPreferences(result.preferences); }
    else setSelection(null);
  }, [withLibrary]);
  useEffect(() => { void refresh(); return watchWorldbookChanges(refresh); }, [refresh]);

  const [lastDetail, setLastDetail] = useState<ShelfBook | null>(null);
  const listedItem = books?.find((b) => b.book.bookId === selected) ?? null;
  useEffect(() => { if (listedItem) setLastDetail(listedItem); }, [listedItem]);
  const removedDuringEdit = !listedItem && !!selected && dirty > 0 && lastDetail?.book.bookId === selected;
  const selectedItem = listedItem ?? (removedDuringEdit ? lastDetail : null);
  const selectedVersion = selectedItem?.book.latestVersionId ?? null;
  // 有未保存的修改时，不把详情换成别的标签页保存的新版本（否则玩家的修改会被悄悄清掉），改为提示冲突。
  const keepDraft = dirty > 0 && release?.bookId === selected;
  useEffect(() => {
    if (!selected || !selectedVersion) { setRelease(null); return; }
    if (keepDraft) return;
    let live = true;
    void withLibrary((library) => library.getRelease(selected, selectedVersion)).then((result) => {
      if (!live || !mounted.current) return;
      if (result.ok && result.release) setRelease(result.release);
      else { setRelease(null); setMessage({ level: 'err', text: result.ok ? failureText('not_found') : failureText(result.code) }); }
    });
    return () => { live = false; };
  }, [selected, selectedVersion, withLibrary, keepDraft]);
  const stale = removedDuringEdit || Boolean(selectedItem && release && release.bookId === selectedItem.book.bookId && release.versionId !== selectedItem.book.latestVersionId);
  // 书被删除（本页或其他页面）后退出详情。
  useEffect(() => { if (books && selected && !listedItem && !removedDuringEdit) setSelected(null); }, [books, selected, listedItem, removedDuringEdit]);

  function select(bookId: string | null) {
    if (bookId === selected) return;
    if (dirty > 0) { setMessage({ level: 'warn', text: '当前这本书有未保存的修改，请先保存或放弃。' }); return; }
    setSelected(bookId);
    requestAnimationFrame(() => {
      const destination = bookId ? pane.current : libraryHeading.current;
      destination?.scrollIntoView({ block: 'start' });
      if (!bookId) destination?.focus({ preventScroll: true });
    });
  }

  /** baseVersionId：开始编辑时详情里显示的版本；别的标签页先保存过时返回冲突，不覆盖、不报成功。 */
  async function save(bookId: string, baseVersionId: string, change: BookChange): Promise<boolean> {
    setBusy(true);
    const result = await withLibrary((library) => library.reviseBook(bookId, change, { baseVersionId }));
    if (!mounted.current) return false;
    if (result.ok) {
      announceWorldbookChange();
      // 书目与详情同时换成刚保存的版本（同一次渲染），不会被误判为「别的标签页改过」，也不会闪一下「正在读取」。
      if (result.changed) {
        const saved = result.book;
        setBooks((current) => current?.map((item) => (item.book.bookId === saved.bookId ? { ...item, book: saved } : item)) ?? current);
        setRelease(result.release);
      }
      setMessage({ level: 'ok', text: result.changed ? `已保存修改，${EFFECT}。` : '没有需要保存的变化。' });
    } else if (result.code === 'version_conflict') {
      setMessage({ level: 'warn', text: '没有保存：这本书已在其他标签页保存过新版本。你的修改还在，没有覆盖对方；如需保留，请先记下内容，再读取最新版本。' });
    } else if ('notices' in result && result.notices?.length) {
      // 把条目引用换成玩家看得到的标题。
      const titles = new Map<string, string>();
      release?.entries.forEach((entry, index) => { const title = entryTitle(entry, index); titles.set(entry.entryId, title); if (entry.sourceKey !== null) titles.set(entry.sourceKey, title); });
      const lines = result.notices.map((n) => `${n.entryRef ? `「${titles.get(n.entryRef) ?? '新增条目'}」` : ''}${n.message}`);
      setMessage({ level: 'err', text: `没有保存：${lines.slice(0, 5).join(' ')}${lines.length > 5 ? ` 等 ${lines.length} 处` : ''}` });
    } else setMessage({ level: 'err', text: failureText(result.code) });
    await refresh();
    if (mounted.current) setBusy(false);
    return result.ok;
  }

  async function importFile(file: File, signal: AbortSignal, target?: SlotImport): Promise<FileResult> {
    let outcome: ImportOutcome;
    try {
      outcome = await importIntoLibrary(await file.text(), {}, { signal });
    } catch {
      return { name: file.name, level: 'err', text: '读取或导入文件失败。', notices: [] };
    }
    const result = { name: file.name, ...importMessage(outcome), notices: outcome.notices };
    if (!outcome.ok) return result;
    const { bookId, status } = outcome.summary;
    if (!target && status !== 'installed') return { ...result, bookId };
    if (signal.aborted) return { ...result, bookId, level: 'warn', text: result.text + '已取消自动启用。' };
    try {
      const enabled = await withLibrary((library) => target
        ? library.setSlot(target.index, bookId, target.expected)
        : library.setEnabled(bookId, true));
      return enabled.ok
        ? { ...result, bookId, text: `${result.text}导入后已启用，${EFFECT}。` }
        : { ...result, bookId, level: 'warn', text: `${result.text}已保留在书库，导入时未启用：${failureText(enabled.code)}` };
    } catch {
      return { ...result, bookId, level: 'warn', text: result.text + '自动启用未完成，请检查书库开关。' };
    }
  }

  async function importFiles(files: File[], target?: SlotImport) {
    if (files.length === 0 || importing.current) return;
    const controller = new AbortController();
    importing.current = controller;
    setBusy(true);
    setMessage(null);
    setImportResults([]);
    if (files.length > 1 && dirty === 0) setSelected(null);
    const results: FileResult[] = [];
    try {
      for (const file of files) {
        if (!mounted.current) return;
        if (!controller.signal.aborted) setMessage({ level: 'info', text: `正在导入「${file.name}」…` });
        const result = controller.signal.aborted
          ? { name: file.name, level: 'info' as const, text: '已取消，未读取此文件。', notices: [] }
          : await importFile(file, controller.signal, target);
        results.push(result);
        if (mounted.current) setImportResults([...results]);
      }
      if (!mounted.current) return;
      await refresh();
      if (files.length === 1 && results[0]?.bookId && dirty === 0 && mounted.current) setSelected(results[0].bookId);
    } finally {
      if (results.some(result => result.bookId)) announceWorldbookChange();
      importing.current = null;
      if (mounted.current) { setBusy(false); setMessage(null); }
    }
  }

  async function configure(work:(library:WorldbookLibrary) => Promise<{ok:true}|{ok:false;code:LibraryFailureCode}>) {
    setBusy(true);
    const result = await withLibrary(work);
    if (result.ok) announceWorldbookChange();
    setMessage(result.ok ? {level:'ok',text:'已更新世界书设置，下次新生成时生效。'} :
      {level:'err',text:failureText(result.code)});
    await refresh(); setBusy(false);
    return result.ok;
  }
  function replace(index:0|1,value:MainSlot) {
    if (selection) void configure(lib => lib.setSlot(index,value,selection.slots[index]));
  }
  function confirm(slots:MainSlots) {
    if (selection) void configure(lib => lib.setSlots(slots,selection));
  }
  async function copyOfficial(id: OfficialResourceId, title: string) {
    setBusy(true);
    try {
      const blank = await createBlankRelease(title + '（副本）');
      if (!blank.ok) throw new Error('创建副本失败。');
      const copy = await reviseRelease(blank.release, { purpose: 'main', add: [{
        entryId: crypto.randomUUID(), constant: true, comment: title, content: await readPromptResource(id),
      }] });
      if (!copy.ok || !copy.changed) throw new Error('复制正文失败。');
      const result = await withLibrary(library => library.install(copy.release, { allowDuplicateContent: true }));
      if (!result.ok) throw new Error(failureText(result.code));
      announceWorldbookChange();
      await refresh();
      if (!dirty) setSelected(result.book.bookId);
      setMessage({ level: 'ok', text: '已创建独立的玩家主世界书副本，可编辑并按需启用。' });
    } catch (error) { setMessage({level: 'err', text: error instanceof Error ? error.message : '复制失败。'}); }
    finally { setBusy(false); }
  }

  async function createBlank(slot?:0|1) {
    if (dirty > 0) { setMessage({ level: 'warn', text: '当前这本书有未保存的修改，请先保存或放弃。' }); return; }
    setBusy(true);
    const result = await withLibrary((library) => library.createBook(slot === undefined ? '新世界书' : '新主世界书', {main:slot !== undefined}));
    if (!mounted.current) return;
    if (result.ok) announceWorldbookChange();
    setMessage(result.ok ? { level: 'ok', text: `已新建「${result.release.metadata.title}」：点「重命名」改书名，点「＋ 新增条目」开始写。写好后记得打开整本开关。` } : { level: 'err', text: failureText(result.code) });
    if (result.ok && slot !== undefined && selection) {
      const applied = await withLibrary(lib => lib.setSlot(slot,result.book.bookId,selection.slots[slot]));
      if (applied.ok) announceWorldbookChange();
      setMessage(applied.ok ? {level:'ok',text:'已建立主世界书。请添加常驻或关键词条目。'} :
        {level:'warn',text:'新书已保留在书库。' + failureText(applied.code)});
    }
    await refresh();
    if (result.ok && mounted.current) select(result.release.bookId);
    if (mounted.current) setBusy(false);
  }

  async function toggle(book: ShelfBook, enabled: boolean) {
    setBusy(true);
    const result = await withLibrary((library) => library.setEnabled(book.book.bookId, enabled));
    if (!mounted.current) return;
    if (result.ok) announceWorldbookChange();
    setMessage(result.ok ? { level: 'ok', text: `「${book.book.title}」已${enabled ? '启用' : '关闭'}，${EFFECT}。` } : { level: 'err', text: failureText(result.code) });
    await refresh();
    if (mounted.current) setBusy(false);
  }

  async function remove(book: ShelfBook) {
    setBusy(true);
    const result = await withLibrary((library) => library.deleteBook(book.book.bookId, book.book));
    if (!mounted.current) return;
    if (result.ok) { setSelected(null); announceWorldbookChange(); }
    setMessage(result.ok ? { level: 'ok', text: `已删除「${book.book.title}」。` } : { level: 'err', text: failureText(result.code) });
    await refresh();
    if (mounted.current) setBusy(false);
  }

  const enabledCount = books?.filter((b) => b.enabled).length ?? 0;
  const slotBookCount = selection?.slots.filter(slot => typeof slot === 'string').length ?? 0;
  return (
    <div className="worldbook-library">
      {openIssue && <Feedback role="alert" level="err" className="field-hint">
        {failureText(openIssue)}
        {openIssue === 'blocked' && <button onClick={() => void refresh()}>重试读取书库</button>}
      </Feedback>}
      {selection && books && <OfficialWorldbooks target={target}
        key={target && 'saveId' in target ? JSON.stringify([target.saveId, target.instance]) : 'preview'}
        selection={selection} books={books} busy={busy}
        change={replace} confirm={confirm} copy={copyOfficial} edit={select}
        create={slot => void createBlank(slot)} upload={index => {
          importTarget.current = {index, expected:selection.slots[index]};
          slotFileInput.current?.click();
        }}/>}
      {selection && !selection.conflict && !selection.slots.some(Boolean) &&
        <p className="field-hint">当前未启用主世界书。新回合将仅使用游戏规则、存档事实及已触发的补充资料。</p>}
      {preferences && <WorldbookControls value={preferences} busy={busy} onDirty={setEditingPreferences}
        save={(value,expected) => configure(lib => lib.savePreferences(value,expected))}/>}
      <WorldbookReports/>
      <h3 ref={libraryHeading} tabIndex={-1}>玩家世界书库</h3>
      <p className="muted">
        {'导入酒馆（SillyTavern）世界书或角色卡里的世界书，启用后正文生成时会按关键词自动带入相关设定。'}
        {'普通世界书可同时启用多本，无需占用上方两个主书槽位。启用状态对所有存档生效。'}
        {'书库升级后，旧页面无法继续修改世界书。请等生成结束后刷新或关闭旧页面。'}
      </p>
      {!STORY_WORLDBOOK_CONNECTED && <Feedback role="note" level="warn" className="field-hint">正文接入还在进行中：现在可以导入和管理世界书，但启用的世界书暂时不会带入正文。</Feedback>}
      <div className="wb-actions">
        <button className="primary" disabled={busy} onClick={() => fileInput.current?.click()}>导入世界书</button>
        <button disabled={busy} onClick={() => void createBlank()}>新建空白书</button>
        {busy && importing.current && <button onClick={() => importing.current?.abort()}>取消导入</button>}
        <input ref={fileInput} type="file" accept=".json,application/json" hidden multiple aria-label="选择世界书文件"
          onChange={(e) => { const files = Array.from(e.currentTarget.files ?? []); e.currentTarget.value = ''; void importFiles(files); }} />
        <input ref={slotFileInput} type="file" accept=".json,application/json" hidden aria-label="选择主书替换文件"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0], target = importTarget.current;
            e.currentTarget.value = '';
            importTarget.current = undefined;
            if (file && target) void importFiles([file], target);
          }} />
        {books && <span className="muted wb-count">书库 {books.length} 本 · 已启用 {enabledCount} 本{slotBookCount > 0 ? `（含 ${slotBookCount} 本自定义主书）` : ''} · 同时启用上限 {MAX_ENABLED_BOOKS} 本</span>}
      </div>
      <p className="field-hint">可一次选择多个 JSON 文件。主书替换请使用上方对应槽位的单本导入入口，官方主书不计入书库的启用上限。</p>
      {!openIssue && message && <Feedback role={message.level === 'err' ? 'alert' : 'status'} level={message.level} className="field-hint">{message.text}</Feedback>}
      <ImportResults results={importResults} />
      {openIssue && !books?.length ? null : books === null ? <p className="muted">正在读取书库…</p> : books.length === 0 && !removedDuringEdit ? (
        <p className="wb-empty muted">还没有导入任何世界书。</p>
      ) : (
        <div className="wb-layout" data-view={selected ? 'detail' : 'list'}>
          <ul className="wb-list" aria-label="已导入的世界书">
            {books.map((item) => (
              <li key={item.book.bookId} className="wb-item" data-enabled={item.enabled || undefined} data-selected={item.book.bookId === selected || undefined}>
                <button className="wb-info" onClick={() => select(item.book.bookId)} aria-current={item.book.bookId === selected || undefined}>
                  <strong>{item.book.title}</strong>
                  <small>{selection?.slots.includes(item.book.bookId) ? '当前主世界书' : item.latest?.purpose === 'main' ? '主书候选' : '普通世界书'} · {item.latest ? `${item.latest.entryCount} 条` : '摘要缺失'} · {new Date(item.book.updatedAt).toLocaleDateString('zh-CN')}</small>
                </button>
                <label className="toggle">
                  <input type="checkbox" checked={item.enabled} disabled={busy} aria-label={`启用「${item.book.title}」`}
                    onChange={(e) => void toggle(item, e.target.checked)} />
                </label>
              </li>
            ))}
          </ul>
          <div className="wb-pane" ref={pane}>
            {!selectedItem ? <p className="wb-empty muted wb-pick">选择左侧的一本书，查看和调整它的条目。</p>
              : !release || release.bookId !== selectedItem.book.bookId || (stale && !keepDraft) ? <p className="muted">正在读取条目…</p>
                : <WorldbookBookDetail item={selectedItem} release={release} busy={busy} main={selection?.slots.includes(release.bookId)} injectionDepth={preferences?.injectionDepth} stale={stale} deleted={removedDuringEdit}
                  onSave={(change) => save(selectedItem.book.bookId, release.versionId, change)}
                  onToggleBook={(enabled) => void toggle(selectedItem, enabled)}
                  onDelete={(confirmed) => void remove(confirmed)}
                  onBack={() => select(null)}
                  onDirtyChange={setDirty} />}
          </div>
        </div>
      )}
      <p className="field-hint">
        {'说明：酒馆里的 Sticky / Cooldown（持续、冷却回合）设置会原样保存，但当前版本暂不生效；其余关键词、常驻、概率、分组照常判断。'}
        {'世界书只保存在本机浏览器，不包含在存档备份里。'}
      </p>
    </div>
  );
}
