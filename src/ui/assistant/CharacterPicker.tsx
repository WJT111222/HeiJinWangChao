import { useState } from 'react';
import { assistantName, officialAssistant } from '../../assistant/character';
import type { AssistantProfileState } from '../../assistant/threads';
import { Dialog } from '../Dialog';
import { CharacterEditor } from './CharacterEditor';
import { ChatAvatar } from './CharacterAvatar';
import { Icon } from './Icon';

export function CharacterPicker({ profile, running, onChange, onClose }: {
  profile: AssistantProfileState;
  running: boolean;
  onChange: (state: AssistantProfileState) => Promise<void>;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { custom, active } = profile;
  async function save(state: AssistantProfileState) {
    setBusy(true);
    setError('');
    try {
      await onChange(state);
      onClose();
    } catch {
      setError('未能保存。请检查本机存储空间，若其他页面改过助手，请重新打开后再试。');
      setBusy(false);
    }
  }
  function close() {
    if (!busy) onClose();
  }
  if (editing) return <CharacterEditor custom={custom} busy={busy} error={error} onClose={close}
    onSave={draft => void save({ custom: draft, active: true })} onDelete={() => void save({ active: false })} />;

  function choice(useCustom: boolean) {
    const selected = useCustom === active;
    const role = useCustom ? custom : undefined;
    return <button className="fs-choice" aria-pressed={selected}
      aria-label={useCustom ? '使用自定义助手' : '使用' + officialAssistant.name}
      onClick={() => selected ? close() : void save({ custom, active: useCustom })}>
      <ChatAvatar custom={role} />
      <span><b>{assistantName(role)}</b><small>{role ? '自定义助手' : '官方助手 · ' + officialAssistant.title}</small></span>
      {selected ? <span><Icon name="tick" />使用中</span> : <Icon name="arrow" />}
    </button>;
  }
  return <Dialog className="fs-picker" title="助手与形象" eyebrow="智能助手" seal="伴" mobileVariant="sheet"
    closeLabel="关闭助手选择" onClose={close}>
    <div className="fs-choices" inert={busy}>
      {choice(false)}
      {custom && choice(true)}
      <button className="fs-edit-character" onClick={() => { setError(''); setEditing(true); }}>
        <Icon name={custom ? 'feather' : 'plus'} />{custom ? '编辑自定义助手' : '创建自定义助手'}
      </button>
      <p>两位助手共用 API 设置和当前存档，各自保留独立的会话。角色配置和会话只保存在本机。</p>
      {running && <p role="status">切换或更改当前助手将停止本次任务，已执行的操作仍然保留。</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  </Dialog>;
}
