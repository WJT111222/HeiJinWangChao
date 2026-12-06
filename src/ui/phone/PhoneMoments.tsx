import { DialogHeading } from '../DialogHeading';
import { useLayoutEffect, useState, type FormEvent } from 'react';
import { applyMomentActions, partitionMomentActions, type MomentAction, type MomentEdit } from '../../domain/momentActions';
import type { GameState } from '../../domain/state';
import { ImageAvatar } from '../images/ImageGallery';
import { phoneDateTime } from './phoneView';

export type MomentControls = {
  enabled: boolean;
  canEdit: boolean;
  pending: MomentAction[];
  selected?: string;
  change: (edit: MomentEdit) => Promise<void>;
};

type Editor = { kind: 'publish'; id: string; text: string; imageDescription: string }
  | { kind: 'comment'; id: string; momentId: string; text: string };

export function PhoneMoments({ state, controls }: { state: GameState; controls: MomentControls }) {
  const { canEdit, pending, selected } = controls;
  const { eligible, unavailable } = partitionMomentActions(state, pending);
  const posts = [...(applyMomentActions(state, eligible).phone.moments ?? [])].reverse()
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const [editor, setEditor] = useState<Editor>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [deleteId, setDeleteId] = useState<string>();
  useLayoutEffect(() => {
    if (selected) document.getElementById('ph-moment-' + selected)?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  function name(id: string) { return state.npc[id]?.name ?? '联系人'; }

  async function change(edit: MomentEdit, done?: () => void) {
    if (!canEdit || busy) return;
    setBusy(true);
    setFailure('');
    try { await controls.change(edit); done?.(); }
    catch (error) { setFailure(error instanceof Error ? error.message : '操作保存失败，请重试。'); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!editor?.text.trim()) return;
    const edit = editor.kind === 'publish' ? { ...editor, imageDescription: editor.imageDescription.trim() || undefined } : editor;
    void change(edit, () => setEditor(undefined));
  }
  const locked = busy || !canEdit;
  return (
    <div className="ph-moments">
      <button className="ph-moments-publish" disabled={locked}
        onClick={() => setEditor({ kind: 'publish', id: crypto.randomUUID(), text: '', imageDescription: '' })}>
        发朋友圈
      </button>
      {!canEdit && <p className="ph-foot">回合进行中可以查看，等结算后再互动。</p>}
      {failure && <p role="alert">{failure}</p>}
      {editor && <form className="ph-moment-editor" onSubmit={submit}>
        <DialogHeading title={editor.kind === 'publish' ? '发朋友圈' : '写评论'} seal="圈" eyebrow="MOMENTS" level={4}>
          <button type="button" onClick={() => setEditor(undefined)}>取消</button>
        </DialogHeading>
        <label>{editor.kind === 'publish' ? '朋友圈正文' : '评论内容'}
          <textarea value={editor.text} onChange={event => setEditor({ ...editor, text: event.target.value })}
            maxLength={editor.kind === 'publish' ? 280 : 140} rows={3} autoFocus disabled={locked}/>
        </label>
        {editor.kind === 'publish' && <>
          <label>配图描述（可选）
            <input value={editor.imageDescription} onChange={event => setEditor({ ...editor, imageDescription: event.target.value })}
              maxLength={160} disabled={locked}/>
          </label>
          <small>通讯录里的人都能看到。</small>
        </>}
        <div className="ph-moment-actions">
          <button disabled={locked || !editor.text.trim()} type="submit">保存到待结算</button>
        </div>
      </form>}
      {unavailable.length > 0 && <section className="ph-group">
        <h4>待结算 · 动态已不在当前时间线或评论已满</h4>
        {unavailable.map(row => <div key={row.id} className="ph-moment-line">
          <span>{row.kind === 'comment' ? row.text : '点赞变更'}</span>
          <button disabled={locked} onClick={() => void change({ kind: 'remove', id: row.id })}>移除</button>
        </div>)}
      </section>}
      {posts.length === 0 && <p className="ph-foot">还没有朋友圈动态。</p>}
      {posts.map(post => {
        const author = post.author;
        const own = author.kind === 'protagonist';
        const authorName = author.kind === 'formerNpc' ? author.name : own ? state.protagonist.name : name(author.id);
        const initial = Array.from(authorName)[0];
        const staged = eligible.find(row => row.kind === 'publish' && row.id === post.id);
        const pendingLike = eligible.find(row => row.kind === 'like' && row.momentId === post.id);
        return <article key={post.id} id={'ph-moment-' + post.id} className="ph-moment" aria-label={(own ? '我的' : authorName + '的') + '动态'}>
          <header className="ph-moment-header">
            <span className="ph-avatar" aria-hidden="true">{author.kind === 'formerNpc' ? initial :
              <ImageAvatar kind={own ? 'player' : 'npc'} id={author.id}>{initial}</ImageAvatar>}</span>
            <div><b>{authorName}</b>
              <time dateTime={post.at}>{phoneDateTime(post.at)}</time></div>
            {staged && <small className="ph-moment-pending">待结算</small>}
          </header>
          <p>{post.text}</p>
          {post.imageDescription && <p className="ph-moment-image">配图描述 · {post.imageDescription}</p>}
          {post.npcLikes.length > 0 && <small>赞 · {post.npcLikes.map(name).join('、')}</small>}
          <ul className="ph-moment-comments">
            {[...post.npcComments.map((row, index) => ({ ...row, key: 'npc-' + index, author: 'formerName' in row ? row.formerName : name(row.npcId), pending: false })),
              ...(post.playerComments ?? []).map(row => ({ ...row, key: row.id, author: '你', pending: eligible.some(action => action.kind === 'comment' && action.id === row.id) }))]
              .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).map(row => <li key={row.key}>
                <b>{row.author}{'replyToCommentId' in row && row.replyToCommentId ? ' 回复你' : ''}</b> · {row.text}
                {row.pending && <><small className="ph-moment-pending">待结算</small>
                  <button disabled={locked} onClick={() => void change({ kind: 'remove', id: row.key })}>移除评论</button></>}
              </li>)}
          </ul>
          <div className="ph-moment-actions">
            <button disabled={locked} aria-pressed={post.playerLiked ?? false}
              onClick={() => void change({ kind: 'like', id: pendingLike?.id ?? crypto.randomUUID(), momentId: post.id, liked: !post.playerLiked })}>
              {post.playerLiked ? '取消赞' : '赞'}{pendingLike ? ' · 待结算' : ''}
            </button>
            <button disabled={locked} onClick={() =>
              setEditor({ kind: 'comment', id: crypto.randomUUID(), momentId: post.id, text: '' })}>评论</button>
            {staged && <button disabled={locked} onClick={() =>
              setEditor({ kind: 'publish', id: post.id, text: post.text, imageDescription: post.imageDescription ?? '' })}>修改</button>}
            {own && <button disabled={locked} onClick={() =>
              staged ? void change({ kind: 'remove', id: post.id }) : setDeleteId(post.id)}>删除</button>}
          </div>
          {deleteId === post.id && <div className="ph-moment-actions">
            <span>删除这条动态？已经看到的人仍会记得。</span>
            <button disabled={locked} onClick={() => void change({ kind: 'delete', id: post.id }, () => setDeleteId(undefined))}>确认删除</button>
            <button onClick={() => setDeleteId(undefined)}>保留</button>
          </div>}
        </article>;
      })}
    </div>
  );
}
