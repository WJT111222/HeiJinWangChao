import { useEffect, useRef, useState } from 'react';
import { Dialog } from '../Dialog';
import { useDesktopFeedback } from '../Feedback';

function PromptTokens({ text }: { text: string }) {
  return text.split(/(\{\{[^{}\r\n]+\}\})/gu).map((part, i) =>
    i % 2 === 1 ? <mark key={i}>{part}</mark> : part);
}

export function PromptModuleEditor({ title, stages, current, official, onSave, onClose, onDirty }: {
  title: string;
  stages?: string;
  current: string;
  official: string;
  onSave: (text: string) => void;
  onClose: () => void;
  onDirty: (dirty: boolean) => void;
}) {
  const [text, setText] = useState(current);
  const [issue, setIssue] = useState('');
  const highlight = useRef<HTMLPreElement>(null);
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
  return <Dialog paperPalette title={title} tone="paper" seal="编" eyebrow="PROMPT EDITOR" className="pm-content-editor" mobileVariant="sheet" fitVisualViewport
    footer={desktop ? undefined : actions} closeLabel="关闭提示词编辑" onClose={onClose}>
    <div className="pm-editor-fields">
      {stages && <p className="pm-editor-stages">适用阶段 · {stages}</p>}
      <div className="pm-editor-meta"><span>{Array.from(text).length.toLocaleString('zh-CN')} 字</span>
        {text !== current && <strong className="pm-editor-dirty">尚未保存</strong>}
      </div>
      <div className="pm-code-input">
        <pre ref={highlight} aria-hidden="true" className="pm-code-text pm-code-highlights"><PromptTokens text={text} />{'\n'}</pre>
        <textarea rows={15} aria-label="自定义提示词正文" className="pm-code-text" value={text}
          onScroll={event => { if (highlight.current) highlight.current.scrollTop = event.currentTarget.scrollTop; }}
          onChange={event => setText(event.target.value)} />
      </div>
      {issue && <p role="alert">{issue}</p>}
      <details><summary>官方原文</summary><pre className="pm-code-text pm-code-original" tabIndex={0}><PromptTokens text={official} /></pre></details>
      {desktop && actions}
    </div>
  </Dialog>;
}
