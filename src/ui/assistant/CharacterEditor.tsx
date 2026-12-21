import { useEffect, useRef, useState } from 'react';
import { emptyAssistant, type CustomAssistant } from '../../assistant/character';
import { checkDimensions, maxPictureBytes } from '../../services/images/raster';
import { Dialog } from '../Dialog';
import { useDesktopFeedback } from '../Feedback';
import { CharacterAvatar } from './CharacterAvatar';
import { Icon } from './Icon';
import './character-editor.css';

const prompts = [
  ['identity', '身份认知', '你是谁？你和玩家、主角、游戏世界是什么关系？'],
  ['persona', '人格设定', '你如何看待事情、做出判断，又如何与玩家相处？'],
  ['language', '语言习惯', '你怎样称呼玩家？常用什么语气和措辞？'],
] as const;

type EditorProps = {
  custom?: CustomAssistant;
  onSave: (draft: CustomAssistant) => void;
  onDelete: () => void;
  onClose: () => void;
  busy: boolean;
  error: string;
};

export function CharacterEditor({ custom, onSave, onDelete, onClose, busy, error }: EditorProps) {
  const desktop = useDesktopFeedback();
  const [draft, setDraft] = useState(() => custom ?? emptyAssistant());
  const [confirming, setConfirming] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [imageError, setImageError] = useState('');
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const page = body.current!;
    const observer = new ResizeObserver(() => {
      page.querySelector('input:focus, textarea:focus')?.scrollIntoView({ block: 'nearest' });
    });
    observer.observe(page);
    return () => observer.disconnect();
  }, []);

  function patch(fields: Partial<CustomAssistant>) {
    setDraft(previous => ({ ...previous, ...fields }));
  }

  async function upload(file: File) {
    setImageError('');
    setUploading(true);
    try {
      if (file.size > maxPictureBytes) throw new Error('单张图片上限为 16 MiB');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const avatar = new Blob([bytes], { type: checkDimensions(bytes) });
      if (typeof createImageBitmap === 'function') (await createImageBitmap(avatar)).close();
      patch({ avatar });
    } catch (cause) {
      setImageError(cause instanceof Error && !(cause instanceof DOMException) ? cause.message : '无法读取头像，请换一张图片。');
    } finally {
      setUploading(false);
    }
  }

  const picture = <div className="fs-editor-portrait"><CharacterAvatar custom={draft} /></div>;
  const photoActions = <div className="fs-photo-actions">
    <label>
      {uploading ? '读取中…' : draft.avatar ? '更换头像' : '上传头像'}
      <input type="file" aria-label="上传头像" accept="image/png,image/jpeg,image/webp,image/gif" disabled={uploading}
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void upload(file);
        }} />
    </label>
    {draft.avatar && <button disabled={uploading} onClick={() => { patch({ avatar: undefined }); setImageError(''); }}>移除头像</button>}
  </div>;
  const name = <label className="fs-editor-field">助手名称
    <input aria-label="助手名称" placeholder="自定义助手" value={draft.name} onChange={event => patch({ name: event.target.value })} />
  </label>;
  const remove = custom && <button className="fs-editor-delete" onClick={() => setConfirming(true)}>
    <Icon name="clear" />删除自定义助手
  </button>;

  return <Dialog title={custom ? '编辑自定义助手' : '创建自定义助手'} closeLabel="关闭助手编辑" onClose={onClose}
    className="fs-character-editor" seal="设" eyebrow="智能助手 · 角色设定" mobileVariant="sheet" sheetFull fitVisualViewport>
    <div className="fs-editor-page" ref={body} inert={busy || confirming}>
      <section className="fs-editor-profile">
        {desktop ? <>{picture}{photoActions}{name}</> : <div className="fs-editor-mobile-id">
          {picture}<div>{name}{photoActions}</div>
        </div>}
        {imageError && <p role="alert">{imageError}</p>}
        <label className="fs-editor-field">初始问候语
          <textarea aria-label="初始问候语" placeholder="第一次见面时，想对玩家说什么？"
            value={draft.greeting} onChange={event => patch({ greeting: event.target.value })} />
        </label>
        <p>头像与问候语仅在本机展示。名称和角色提示词会随对话发给模型，请勿填入密钥。</p>
      </section>
      <section className="fs-editor-prompts">
        <div className="fs-editor-heading"><Icon name="feather" />角色提示词<small>留空时使用默认设定</small></div>
        {prompts.map(([key, title, hint], index) => <label key={key} className="fs-editor-field">
          <span><i aria-hidden="true">0{index + 1}</i>{title}</span>
          <textarea aria-label={title} value={draft[key]} placeholder={hint}
            onChange={event => patch({ [key]: event.target.value })} />
        </label>)}
        {!desktop && remove}
      </section>
    </div>
    {error && <p role="alert">{error}</p>}
    <footer inert={busy}>
      {confirming ? <>
        <p role="alert">将永久删除本机的自定义助手、头像及其在首页和所有存档中的会话。浮生会话、游戏存档与 API 设置不受影响。</p>
        <button onClick={() => setConfirming(false)}>取消删除</button>
        <button className="fs-editor-delete" onClick={onDelete}>确认删除</button>
      </> : <>
        {desktop && remove}
        <button className="fs-editor-reset" disabled={uploading} onClick={() => {
          setDraft(emptyAssistant(draft.id));
          setImageError('');
        }}><Icon name="retry" />恢复默认配置</button>
        <button className="primary" disabled={uploading} onClick={() => onSave({ ...draft, revision: crypto.randomUUID() })}>
          {busy ? '正在保存…' : '保存并使用'}
        </button>
      </>}
    </footer>
  </Dialog>;
}
