import { useEffect, useState } from 'react';
import { Dialog } from '../Dialog';
import { useDesktopFeedback } from '../Feedback';

export function PromptModuleEditor({ title, current, official, onSave, onClose, onDirty }: {
  title: string;
  current: string;
  official: string;
  onSave: (text: string) => void;
  onClose: () => void;
  onDirty: (dirty: boolean) => void;
}) {
  const [text, setText] = useState(current);
  const [issue, setIssue] = useState('');
  const desktop = useDesktopFeedback();
  useEffect(() => onDirty(text !== current), [text, current, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);
  function save() {
    try { onSave(text); onClose(); }
    catch { setIssue('浏览器未能保存提示词，编辑内容仍可继续修改。'); }
  }
  const actions = <div className="dialog-actions pm-editor-actions">
    <button type="button" onClick={onClose}>取消修改</button>
    <button type="button" className="primary" onClick={save}>保存修改</button>
  </div>;
  return <Dialog title={title} className="pm-content-editor" mobileVariant="sheet" fitVisualViewport
    footer={desktop ? undefined : actions} closeLabel="关闭提示词编辑" onClose={onClose}>
    <div className="pm-editor-fields">
      <textarea rows={15} aria-label="自定义提示词正文" value={text} onChange={event => setText(event.target.value)} />
      {text !== current && <p>尚未保存</p>}
      {issue && <p role="alert">{issue}</p>}
      <details><summary>官方原文</summary><pre tabIndex={0}>{official}</pre></details>
      {desktop && actions}
    </div>
  </Dialog>;
}
