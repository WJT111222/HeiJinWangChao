import { useId, useState } from 'react';
import { Dialog } from '../Dialog';
import { Feedback, useDesktopFeedback } from '../Feedback';
import './player-instructions.css';

export function PlayerInstructionsEditor({ value, onSave, onClose }: {
  value: string;
  onSave: (value: string, original: string) => void;
  onClose: () => void;
}) {
  const [original] = useState(value);
  const [text, setText] = useState(value);
  const [saveFailed, setSaveFailed] = useState(false);
  const desktop = useDesktopFeedback();
  const hint = useId();
  function save() {
    try {
      onSave(text, original);
      onClose();
    } catch {
      setSaveFailed(true);
    }
  }
  const actions = <div className="dialog-actions player-instructions-actions">
    <button type="button" onClick={() => setText('')}>清空</button>
    <button type="button" onClick={onClose}>取消</button>
    <button type="button" className="primary" onClick={save}>保存</button>
  </div>;
  return <Dialog paperPalette tone="paper" title="玩家长期指令" seal="令" eyebrow="WRITING" closeLabel="关闭玩家长期指令"
    mobileVariant="sheet" fitVisualViewport className="player-instructions-dialog" onClose={onClose}
    footer={desktop ? undefined : actions}>
    <p id={hint}>自定义 AI 在原生正文生成中持续遵循的要求。所有存档共享，保存后在下一次原生正文生成时生效。文学预设不受此设置影响。</p>
    <textarea aria-label="长期指令内容" aria-describedby={hint} rows={9} value={text}
      placeholder="例如：正文结尾自然收束，不要向玩家提问，不要罗列下一步行动选项。减少重复描写，人物对白更加自然。"
      onChange={event => setText(event.currentTarget.value)} />
    {saveFailed && <Feedback level="err" role="alert">长期指令保存失败，请检查浏览器存储权限后重试。</Feedback>}
    {desktop && actions}
  </Dialog>;
}
