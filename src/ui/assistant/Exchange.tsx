import { feedbackChoice } from '../../assistant/feedbackIntent';
import type { Receipt, Turn, SourceLayer } from '../../assistant/chatTypes';
import { memo, useRef } from 'react';
import { Icon } from './Icon';
import { assistantName, type CustomAssistant } from '../../assistant/character';
import { AnswerMarkdown } from './AnswerMarkdown';
import { ChatAvatar } from './CharacterAvatar';
import './exchange.css';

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
  const prefix = label + ' · ';
  const title = evidence.title.startsWith(prefix) ? evidence.title.slice(prefix.length) : evidence.title;
  return <details className="assistant-source" data-ref={ref} data-kind={evidence.kind} data-operation={op?.status}>
    <summary tabIndex={0}>
      <span className="fs-source-label">[{ref}] {label}</span>
      <span className="fs-source-title">{title}</span>
      <Icon name="down" />
    </summary>
    <div className="fs-evidence">
      <p>{evidence.excerpt}</p>
      {op?.changes.map(({ path, before, after }, index) => <div className="assistant-change" key={index}>
        <code>{path}</code>
        <span>原值 {show(before)}</span>
        <span>现值 {show(after)}</span>
      </div>)}
      <div className="fs-origin">
        {evidence.references.map((reference, i) => <code key={i}>{reference}</code>)}
        {evidence.owner && <small>存档 {evidence.owner.saveId} · 第 {evidence.owner.turn} 回合 · 版本 {evidence.owner.revision}
          {evidence.owner.draftRevision != null && ' · 草稿 ' + evidence.owner.draftRevision}
          {' · 实例 ' + (evidence.owner.instance ?? evidence.owner.createdAt)}</small>}
        {evidence.readAt && <small>读取于 {new Date(evidence.readAt).toLocaleString()}</small>}
        {evidence.version && <small>V{evidence.version} · 构建 {evidence.buildId} · 目录 {evidence.revision}</small>}
      </div>
    </div>
  </details>;
}

function EvidenceList({ receipts }: { receipts: Receipt[] }) {
  if (!receipts.length) return null;
  const rows = receipts.map(row => <Source key={row.ref} receipt={row} />);
  return <aside className="fs-sources" aria-label="来源与回执">
    <div className="fs-sources-heading"><Icon name="files" />来源与回执<span>{rows.length}</span></div>
    {rows.slice(0, 3)}
    {rows.length > 3 && <details className="fs-more">
      <summary>另有 {rows.length - 3} 条来源与回执 <Icon name="down" /></summary>
      {rows.slice(3)}
    </details>}
  </aside>;
}

export const Exchange = memo(function Exchange({ turn, phone, custom }: { turn: Turn; phone: boolean; custom?: CustomAssistant }) {
  const { answer, question, receipts, requests, usage, status } = turn;
  const localFeedback = !requests && (receipts.some(row => row.tool === 'feedback_submit')
    || (status === 'done' && feedbackChoice(question, assistantName(custom))));
  const ops = receipts.map(row => row.evidence.operation).filter(op => op && !op.replayed);
  const done = ops.filter(op => op?.status === 'applied' || op?.status === 'unchanged').length;
  const reply = useRef<HTMLElement>(null);
  const references = new Set(receipts.map(item => item.ref));
  // A reference is meaningful only within this turn.
  function openSource(ref: string) {
    const source = reply.current?.querySelector<HTMLDetailsElement>('[data-ref="' + ref + '"]');
    if (!source) return;
    const group = source.closest<HTMLDetailsElement>('.fs-more');
    if (group) group.open = true;
    source.open = true;
    source.querySelector('summary')?.focus({ preventScroll: true });
    source.scrollIntoView({ block: 'nearest' });
  }
  const sources = <EvidenceList receipts={receipts} />;
  return <article className="assistant-turn" ref={reply} data-sources={receipts.length > 0}>
    <p className="assistant-question">{question}</p>
    <div className="assistant-reply">
      <div className="assistant-byline">
        <ChatAvatar custom={custom} />
        <strong title={assistantName(custom)}>{assistantName(custom)}</strong>
        <span>{localFeedback ? '本地反馈' : status === 'done' && !receipts.some(r => r.evidence.kind !== 'missing') ? '模型推断 · 无可核实来源' : '模型回答'}</span>
      </div>
      <div className="fs-answer-body">
        {answer && <AnswerMarkdown answer={answer} cite={text => text.split(/(\[K\d+\])/g).map((part, i) => {
          if (!(i % 2) || !references.has(part.slice(1, -1))) return part;
          return <button type="button" className="fs-citation" key={i} title={'查看来源 ' + part}
            onClick={() => openSource(part.slice(1, -1))}>{part}</button>;
        })} />}
        {status === 'running' && <span className="fs-thinking" role="status"><Icon name="star" />
          {localFeedback ? '正在处理本次反馈' : answer ? '正在回复' : receipts.length ? '正在整理资料' : '正在查询'}
          {!localFeedback && receipts.length > 0 && ' · 已收到 ' + receipts.length + ' 条记录'}…
        </span>}
        {ops.length > 0 && status !== 'running' && <p className="assistant-outcome" data-complete={done === ops.length}>
          <Icon name={done === ops.length ? 'tick' : 'warning'} />已核实完成或无需变更 {done} / {ops.length} 项
          {ops.length > done && '，其余请查看操作回执，实际结果以回执为准'}
          {status === 'stopped' && '。后续步骤已停止'}
        </p>}
        {status === 'failed' && <p role="alert"><Icon name="warning" />{turn.error}</p>}
        {status === 'stopped' && <p role="status">已停止{answer && '，仅保留部分回复'}{turn.error && ' · ' + turn.error}</p>}
        {phone && sources}
        {requests > 0 && <details className="assistant-stats">
          <summary>{requests} 次模型请求<Icon name="down" /></summary>
          <div>{usage?.inputTokens != null && ` · 输入 ${usage.inputTokens}`}
            {usage?.outputTokens != null && ` · 输出 ${usage.outputTokens}`}
            {usage?.totalTokens != null && ` · 共 ${usage.totalTokens} Token`}
            {turn.model && <span>{turn.model}</span>}
          </div>
        </details>}
      </div>
    </div>
    {!phone && sources}
  </article>;
});
