import { useEffect, useRef, useState } from 'react';
import type { GameState } from '../../domain/state';
import type { TurnDraft } from '../../domain/drafts';
import { awaitingPlayerAction } from '../../domain/turnCommit';
import { storyPartialVisible } from '../../domain/storyContinuation';
import type { SaveRepository, TurnUndoResult } from '../../services/storage/saveRepository';
import type { UndoStatus } from '../../services/storage/turnUndo';
import { DataError } from '../../domain/common';
import { Feedback, useDesktopFeedback } from '../Feedback';
import { ChatTimelineChoice } from '../phone/ChatTimelineChoice';
import { Dialog } from '../Dialog';
import { withHeldStageLock } from '../../workflows/stageGuard';

export function TurnUndoControl({ repository, state, draft, busy, input, onInput, onUndone, onDraftSaved, instance, cancelMemory, onNotice, compact=false }: {
  repository: SaveRepository; state: GameState; draft?: TurnDraft; busy: boolean; input: string;
  onInput: (value: string) => void; onUndone: (result: TurnUndoResult) => void; onDraftSaved: (draft: TurnDraft) => void; instance: string | null;
  cancelMemory: () => void; onNotice: (message: string) => void; compact?:boolean;
}) {
  const desktop = useDesktopFeedback();
  const [status, setStatus] = useState<UndoStatus>();
  const [confirm, setConfirm] = useState(false);
  const [discardConfirm, setDiscardConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [chatChoice,setChatChoice] = useState<'discard'|'keep'>('discard');
  const [error, setError] = useState('');
  const active = useRef(false), operation = useRef<string | undefined>(undefined);
  const current = useRef({ input, onInput, onUndone, onDraftSaved }); current.current = { input, onInput, onUndone, onDraftSaved };
  const initialized = useRef(false);
  useEffect(() => {
    onNotice(error || (status?.notice ? `回合已正式保存；${status.notice === 'legacy_write'
      ? '独立状态修改后，旧恢复点已失效。' : '受存储容量限制，本回合不支持撤回。'}` : ''));
  }, [error, status, onNotice]);
  useEffect(() => {
    let disposed = false;
    void repository.undoStatus(state.saveId).then(next => {
      if (disposed) return;
      setStatus(next);
      setError('');
      if (!initialized.current && !current.current.input) current.current.onInput(next.input);
      initialized.current = true;
    }).catch(() => { if (!disposed) { setStatus(undefined); setError('无法读取撤回记录，请重新读取存档。'); } });
    return () => { disposed = true; };
  }, [repository, state.saveId, state.revision]);
  useEffect(() => {
    if (!status?.memoryPaused || !draft || !awaitingPlayerAction(state, draft) || input === status.input) return;
    let disposed = false;
    const timer = setTimeout(() => {
      void repository.saveUndoInput(draft, input).catch(() => {
        if (!disposed) setError('回填文字修改未保存，请保留输入并重新读取存档。');
      });
    }, 250);
    return () => { disposed = true; clearTimeout(timer); };
  }, [repository, draft, state, input, status]);
  async function undo() {
    if (busy || active.current || !status?.available) return;
    active.current = true; setSaving(true); setError(''); cancelMemory();
    operation.current ??= `undo-${crypto.randomUUID()}`;
    try {
      const result = await repository.undoTurn({ saveId: state.saveId, expectedRevision: state.revision,
        expectedDraft: draft, chatChoice, operationId: operation.current });
      current.current.onUndone(result);
      setConfirm(false);
    } catch (failure) {
      // A rejected/stale confirmation is not proof that the previously displayed
      // checkpoint is still available. Reload before authorizing another undo.
      if (failure instanceof DataError && failure.code === 'PHONE_TIMELINE') { setError(failure.message); return; }
      setStatus(undefined);
      setError(failure instanceof DataError && ['REVISION_CONFLICT', 'DRAFT_CONFLICT', 'STORY_BUSY'].includes(failure.code)
        ? '存档或草稿正在另一处操作，请重新读取后再撤回。'
        : '撤回未完成，存档未部分修改。请重新读取存档后检查恢复点。');
    } finally { active.current = false; setSaving(false); }
  }
  // 未完成的回合：只舍弃本回合的草稿（正文、候选、已生成变量），不回到上一回合，原行动回填到输入框。
  async function discardTurn() {
    if (busy || active.current || !draft || draft.turnKind !== 'regular') return;
    active.current = true; setSaving(true); setError('');
    try {
      const restored = await withHeldStageLock(state.saveId, async () => {
        await repository.deleteDraft(state.saveId, draft.draftRevision, draft, instance);
        return repository.loadDraft(state.saveId);
      });
      if (restored) current.current.onDraftSaved(restored);
      if (draft.userInput) current.current.onInput(draft.userInput);
      setDiscardConfirm(false);
    } catch (failure) {
      setError(failure instanceof DataError && ['DRAFT_CONFLICT', 'REVISION_CONFLICT', 'STORY_BUSY'].includes(failure.code)
        ? '草稿或存档正在另一处操作，请重新读取后再舍弃。'
        : '舍弃未完成，草稿未改变。请重新读取存档后再试。');
    } finally { active.current = false; setSaving(false); }
  }
  const unfinished = draft !== undefined && draft.turnKind === 'regular' && !awaitingPlayerAction(state, draft);
  if (unfinished) return <>
    <button aria-label={compact?'舍弃本回合':undefined} disabled={busy || saving} title="舍弃这一回合未完成的正文和已生成的变量；不撤回上一回合，原行动回填到输入框"
      onClick={() => {setError(''); setDiscardConfirm(true);}}>{compact?<span aria-hidden="true">舍</span>:<>舍弃</>}</button>
    {discardConfirm && <Dialog paperPalette tone="paper" title="舍弃本回合" small mobileVariant="confirm" feedback="warn" seal="舍"
      onClose={() => { if (!saving) setDiscardConfirm(false); }}>
      <p>舍弃这一回合未完成的正文、候选和已生成的变量。</p>
      <ul className="dialog-consequences">
        <li>不撤回上一回合，已结算的剧情和状态保持不变。</li>
        <li>原行动回填到输入框，可以重新发送。</li>
        <li>待结算的聊天和私信会保留。</li>
        {input && <li>输入框现有文字会被原行动替换。</li>}
      </ul>
      {error && <Feedback level="err" role="alert">{error}</Feedback>}
      <div className="button-row feedback-dialog-actions">
        <button disabled={saving} onClick={() => setDiscardConfirm(false)}>保留当前回合</button>
        <button className="feedback-danger" disabled={busy || saving} onClick={() => void discardTurn()}>{saving ? '正在舍弃…' : '确认舍弃'}</button>
      </div>
    </Dialog>}
  </>;
  const reason = !status ? '正在检查恢复点' : status.unavailable === 'opening' ? '开局不可撤回'
    : status.unavailable === 'chain' ? '恢复点不连续，请重新读取存档' : '没有可靠的回合恢复点';
  return <>
    <button aria-label={compact?`撤回${status?.available?`（${status.available}）`:""}`:undefined} disabled={busy || saving || !status?.available} title={status?.available ? `可连续撤回 ${status.available} 回合` : reason}
      onClick={() => {setChatChoice('discard'); setConfirm(true);}}>{compact?<span aria-hidden="true">撤</span>:<>撤回{status?.available ? `（${status.available}）` : ''}</>}</button>
    {confirm && <Dialog paperPalette tone="paper" title="撤回上一回合" small mobileVariant="confirm" footer={<button disabled={saving} onClick={()=>setConfirm(false)}>保留当前回合</button>} feedback="warn" seal="撤" onClose={() => { if (!saving) setConfirm(false); }}>
      {desktop ? <><p>恢复到第 {state.turnNumber - 1} 回合结束，回填原行动。</p><ul className="dialog-consequences"><li>已撤回的剧情无法重做；此操作不调用 AI。</li>
        {draft && !awaitingPlayerAction(state, draft) && <li>当前未结算草稿会被丢弃。</li>}
        {storyPartialVisible(draft) && <li>这会连上一回合一起撤回。如果只是不想要那段没写完的正文，请用阅读区的「放弃这段」。</li>}
        {input && <li>输入框现有文字会被本次回填替换。</li>}</ul></> : <><p>恢复到第 {state.turnNumber - 1} 回合结束，回填原行动。</p><ul className="dialog-consequences"><li>已撤回的剧情无法重做；此操作不调用 AI。</li>
      {draft && !awaitingPlayerAction(state, draft) && <li>当前未结算草稿会被丢弃。</li>}
        {storyPartialVisible(draft) && <li>这会连上一回合一起撤回。如果只是不想要那段没写完的正文，请用阅读区的「放弃这段」。</li>}
      {input && <li>输入框现有文字会被本次回填替换。</li>}</ul>
</>}
      {Boolean(draft?.phonePending?.length) && <ChatTimelineChoice value={chatChoice} onChange={setChatChoice}/>}
      {desktop && error && <Feedback level="err" role="alert">{error}</Feedback>}
      <div className="button-row feedback-dialog-actions">
        {desktop&&<button disabled={saving} onClick={() => setConfirm(false)}>保留当前回合</button>}
        <button className="feedback-danger" disabled={busy || saving} onClick={() => void undo()}>{saving ? '正在撤回…' : '确认撤回'}</button>
      </div>
      {!desktop && error && <p role="alert">{error}</p>}
    </Dialog>}
  </>;
}
