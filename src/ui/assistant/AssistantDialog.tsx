import { useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { SaveRepository } from '../../services/storage/saveRepository';
import type { WorkflowView } from '../../assistant/readContext';
import { Exchange } from './Exchange';
import type { AssistantScope } from '../../assistant/threads';
import type { Settings } from '../settings/model';
import { Dialog } from '../Dialog';
import { useAssistant } from './useAssistant';
import { AssistantApiSettings } from './AssistantApiSettings';
import { Introduction } from './Introduction';
import { Icon } from './Icon';
import './assistant.css';

export function AssistantDialog({ scope, settings, repository, workflow, actions, onClose }: {
  actions: import('../../assistant/actions').ActionHost; repository?: SaveRepository; workflow: RefObject<WorkflowView | undefined>;
  scope: AssistantScope; settings: Settings; onClose: () => void;
}) {
  const [apiOpen, setApiOpen] = useState(false);
  const chat = useAssistant(scope, settings, { repository, actions, get workflow() { return workflow.current; } });
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(true);
  const [away, setAway] = useState(false);
  const id = chat.current?.id;
  function toLatest() {
    follow.current = true;
    setAway(false);
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }
  useLayoutEffect(toLatest, [id]);
  useLayoutEffect(() => {
    if (follow.current && list.current) list.current.scrollTop = chat.current ? list.current.scrollHeight : 0;
  }, [chat.current]);
  function send(regenerate = false) {
    toLatest();
    void chat.send(regenerate);
  }

  const toolbar = <nav aria-label="助手会话" className="assistant-toolbar">
    <label className="fs-history"><Icon name="history" />
      <select aria-label="历史会话" value={id ?? ''} disabled={!chat.ready} onChange={event => chat.select(event.target.value)}>
        <option value="">历史会话</option>
        {chat.threads.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}
      </select>
      <Icon name="down" />
    </label>
    <button disabled={!chat.ready} onClick={() => chat.select('')}><Icon name="plus" />新建会话</button>
    <button disabled={!id} aria-label="清除会话" title="清除会话" onClick={chat.clear}><Icon name="clear" /><span>清除会话</span></button>
  </nav>;
  return <><Dialog title="智能助手" seal="浮" eyebrow={scope ? '当前存档 · 独立会话' : '游戏首页 · 独立会话'}
    className="assistant-dialog" mobileVariant="sheet" sheetFull fitVisualViewport
    headerAction={<>{toolbar}<button type="button" className="assistant-api-open" aria-haspopup="dialog"
      onClick={() => setApiOpen(true)}><Icon name="settings" />API 设置</button></>}
    closeLabel="关闭智能助手" onClose={onClose}>
    {chat.clearError && <p role="alert">未能清除本地记录，可以从历史会话中再次选择清除。</p>}
    {chat.memoryOnly && <p role="alert">会话存储不可用，部分更改可能无法在刷新后保留。</p>}
    <div className="fs-reading">
      <div className="assistant-transcript" ref={list} role="region" aria-label="对话记录" tabIndex={0} onScroll={event => {
        const node = event.currentTarget;
        follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 50;
        setAway(!follow.current);
      }}>
        {!chat.ready ? <p className="fs-loading" role="status"><Icon name="star" />正在读取会话…</p>
          : !chat.current ? <Introduction inGame={!!scope} onPick={text => {
            chat.setInput(text);
            input.current?.focus();
          }} /> : chat.current.turns.map(turn => <Exchange key={turn.id} turn={turn} />)}
      </div>
      {away && chat.current && <button className="fs-latest" onClick={toLatest}><Icon name="down" />回到最新回复</button>}
    </div>
    <div className="assistant-compose">
      {chat.resume && <div className="assistant-repeat" role="status">
        <span>已查 {chat.current?.turns.at(-1)?.receipts.length} 项，重复调用没有新结果。继续会再次调用模型。</span>
        <button onClick={chat.resume}>继续分析</button>
      </div>}
      <div className="fs-writing">
        <textarea aria-label="向助手提问" placeholder={scope ? "问问浮生… 可用 @归档日记 或 @请求原文 指定本次资料" : "问问浮生，或继续上一段讨论…"} rows={2}
          disabled={!chat.ready} ref={input} value={chat.input} onChange={event => chat.setInput(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }} />
        <div className="assistant-controls">
          <span title={chat.model}><Icon name="model" /><span>{chat.model}</span></span>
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
        </div>
        <div className="assistant-actions">
          {chat.busy ? <button className="primary" onClick={chat.stop}><Icon name="stop" />停止生成</button> : <>
            {chat.current && <button className="fs-retry" aria-label="重新生成" title="重新生成" onClick={() => send(true)}><Icon name="retry" /><span>重新生成</span></button>}
            <button className="primary" disabled={!chat.input.trim()} title="发送（Ctrl / ⌘ + Enter）" onClick={() => send()}>
              发送<Icon name="send" />
            </button>
          </>}
        </div>
      </div>
      <small className="fs-notice"><Icon name="notice" />讨论不会写入剧情，明确委托可直接执行。问答和所查资料将发给模型，生成与恢复可能计费。勿输入密钥。</small>
    </div>
  </Dialog>
  {apiOpen && <AssistantApiSettings timeoutSeconds={settings.runtime.timeoutSeconds}
    onClose={() => { setApiOpen(false); chat.refreshModel(); }} />}
  </>;
}
