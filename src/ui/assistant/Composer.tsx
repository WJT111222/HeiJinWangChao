import type { ReactNode, RefObject } from 'react';
import { FeedbackReminder } from './FeedbackReminder';
import { feedbackChoice } from '../../assistant/feedbackIntent';
import { Icon } from './Icon';
import type { useAssistant } from './useAssistant';

type Chat = ReturnType<typeof useAssistant>;
type ComposerProps = {
  chat: Chat; input: RefObject<HTMLTextAreaElement | null>; send: (retry?: boolean) => void; inGame: boolean;
};

function Draft({ chat, input, send, inGame }: ComposerProps) {
  return <textarea aria-label="向助手提问" placeholder={chat.pendingFeedback ? '输入「不带正文」或「取消反馈」' : inGame ? '问' + chat.name + '… @归档日记 / @请求原文' : '和' + chat.name + '聊聊…'}
    rows={2} disabled={!chat.ready} ref={input} value={chat.input} onChange={event => {
      chat.pendingFeedback?.typing(Boolean(event.target.value));
      chat.setInput(event.target.value);
    }}
    onCompositionStart={() => chat.pendingFeedback?.typing(true)}
    onCompositionEnd={event => chat.pendingFeedback?.typing(Boolean(event.currentTarget.value))}
    onKeyDown={event => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
        event.preventDefault();
        send();
      }
    }} />;
}

const permissionCopy = {
  delegated: { label: '委托模式', description: '浮生依照你的明确委托执行操作，未经委托不主动修改存档。' },
  autonomous: { label: '自主模式', description: '浮生可以自行判断并修改存档，无需逐项取得授权。' },
};

function Controls({ chat }: { chat: Chat }) {
  return <div className="assistant-controls">
    <label><input type="checkbox" checked={chat.stream} disabled={chat.busy}
      onChange={event => chat.setStream(event.target.checked)} />流式</label>
    <label className="fs-format">
      <select aria-label="工具协议" value={chat.native ? 'native' : 'text'} disabled={chat.busy}
        onChange={event => chat.setNative(event.target.value === 'native')}>
        <option value="text">兼容文本</option>
        <option value="native">原生工具</option>
      </select>
      <Icon name="down" />
    </label>
    {!chat.custom && <button type="button" className="fs-permission" disabled={chat.busy}
      aria-pressed={chat.permission === 'autonomous'} aria-description={permissionCopy[chat.permission].description}
      title={permissionCopy[chat.permission].description} onClick={chat.togglePermission}>
      {permissionCopy[chat.permission].label}
    </button>}
  </div>;
}

function Retry({ chat, send }: ComposerProps) {
  return chat.current && !chat.busy && <button className="fs-retry" aria-label="重新生成" title="重新生成" onClick={() => send(true)}>
    <Icon name="retry" /><span>重新生成</span>
  </button>;
}

function Submit({ chat, send }: ComposerProps) {
  return chat.busy && !chat.pendingFeedback ? <button className="primary fs-stop" onClick={chat.stop} aria-label="停止生成">
    <Icon name="stop" /><span>停止生成</span>
  </button> : <button className="primary" disabled={chat.pendingFeedback ? !feedbackChoice(chat.input, chat.name) : !chat.input.trim()} title="发送（Ctrl / ⌘ + Enter）"
    aria-label="发送" onClick={() => send()}><span>发送</span><Icon name="rise" /></button>;
}

function Resume({ chat }: { chat: Chat }) {
  if (chat.pendingFeedback) return <FeedbackReminder pending={chat.pendingFeedback} />;
  return chat.resume && <div className="assistant-repeat" role="status">
    <span>已查 {chat.current?.turns.at(-1)?.receipts.length} 项，重复调用没有新结果。继续会再次调用模型。</span>
    <button onClick={chat.resume}>继续分析</button>
  </div>;
}

function Notice({ chat }: { chat: Chat }) {
  if (chat.pendingFeedback) return null;
  const description = chat.custom ? '讨论不会写入剧情，明确委托可直接执行。' : permissionCopy[chat.permission].description;
  return <small className="fs-notice"><Icon name="notice" /><span>{description}问答和所查资料将发给模型，生成与恢复可能计费。勿输入密钥。</span></small>;
}

export function PhoneComposer({ latest, ...props }: ComposerProps & { latest: ReactNode }) {
  return <footer className="assistant-compose fs-pocket">
    <Resume chat={props.chat} />
    <div className="fs-tools"><Controls chat={props.chat} />{latest}<Retry {...props} /></div>
    <div className="fs-writing"><Draft {...props} /><Submit {...props} /></div>
    <Notice chat={props.chat} />
  </footer>;
}

export function DesktopComposer(props: ComposerProps) {
  return <footer className="assistant-compose fs-inkwell">
    <Resume chat={props.chat} />
    <div className="fs-writing">
      <Draft {...props} />
      <div className="fs-tools">
        <Controls chat={props.chat} />
        <Retry {...props} />
        <Submit {...props} />
      </div>
    </div>
    <Notice chat={props.chat} />
  </footer>;
}
