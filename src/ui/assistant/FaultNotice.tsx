import { useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { assistantName } from '../../assistant/character';
import type { inspectFault } from '../../assistant/faultRepair';
import type { ReadHost } from '../../assistant/session';
import { readDiagnosticSettings, subscribeDiagnosticSettings, updateDiagnosticSettings } from '../../services/feedback/automatic';
import { feedbackErrorStages } from '../../services/feedback/contract';
import { incidentSummary, previewIncidents, submitIncidents } from '../../services/feedback/incidents';
import { ErrorFeedbackDialog } from '../feedback/FeedbackForms';
import { ChatAvatar } from './CharacterAvatar';
import { FaultContext, type Fault } from './faultInbox';
import { ActiveAssistant } from './useAssistantProfile';
import './fault-notice.css';

const options = [
  ['reminders', '主动故障提醒', '出现异常时轻声提醒，可直接忽略。'],
  ['automatic', '自动错误上报', '仅发送匿名技术字段，不含原文、密钥或附件，不调用模型。关闭后清除待发报告。'],
  ['deepAnalysis', 'AI 深度故障分析', '游戏异常时自动将技术摘要交给助手模型分析，可能计费。不会自动修复或重发游戏请求。'],
] as const;

export function DiagnosticOptions() {
  const settings = useSyncExternalStore(subscribeDiagnosticSettings, readDiagnosticSettings);
  const [error, setError] = useState(false);
  const inbox = useContext(FaultContext);
  const custom = useContext(ActiveAssistant);
  const snapshot = useSyncExternalStore(inbox?.subscribe ?? (() => () => {}), inbox?.snapshot ?? (() => undefined));
  const last = snapshot?.latest;
  return <section className="fault-options" aria-label="故障协助">
    <h3>故障协助 <small>本机共用 · 即时生效</small></h3>
    {options.map(([key, name, description]) => <label key={key}>
      <span>{name}<small>{description}</small></span>
      <input type="checkbox" aria-label={name} checked={settings[key]}
        onChange={event => setError(!updateDiagnosticSettings({ [key]: event.target.checked }))} />
    </label>)}
    {error && <p role="alert">无法保存，请检查本机存储权限。</p>}
    {last && (last.incident.stage !== 'assistant' || last.assistantId === custom?.id) &&
      <details><summary>最近一次提醒 · {feedbackErrorStages[last.incident.stage]}</summary>
        <p>{incidentSummary(last.incident)}</p>{snapshot.analysis && <p>{snapshot.analysis}</p>}
      </details>}
  </section>;
}

type Inspection = Awaited<ReturnType<typeof inspectFault>>;
type View = 'brief' | 'detail' | 'repair' | 'report';

export function FaultNotice({ host }: { host: ReadHost }) {
  const inbox = useContext(FaultContext)!;
  const custom = useContext(ActiveAssistant);
  const { visible, latest, analysis } = useSyncExternalStore(inbox.subscribe, inbox.snapshot);
  useEffect(() => inbox.activateAssistant(custom?.id), [inbox, custom?.id]);
  if (!visible || (visible.incident.stage === 'assistant' && visible.assistantId !== custom?.id)) return null;
  return <Notice key={visible.incident.time} host={host} fault={visible}
    analysis={visible === latest ? analysis : undefined} dismiss={inbox.dismiss} />;
}

function Notice({ host, fault, analysis, dismiss }: {
  host: ReadHost; fault: Fault; analysis?: string; dismiss(): void;
}) {
  const custom = useContext(ActiveAssistant);
  const inbox = useContext(FaultContext)!;
  const { incident, entry } = fault;
  const [view, setView] = useState<View>('brief');
  const [inspection, setInspection] = useState<Inspection>();
  const [repair, setRepair] = useState('');
  const [receipt, setReceipt] = useState('');
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState(false);
  const [manual, setManual] = useState(false);
  const [reading, setReading] = useState(false);
  const task = useRef<AbortController | undefined>(undefined);
  const delivery = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => () => { task.current?.abort(); delivery.current?.abort(); }, []);
  useEffect(() => {
    if (view !== 'brief' || reading) return;
    const timer = setTimeout(dismiss, 16_000);
    return () => clearTimeout(timer);
  }, [dismiss, view, reading]);

  async function inspect() {
    setView('repair');
    if (inspection || repair) return;
    const { signal } = task.current = new AbortController();
    setPending(true);
    try {
      const { inspectFault } = await import('../../assistant/faultRepair');
      setInspection(await inspectFault(host, fault, signal));
    } catch { setRepair('暂时无法核实当前状态，未发起恢复请求。请查看运行诊断或提交反馈。'); }
    finally { setPending(false); }
  }
  async function recover() {
    if (!inspection?.resume || pending || repair) return;
    setPending(true);
    setRepair('正在恢复并核对结果…');
    try { setRepair(await inspection.resume()); }
    catch { setRepair('无法确认恢复结果，请重新读档核对，勿重复请求。'); }
    finally { setPending(false); }
  }
  async function send() {
    if (pending || receipt) return;
    setPending(true);
    setFailure('');
    const { signal } = delivery.current = new AbortController();
    try {
      if (!await inbox.canSubmit(host.scope, host, [incident], custom?.id)) {
        setFailure('无法核实当前存档或故障记录，未发送反馈。请重新核对。');
        return;
      }
      const { id } = await submitIncidents([incident], { signal });
      setReceipt(id);
    } catch { setFailure('未取得有效回执，无法确认是否送达。可用同一编号重试。'); }
    finally { setPending(false); }
  }
  const title = feedbackErrorStages[incident.stage];
  return <aside className="fault-notice" aria-label="助手故障提醒" onPointerEnter={() => setReading(true)}
    onPointerLeave={() => setReading(false)} onFocus={() => setReading(true)} onBlur={() => setReading(false)}>
    <header>
      <ChatAvatar custom={custom} />
      <div><strong>{assistantName(custom)}</strong><span>{title}</span>
        <p role="status">刚才遇到了一点问题，需要我帮你检查吗？</p>
      </div>
    </header>
    {view !== 'brief' && <div className="fault-body">
      <b>{incidentSummary(incident)}</b>
      {view === 'detail' && <>
        <p>{entry?.message ?? (incident.stage === 'assistant'
          ? '助手未能完成操作，请核对本次会话的错误提示和工具回执。'
          : '本机存档读写遇到问题，请检查可用空间与浏览器存储权限。')}</p>
        {analysis && <p role="status">AI 分析 · 仅供参考<br />{analysis}</p>}
      </>}
      {view === 'repair' && <>
        {!inspection && pending && <p role="status">正在本机核查…</p>}
        {inspection?.lines.map((line, i) => <p key={i}>{line}</p>)}
        {inspection?.resume && !repair && <button className="fault-confirm" onClick={recover} disabled={pending}>
          继续未完成阶段并结算（可能计费）</button>}
        {repair && <p role="status">{repair}</p>}
        {pending && repair && <button onClick={() => task.current?.abort()}>停止恢复</button>}
      </>}
      {view === 'report' && <>
        <p>仅提交此条匿名技术报告，不含原文、附件或存档。</p>
        <details><summary>预览发送内容</summary><pre>{JSON.stringify(previewIncidents([incident]), null, 2)}</pre></details>
        {receipt ? <p role="status">反馈编号 · {receipt}</p> : <>
          {failure && <p role="alert">{failure}</p>}
          <button disabled={pending} className="fault-confirm" onClick={send}>{pending ? '正在提交…' : '委托助手提交'}</button>
          {entry && host.workflow?.entries.includes(entry) && <button disabled={pending} onClick={() => setManual(true)}>手动选择附件</button>}
        </>}
      </>}
    </div>}
    <footer>
      <button disabled={pending} aria-pressed={view === 'detail'} onClick={() => setView('detail')}>查看原因</button>
      <button disabled={pending} aria-pressed={view === 'repair'} onClick={inspect}>尝试修复</button>
      <button disabled={pending} aria-pressed={view === 'report'} onClick={() => setView('report')}>提交反馈</button>
      <button disabled={pending} onClick={dismiss}>{view === 'brief' ? '暂时忽略' : '收起'}</button>
    </footer>
    {manual && entry && <ErrorFeedbackDialog optInAttachments entries={[entry]} onClose={() => setManual(false)} />}
  </aside>;
}
