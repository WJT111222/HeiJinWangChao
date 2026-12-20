import { useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { SaveRepository } from '../../services/storage/saveRepository';
import type { WorkflowView } from '../../assistant/readContext';
import type { Receipt, Turn, SourceLayer } from '../../assistant/chatTypes';
import type { AssistantScope } from '../../assistant/threads';
import type { Settings } from '../settings/model';
import { Dialog } from '../Dialog';
import { useAssistant } from './useAssistant';
import { AssistantApiSettings } from './AssistantApiSettings';
import { Introduction } from './Introduction';
import portrait from './art/fusheng.webp';
import './assistant.css';

const layers: Record<SourceLayer, string> = {
  operation: '操作记录', save: '正式存档', history: '历史剧情', memory: '记忆', diary: '归档日记', candidate: '未结算候选',
  diagnostic: '运行诊断', request: '请求记录', worldbook: '世界书', settings: '当前配置', conversation: '以往讨论',
};

const statuses = {
  applied: '已执行', unchanged: '未变更', partial: '部分完成', failed: '未完成',
  unknown: '结果待核实', pending: '执行中', skipped: '未执行',
};

function show(value: unknown) {
  return value === undefined ? '未设置' : typeof value === 'string' && value ? value : JSON.stringify(value);
}

function Source({ receipt }: { receipt: Receipt }) {
  const { evidence, ref } = receipt;
  const op = evidence.operation;
  const label = op ? (op.replayed ? '复用回执 · ' : '') + statuses[op.status] : evidence.kind === 'missing' ? '缺少证据' : evidence.kind === 'live' ? (evidence.layer ? layers[evidence.layer] : '实时信息')
    : evidence.historical ? '历史或参考资料' : '官方资料';
  const title = evidence.title.startsWith(label + ' · ') ? evidence.title.slice(label.length) : ' ' + evidence.title;
  return <details className="assistant-source" data-kind={evidence.kind} data-operation={op?.status}>
    <summary><span>[{ref}] {label}</span>{title}</summary>
    <div>
      <p>{evidence.excerpt}</p>
      {op?.changes.map(({ path, before, after }, index) => <div className="assistant-change" key={index}>
        <code>{path}</code>
        <span>原值 {show(before)}</span>
        <span>现值 {show(after)}</span>
      </div>)}
      {evidence.references.map((reference, i) => <code key={i}>{reference}</code>)}
      {evidence.owner && <small>存档 {evidence.owner.saveId} · 第 {evidence.owner.turn} 回合 · 版本 {evidence.owner.revision}
        {evidence.owner.draftRevision != null && ' · 草稿 ' + evidence.owner.draftRevision}
        {' · 实例 ' + (evidence.owner.instance ?? evidence.owner.createdAt)}</small>}
      {evidence.readAt && <small>读取于 {new Date(evidence.readAt).toLocaleString()}</small>}
      {evidence.version && <small>V{evidence.version} · 构建 {evidence.buildId} · 目录 {evidence.revision}</small>}
    </div>
  </details>;
}

function Exchange({ turn }: { turn: Turn }) {
  const { answer, question, receipts, requests, usage, status } = turn;
  const ops = receipts.map(row => row.evidence.operation).filter(op => op && !op.replayed);
  const done = ops.filter(op => op?.status === 'applied' || op?.status === 'unchanged').length;
  return <article className="assistant-turn">
    <p className="assistant-question">{question}</p>
    <div className="assistant-reply">
      <div className="assistant-byline">
        <span className="assistant-avatar"><img src={portrait} alt="" width="1024" height="1536" /></span>
        <strong>浮生</strong>
        <span>{status === 'done' && !receipts.some(r => r.evidence.kind !== 'missing') ? '模型推断 · 无可核实来源' : '模型回答'}{turn.model && ' · ' + turn.model}</span>
      </div>
      {receipts.map(receipt => <Source key={receipt.ref} receipt={receipt} />)}
      {ops.length > 0 && status !== 'running' && <p className="assistant-outcome">
        已核实完成或无需变更 {done} / {ops.length} 项
        {ops.length > done && '，其余请查看操作回执，实际结果以回执为准'}
        {status === 'stopped' && '。后续步骤已停止'}
      </p>}
      {answer && <p className="assistant-answer">{answer}</p>}
      {status === 'failed' && <p role="alert">{turn.error}</p>}
      {status === 'stopped' && <p role="status">已停止{answer && '，仅保留部分回复'}{turn.error && ' · ' + turn.error}</p>}
      {status === 'running' && <span role="status">{answer ? '正在回复…' : receipts.length ? '正在整理资料…' : '正在查询…'}</span>}
      {requests > 0 && <div className="assistant-stats">
        {requests} 次模型请求{usage?.inputTokens != null && ` · 输入 ${usage.inputTokens}`}
        {usage?.outputTokens != null && ` · 输出 ${usage.outputTokens}`}
        {usage?.totalTokens != null && ` · 共 ${usage.totalTokens} Token`}
      </div>}
    </div>
  </article>;
}

export function AssistantDialog({ scope, settings, repository, workflow, actions, onClose }: {
  actions: import('../../assistant/actions').ActionHost; repository?: SaveRepository; workflow: RefObject<WorkflowView | undefined>;
  scope: AssistantScope; settings: Settings; onClose: () => void;
}) {
  const [apiOpen, setApiOpen] = useState(false);
  const chat = useAssistant(scope, settings, { repository, actions, get workflow() { return workflow.current; } });
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(true);
  const id = chat.current?.id;
  useLayoutEffect(() => { follow.current = true; }, [id]);
  useLayoutEffect(() => {
    if (list.current && !chat.current) list.current.scrollTop = 0;
    else if (follow.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [chat.current]);

  return <><Dialog title="智能助手" seal="浮" eyebrow={scope ? '当前存档 · 独立会话' : '游戏首页 · 独立会话'}
    className="assistant-dialog" mobileVariant="sheet" sheetFull fitVisualViewport
    headerAction={<button type="button" className="assistant-api-open" aria-haspopup="dialog"
      onClick={() => setApiOpen(true)}>API 设置</button>}
    closeLabel="关闭智能助手" onClose={onClose}>
    <nav aria-label="助手会话" className="assistant-toolbar">
      <select aria-label="历史会话" value={id ?? ''} disabled={!chat.ready} onChange={event => chat.select(event.target.value)}>
        <option value="">新会话</option>
        {chat.threads.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}
      </select>
      <button disabled={!chat.ready} onClick={() => chat.select('')}>新建会话</button>
      <button disabled={!id} onClick={chat.clear}>清除会话</button>
    </nav>
    {chat.clearError && <p role="alert">未能清除本地记录，可以从历史会话中再次选择清除。</p>}
    {chat.memoryOnly && <p role="alert">会话存储不可用，部分更改可能无法在刷新后保留。</p>}
    <div className="assistant-transcript" ref={list} aria-label="对话记录" onScroll={event => {
      const node = event.currentTarget;
      follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 50;
    }}>
      {!chat.ready ? <p role="status">正在读取会话…</p> : !chat.current ? <Introduction inGame={!!scope} onPick={text => {
        chat.setInput(text);
        input.current?.focus();
      }} /> : chat.current.turns.map(turn => <Exchange key={turn.id} turn={turn} />)}
    </div>
    <div className="assistant-compose">
      {chat.resume && <div className="assistant-repeat" role="status">
        <span>已查 {chat.current?.turns.at(-1)?.receipts.length} 项，重复调用没有新结果。继续会再次调用模型。</span>
        <button onClick={chat.resume}>继续分析</button>
      </div>}
      <div className="assistant-controls">
        <span title={chat.model}>{chat.model}</span>
        <label><input type="checkbox" checked={chat.stream} disabled={chat.busy}
          onChange={event => chat.setStream(event.target.checked)} />流式</label>
        <select aria-label="工具协议" value={chat.native ? 'native' : 'text'} disabled={chat.busy}
          onChange={event => chat.setNative(event.target.value === 'native')}>
          <option value="text">兼容文本</option>
          <option value="native">原生工具</option>
        </select>
      </div>
      <textarea aria-label="向助手提问" placeholder={scope ? "问问浮生… 可用 @归档日记 或 @请求原文 指定本次资料" : "问问浮生，或继续上一段讨论…"} rows={2}
        disabled={!chat.ready} ref={input} value={chat.input} onChange={event => chat.setInput(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
            event.preventDefault();
            follow.current = true;
            void chat.send();
          }
        }} />
      <div className="assistant-actions">
        <small>讨论不会写入剧情，明确委托可直接执行。问答和所查资料将发给模型，生成与恢复可能计费。勿输入密钥。</small>
        {chat.busy ? <button className="primary" onClick={chat.stop}>停止生成</button> : <>
          {chat.current && <button onClick={() => { follow.current = true; void chat.send(true); }}>重新生成</button>}
          <button className="primary" disabled={!chat.input.trim()} onClick={() => {
            follow.current = true;
            void chat.send();
          }}>发送</button>
        </>}
      </div>
    </div>
  </Dialog>
  {apiOpen && <AssistantApiSettings timeoutSeconds={settings.runtime.timeoutSeconds}
    onClose={() => { setApiOpen(false); chat.refreshModel(); }} />}
  </>;
}
