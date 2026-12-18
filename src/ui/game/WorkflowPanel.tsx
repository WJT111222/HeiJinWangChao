import type { GameState } from '../../domain/state';
import type { CurrencyRegistry } from '../../domain/economy/money';
import { monetaryField } from '../panels/moneyFields';
import { effectiveEntityCandidate, isolatedEntityReason } from '../../domain/entityCandidate';
import { settlementDraft } from '../../domain/turnCommit';
import { SkippedUpdates, updateFieldLabel } from './RejectedUpdates';
import './mobile-workflow-content.css';
import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { KeyboardEvent } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { TurnDraft } from '../../domain/drafts';
import { storyRuleNames } from '../../domain/storyDiagnostics';
import { stageResponses, selectStageResponse } from '../../services/ai/stageResponses';
import { redactInspection } from '../../services/ai/inspection';
import { browserCredentials } from '../../services/ai/credentials';
import { worldRuleNames } from '../../services/validation/worldDiagnostics';
import { RequestUsage } from './RequestUsage';
import { RuntimeLogPanel } from './RuntimeLogPanel';
import { StageResponseContent } from './StageResponsesPanel';
import { MemoryResponses } from './MemoryResponses';
import type { RuntimeLogEntry } from './runtimeLog';

// 四阶段详情：只重排展示，不新增数据或请求。
// - desktop（>900px）：左侧选阶段，右侧分页查看该阶段全部内容。
// - sheet（≤900px）：底部抽屉两层——第一层（home）为阶段列表与本回合入口，第二层为同一套分页详情。
export type WorkflowStage = 'story' | 'entities' | 'variables' | 'world';
export type WorkflowView = WorkflowStage | 'diagnostics' | 'input' | 'home';
export type WorkflowLayout = 'desktop' | 'sheet';
export type WorkflowTab = 'overview' | 'candidates' | 'rejected' | 'raw';
export type WorkflowStep = { stage: WorkflowStage; name: string; text: string; visual: string };
export type StageAction = { label: string; cancel: boolean; disabled: boolean; onClick: () => void };
export type StageSwitch = { checked: boolean; onChange: (checked: boolean) => void };

const stageNames = { story: '正文生成', entities: '人物与实体', variables: '主角与现场', world: '场外与网络' } as const;
const rawLabels = { story: '正文', entities: '人物与实体', variables: '主角与现场', world: '场外与网络' } as const;
const stageEyebrows = { story: 'STAGE 01 · STORY', entities: 'STAGE 02 · ENTITIES', variables: 'STAGE 03 · SCENE', world: 'STAGE 04 · WORLD' } as const;
const viewTitles = { ...stageNames, diagnostics: '运行诊断', input: '本回合已绑定输入' } as const;
const viewEyebrows = { ...stageEyebrows, diagnostics: 'DIAGNOSTICS', input: 'BOUND INPUT · 只读' } as const;
const glyphs: Record<string, string> = { done: '✓', fail: '!', run: '', off: '–', idle: '' };
const credentials = () => browserCredentials();

/** 与旧卡片一致：关闭的阶段单独标为 off，其余沿用进度视觉。 */
export const stepState = (step: WorkflowStep) => (step.text === '仅预览' ? 'preview' : step.visual);

export function DesktopWorkflowPanel(props: {
  layout?: WorkflowLayout;
  label: string;
  state: string;
  onClose: () => void;
  onFollow?: () => void;
  notices: ReactNode;
  primary: ReactNode;
  feeHint?: string;
  steps: readonly WorkflowStep[];
  view: WorkflowView;
  onView: (view: WorkflowView) => void;
  tab: WorkflowTab;
  onTab: (tab: WorkflowTab) => void;
  switches: Record<'entities' | 'variables' | 'world', StageSwitch>;
  switchesRef: RefObject<HTMLOListElement | null>;
  actions: Record<'entities' | 'variables' | 'world', StageAction>;
  draft?: TurnDraft;
  saveId: string;
  formalState: GameState;
  settledTurn?: GameState['journal'][number];
  rawTurnId?: string;
  summary?: { hanCharacters: number; status: string };
  runtimeLogs: RuntimeLogEntry[];
  feedbackLogs?: readonly RuntimeLogEntry[];
  onClearLogs: () => void;
  recovery?: string;
}) {
  const { steps, view, draft } = props;
  const sheet = props.layout === 'sheet';
  // 抽屉第二层：标题区显示当前视图，左侧“三阶段”返回第一层；状态文案仍在下方收起条。
  const inner = sheet && view !== 'home';
  const returnHome = () => {
    const index = Math.max(0, steps.findIndex(step => step.stage === view));
    props.onView('home');
    requestAnimationFrame(() => props.switchesRef.current?.querySelector<HTMLButtonElement>(`li:nth-child(${index + 1}) > button`)?.focus({ preventScroll: true }));
  };
  const failedLogs = props.runtimeLogs.filter((entry) => entry.kind === 'failed').length;
  return (
    <div
      className={`workflow-details wf-v2${sheet ? ' wf-mobile-content' : ''}`}
      id="workflow-pop" data-tone="ink"
      role="region"
      aria-label="四阶段详情"
      data-level={sheet ? (inner ? 'detail' : 'home') : undefined}
    >
      <header className="wf-hd dialog-heading" data-state={props.state}>
        {inner
          ? <button className="wf-back" onClick={returnHome} aria-label="返回四阶段列表">四阶段</button>
          : <span className="dot" aria-hidden="true" />}
        <span className="dialog-seal" aria-hidden="true">序</span>
        <div className="wf-hd-title dialog-title">
          <span className="wf-eyebrow eyebrow">{inner ? viewEyebrows[view as Exclude<WorkflowView, 'home'>] : 'FOUR STAGES · 四阶段'}</span>
          <h3>{inner ? viewTitles[view as Exclude<WorkflowView, 'home'>] : props.label}</h3>
        </div>
        {props.onFollow && <button className="wf-follow" onClick={props.onFollow}>跟随最新正文 ↓</button>}
        <button className="wf-close" onClick={props.onClose} aria-label="收起四阶段详情">×</button>
      </header>
      <div className="wf-notices">{props.notices}</div>
      <div className="wf-main">
        <nav className="wf-rail" aria-label="四阶段导航" hidden={inner}>
          <p className="wf-rail-h">STAGES</p>
          <ol className={sheet ? 'workflow-stages mobile-stage-switches' : 'workflow-stages'} id="workflow-runtime-switches" ref={props.switchesRef}>
            {steps.map((step, i) => {
              const state = stepState(step);
              return (
                <li key={step.stage} data-stage={step.stage} data-s={state}>
                  <button className="wf-ri" aria-current={view === step.stage ? 'true' : undefined} aria-controls="wf-detail" onClick={() => props.onView(step.stage)}>
                    <span className="wf-node" aria-hidden="true">{glyphs[state] ?? ''}</span>
                    <strong><span className="stage-number">0{i + 1}</span>{stageNames[step.stage]}</strong>
                    <small>{step.text}</small>
                  </button>
                  {step.stage !== 'story' && (
                    <label className="wf-sw" title={`${stageNames[step.stage]}阶段开关`}>
                      {/* 开关与左侧导航按钮是兄弟元素：切换只改启用设置，不切换阶段视图。 */}
                      <input
                        type="checkbox"
                        data-stage={step.stage}
                        aria-label={stageNames[step.stage]}
                        checked={props.switches[step.stage].checked}
                        onChange={(event) => props.switches[step.stage as 'entities' | 'variables' | 'world'].onChange(event.target.checked)}
                      />
                    </label>
                  )}
                </li>
              );
            })}
          </ol>
          <p className="wf-rail-h">本回合</p>
          <ul className="wf-aux">
            <li>
              <button className="wf-ri" aria-current={view === 'diagnostics' ? 'true' : undefined} aria-controls="wf-detail" onClick={() => props.onView('diagnostics')}>
                <span className="wf-node" aria-hidden="true">诊</span>
                <strong>运行诊断</strong>
                <small>错误与用量</small>
                {failedLogs > 0 && <span className="wf-count" aria-label={`错误 ${failedLogs} 条`}>{failedLogs}</span>}
              </button>
            </li>
            {draft && (
              <li>
                <button className="wf-ri" aria-current={view === 'input' ? 'true' : undefined} aria-controls="wf-detail" onClick={() => props.onView('input')}>
                  <span className="wf-node" aria-hidden="true">述</span>
                  <strong>已绑定输入</strong>
                  <small>只读</small>
                </button>
              </li>
            )}
          </ul>
        </nav>
        <div className="wf-detail" id="wf-detail" hidden={sheet && !inner}>
          {view === 'story' || view === 'entities' || view === 'variables' || view === 'world'
            ? <StageDetail {...props} stage={view} step={steps.find((step) => step.stage === view)!} compact={sheet} />
            : view === 'input' && draft
              ? <BoundInput draft={draft} compact={sheet} />
              : null}
          {/* 诊断视图常驻 DOM：新错误进入日志时无需切换视图即可保留并累计。 */}
          <Diagnostics hidden={view !== 'diagnostics'} {...props} failedLogs={failedLogs} compact={sheet} />
        </div>
      </div>
      <footer className="wf-ft">
        {props.primary}
        <span className="workflow-fee">{props.feeHint ?? '生成可能产生费用。'}</span>
      </footer>
    </div>
  );
}

// compact（抽屉第二层）：视图名称已在抽屉标题区，这里只保留状态标签与操作。
function DetailHead({ eyebrow, title, badges, actions, compact = false }: { eyebrow: string; title: string; badges?: ReactNode; actions?: ReactNode; compact?: boolean }) {
  return (
    <div className="wf-dt-hd">
      <div className="wf-dt-title">
        {compact ? (badges && <div className="wf-badges">{badges}</div>) : <>
          <span className="wf-eyebrow">{eyebrow}</span>
          <h4>{title}{badges}</h4>
        </>}
      </div>
      {actions && <div className="wf-dt-act">{actions}</div>}
    </div>
  );
}

function StageDetail(props: Parameters<typeof DesktopWorkflowPanel>[0] & { stage: WorkflowStage; step: WorkflowStep; compact: boolean }) {
  const { stage, step, draft } = props;
  const state = stepState(step);
  const review = useMemo(() => stage === 'story' ? undefined : rejectedReview(stage, props.formalState, draft, props.settledTurn),
    [stage, props.formalState, draft, props.settledTurn]);
  const variables = review?.variables, world = review?.world;
  const count = variables?.commands.length ?? (world
    ? world.worldCommands.length + world.taskCommands.length + world.eventCommands.length : undefined);
  const tabs: [WorkflowTab, string, number?][] = stage === 'story'
    ? [['overview', '概览'], ['raw', '模型原文']]
    : [['overview', '概览'], ['candidates', '候选', count], ['rejected', '未通过', review?.count], ['raw', '模型原文']];
  const tab = tabs.some(([key]) => key === props.tab) ? props.tab : 'overview';
  // WAI-ARIA Tabs：只有选中的页签在 Tab 顺序中；←/→ 循环、Home/End 首尾，切换即激活并移动焦点。
  const tabRefs = useRef<Partial<Record<WorkflowTab, HTMLButtonElement | null>>>({});
  const tabId = (key: WorkflowTab) => `wf-tab-${stage}-${key}`;
  const panelId = `wf-panel-${stage}`;
  const selectTab = (key: WorkflowTab, focus = true) => {
    props.onTab(key);
    if (focus) tabRefs.current[key]?.focus();
  };
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys = tabs.map(([key]) => key);
    const index = keys.indexOf(tab);
    const next = event.key === 'ArrowRight' ? keys[(index + 1) % keys.length]
      : event.key === 'ArrowLeft' ? keys[(index - 1 + keys.length) % keys.length]
        : event.key === 'Home' ? keys[0]
          : event.key === 'End' ? keys[keys.length - 1]
            : undefined;
    if (!next) return;
    event.preventDefault();
    selectTab(next);
  };
  const action = stage === 'story' ? undefined : props.actions[stage];
  const badges = <>
    <span className="wf-pill" data-s={state}>{step.text}</span>
    {(stage === 'entities' || stage === 'variables') && variables && <span className="wf-pill" data-s="preview">未正式结算</span>}
    {stage === 'world' && world && (review?.pending
      ? <span className="wf-pill" data-s="preview">预览 · 变量依赖未完成，不能正式结算</span>
      : <span className="wf-pill" data-s="ok">程序校验通过 · 仍未正式结算</span>)}
  </>;
  return (
    <section className="wf-stage" data-stage={stage} aria-label={`${stageNames[stage]}详情`}>
      <DetailHead
        eyebrow={stageEyebrows[stage]}
        title={stageNames[stage]}
        compact={props.compact}
        badges={badges}
        actions={action
          ? <button className={action.cancel ? 'wf-cancel' : undefined} disabled={action.disabled} onClick={action.onClick}>{action.label}</button>
          : <span className="stage-action-hint">正文生成位于行动输入旁。</span>}
      />
      <div className="wf-tabs" role="tablist" aria-label={`${stageNames[stage]}内容`} aria-orientation="horizontal" onKeyDown={onTabKey}>
        {tabs.map(([key, label, n]) => (
          <button
            key={key}
            ref={(element) => { tabRefs.current[key] = element; }}
            id={tabId(key)}
            role="tab"
            type="button"
            aria-selected={tab === key}
            aria-controls={panelId}
            tabIndex={tab === key ? 0 : -1}
            className="wf-tab"
            onClick={() => selectTab(key, false)}
          >
            {label}{n !== undefined && <sup>{n}</sup>}
          </button>
        ))}
      </div>
      <div className="wf-dt-body" role="tabpanel" id={panelId} aria-labelledby={tabId(tab)} tabIndex={0}>
        {tab === 'raw' ? <StageRaw saveId={props.saveId} turnId={props.rawTurnId} stage={stage} draft={draft} />
          : tab === 'rejected' && review ? <>
            {review.message && <Note>{review.message}</Note>}
            <SkippedUpdates key={props.settledTurn?.turnId ?? (stage === 'story' || !draft ? stage :
              [draft.turnId, draft.storyRevision, draft.stageRequestRevisions[stage], draft[stage]?.candidateRevision].join(':'))}
              skipped={review.skipped} settled={Boolean(props.settledTurn)} />
          </>
              : stage === 'story' ? <StoryOverview {...props} state={state} step={step} />
                : stage === 'entities' || stage === 'variables' ? (draft && variables ? (tab === 'candidates' ? <VariableList currencies={props.formalState.economy.currencies} stage={stage} result={variables} pending={review?.pending} /> : <VariableOverview stage={stage} draft={draft} result={variables} onAll={() => selectTab('candidates')} saveId={props.saveId} review={review} />) : <StageEmpty step={step} state={state} />)
                  : draft && world ? (tab === 'candidates' ? <WorldList currencies={props.formalState.economy.currencies} result={world} pending={review?.pending} /> : <WorldOverview draft={draft} result={world} review={review} onAll={() => selectTab('candidates')} saveId={props.saveId} />)
                    : <StageEmpty step={step} state={state} />}
      </div>
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="wf-empty">{children}</p>;
}

type Review = {
  skipped: readonly import('../../domain/updateSettlement').SkippedUpdate[];
  count?: number;
  message?: string;
  pending?: string;
  variables?: VariableResult;
  world?: WorldResult;
};
const noRejections = '本阶段没有未通过的更新。';

function rejectedReview(stage: Exclude<WorkflowStage, 'story'>, state: GameState, draft?: TurnDraft,
  settled?: GameState['journal'][number]): Review {
  const report = (skipped: Review['skipped']) =>
    ({ skipped, count: skipped.length, message: skipped.length ? undefined : noRejections });
  if (settled) {
    const result = settled.settlement?.[stage];
    return result ? report(result.skipped) : { skipped: [], message: '此历史回合没有保留本阶段的校验记录。' };
  }
  if (!draft) return { skipped: [], message: '本阶段尚未完成校验。' };
  const enabled = stage === 'entities' ? draft.useEntityStage : stage === 'variables' ? draft.useVariableStage : draft.useWorldStage;
  if (!enabled || draft.stageStatus[stage] === 'skipped')
    return { skipped: [], message: '此阶段已关闭或已跳过，尚无校验记录。' };
  if (draft.stageStatus[stage] === 'failed')
    return { skipped: [], message: '本阶段整体失败，未生成有效候选。请查看模型原文或运行诊断。' };

  const waitScene = '现场候选尚未确认，仍在等待依赖校验。';
  if (stage === 'world' && draft.world?.validation === 'preview')
    return { skipped: [], world: draft.world.result, pending: waitScene, message: waitScene };
  if (stage === 'variables' && draft.variables?.validation === 'preview')
    return { skipped: [], variables: draft.variables.result, pending: '仍在等待依赖校验。', message: '仍在等待依赖校验。' };
  if (stage === 'entities' && draft.entities && draft.useVariableStage && draft.variables?.validation !== 'validated') {
    const skipped = draft.entities.result.settlement?.skipped ?? [];
    return { skipped, variables: draft.entities.result, count: skipped.length || undefined, pending: waitScene,
      message: '人物候选仍待确认本回合时间和地点。这里只列出已经明确未通过的更新。' };
  }
  try {
    const prepared = settlementDraft(draft, state);
    if (stage === 'world' && prepared.world) {
      const world = prepared.world.result;
      return { ...report(world.settlement?.skipped ?? []), world };
    }
    if (stage === 'variables' && prepared.variables) {
      const variables = prepared.variables.result;
      return { ...report(variables.settlement?.skipped ?? []), variables };
    }
    if (stage === 'entities' && prepared.entities) {
      const effective = effectiveEntityCandidate(state, prepared, prepared.variables?.result.commands ?? []);
      return { ...report(effective.settlement?.skipped ?? []), variables: { ...prepared.entities.result, commands: effective.commands } };
    }
    return { skipped: [], message: '本阶段尚未完成校验。' };
  } catch {
    return { skipped: [], message: '候选目前无法完成复核。请查看运行诊断。' };
  }
}

function StageEmpty({ step, state }: { step: WorkflowStep; state: string }) {
  return <Empty>{
    step.text === '已结算' ? '本回合已结算，等待发送新的行动。'
      : state === 'run' ? `${step.text}…完成后显示在这里；“模型原文”页可查看已返回的内容。`
        : state === 'off' ? '该阶段已关闭，尚无候选。打开左侧开关后可补算。'
          : state === 'fail' ? '本阶段没有通过验收的候选。可重新生成，失败原因见上方提示和运行诊断。'
            : step.text === '已跳过' ? '本阶段已跳过，尚无候选。'
              : '尚未生成候选。'
  }</Empty>;
}

function Stats({ items }: { items: [string, ReactNode, string?][] }) {
  return <div className="wf-stats">{items.map(([label, value, level]) => (
    <p key={label} className={level ? `l-${level}` : undefined}><b>{value}</b><span>{label}</span></p>
  ))}</div>;
}

function Meta({ items }: { items: [string, ReactNode][] }) {
  return <dl className="wf-meta">{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h5 className="wf-sec">{children}</h5>;
}

function Note({ children }: { children: ReactNode }) {
  return <p className="wf-note">{children}</p>;
}

function StoryOverview(props: Parameters<typeof StageDetail>[0] & { state: string }) {
  const { draft, step, state } = props;
  const failures = draft?.failures.filter((failure) => failure.stage === 'story' && failure.storyRevision === draft.storyRevision).slice(-6) ?? [];
  return <>
    {draft?.story ? <>
      <Stats items={[
        ['本回合摘要（汉字）', props.summary?.hanCharacters ?? 0, props.summary?.status === 'empty' ? 'err' : undefined],
        ['行动建议', draft.story.actionOptions?.length ?? 0],
        ['正文版本', draft.storyRevision],
      ]} />
      {props.summary && <Note>{props.summary.status === 'empty' ? '缺少有效摘要，无法正式结算。' : props.summary.status === 'within_target' ? '摘要符合目标范围。' : '摘要可继续。'}</Note>}
    </> : <StageEmpty step={step} state={state} />}
    {failures.length > 0 && <>
      <SectionTitle>安全失败码</SectionTitle>
      <ul className="wf-codes">{failures.map((failure, i) => <li key={i}>正文生成 · 安全失败码：{failure.errorCode} · {failure.attempt} 次尝试</li>)}</ul>
    </>}
    <StageUsage saveId={props.saveId} stage="story" />
  </>;
}

function StageUsage({ saveId, stage }: { saveId: string; stage: WorkflowStage }) {
  return <RequestUsage saveId={saveId} stage={stage} />;
}

type VariableResult = NonNullable<NonNullable<TurnDraft['variables']>['result']>;
type WorldResult = NonNullable<TurnDraft['world']>['result'];

function VariableRows({ result }: { result: VariableResult }) {
  return (
    <ul className="wf-cmds">
      {result.commands.map((command) => (
        <li key={command.commandId}>
          <code>{command.type}</code>
          <span>{redactInspection(command.evidence, credentials())}</span>
          <small>{redactInspection(command.commandId, credentials())}</small>
        </li>
      ))}
      {result.rejectedSuggestions.filter(item => item.reason !== isolatedEntityReason).map((item, i) => (
        <li className="l-err" key={`rejected-${i}`}>
          <code>历史建议</code>
          <span>{redactInspection(item.reason, credentials())}</span>
          {item.reference && <small>{redactInspection(item.reference, credentials())}</small>}
        </li>
      ))}
      {result.unresolved.map((item, i) => (
        <li className="l-warn" key={`unresolved-${i}`}>
          <code>未解决</code>
          <span>{redactInspection(item, credentials())}</span>
        </li>
      ))}
    </ul>
  );
}

// 候选明细（含 NPC 内部资料）仅在玩家主动切到“候选”页时渲染，与旧版“查看…候选（未结算）”一致。
function CandidateLink({ onAll }: { onAll: () => void }) {
  return <p className="wf-candidate-link"><button className="wf-link" onClick={onAll}>查看候选明细 →</button></p>;
}

const variableNotice = '候选尚未改变任何正式资金、人物或时间。完整候选可能包含 NPC 内部资料；查看不会更新主角认知或普通历史。';
const worldNotice = '此处为只读候选。未改变正式人物、经济、任务、时间或历史；线索尚未发布。查看内部结果不会更新任何人物认知。';

function VariableOverview({ stage, draft, result, onAll, saveId, review }: { stage: 'entities' | 'variables'; draft: TurnDraft; result: VariableResult; onAll: () => void; saveId: string; review?: Review }) {
  return <>
    <Stats items={[[review?.pending ? '待确认命令' : '合法命令', result.commands.length, review?.pending ? undefined : 'ok'], ['未通过', review?.count ?? '待确认', review?.count ? 'err' : undefined], ['未解决事项', result.unresolved.length, 'warn']]} />
    <Meta items={[['正文版本', draft.storyRevision], ['执行版本', draft.executionRevision], ['候选版本', draft[stage]?.candidateRevision]]} />
    <CandidateLink onAll={onAll} />
    <StageUsage saveId={saveId} stage={stage} />
    <Note>{variableNotice}</Note>
  </>;
}

const candidateLabels: Readonly<Record<string,string>> = {
  commands: '候选命令', worldCommands: '场外命令', taskCommands: '任务命令', eventCommands: '事件命令',
  visibleHooks: '线索候选', unresolved: '未解决事项', type: '命令类型', evidence: '依据',
};
function CandidateData({ value, currencies }: { value: unknown; currencies: CurrencyRegistry }): ReactNode {
  if (Array.isArray(value)) return value.length ? <ol>{value.map((item, index) => <li key={index}><CandidateData value={item} currencies={currencies} /></li>)}</ol> : '无';
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined);
    return entries.length ? <dl>{entries.map(([key, item]) => <div key={key} style={{ display: 'contents' }}>
      <dt>{updateFieldLabel(key) ?? (Object.hasOwn(candidateLabels, key) ? candidateLabels[key] : key)}</dt><dd>{monetaryField(key, item, value, currencies) ?? <CandidateData value={item} currencies={currencies} />}</dd>
    </div>)}</dl> : '无';
  }
  return typeof value === 'boolean' ? value ? '是' : '否' : String(value ?? '无');
}
function CandidateDetails({ value, name, currencies }: { value: unknown; name: '变量' | '世界'; currencies: CurrencyRegistry }) {
  const [revealed, setRevealed] = useState(false);
  return <>
    <button className="raw-toggle" aria-expanded={revealed} onClick={() => setRevealed(!revealed)}>
      {revealed ? `隐藏完整${name}候选` : `主动查看完整${name}候选`}
    </button>
    {revealed && <section className="wf-candidate-data" aria-label={`完整${name}候选`}>
      <CandidateData value={redactInspection(value, credentials())} currencies={currencies} />
    </section>}
  </>;
}

function VariableList({ stage, result, pending, currencies }: {
  stage: 'entities' | 'variables'; result: VariableResult; pending?: string; currencies: CurrencyRegistry;
}) {
  const displayCurrencies = { ...currencies };
  for (const command of result.commands) if (command.type === 'RegisterCurrency')
    displayCurrencies[command.currency.id] ??= command.currency;
  return <>
    <SectionTitle>{pending ? '待确认的候选' : '程序编译和校验后的候选'}</SectionTitle>
    {pending && <Note>{pending}</Note>}
    {stage === 'entities' && !pending && <section aria-label="有效人物命令">
      <p>本回合有效人物命令 {result.commands.length} 条。</p>
    </section>}
    <VariableRows result={result} />
    <Note>{variableNotice}</Note>
    <CandidateDetails currencies={displayCurrencies} value={{ commands: result.commands, unresolved: result.unresolved }} name="变量" />
  </>;
}

function WorldRows({ result }: { result: WorldResult }) {
  return (
    <ul className="wf-cmds">
      {[...result.worldCommands, ...result.taskCommands, ...result.eventCommands].map((command, i) => (
        <li key={i}>
          <code>{command.type}</code>
          <span>{redactInspection(command.evidence, credentials())}</span>
          <small>{redactInspection(command.commandId, credentials())}</small>
        </li>
      ))}
      {result.unresolved.map((item, i) => (
        <li className="l-warn" key={`unresolved-${i}`}>
          <code>未解决</code>
          <span>{redactInspection(item, credentials())}</span>
        </li>
      ))}
    </ul>
  );
}

function WorldOverview({ draft, result, review, onAll, saveId }: { draft: TurnDraft; result: WorldResult; review?: Review; onAll: () => void; saveId: string }) {
  const candidate = draft.world!;
  const planned = result.eventCommands.filter((command) => command.type === 'SaveEvent' && command.event.status === 'scheduled').length;
  const history = result.worldCommands.filter((command) => command.type === 'RecordHistory').length;
  return <>
    {review?.pending && <Note>{review.pending}</Note>}
    <Stats items={[[review?.pending ? '待确认场外命令' : '场外命令', result.worldCommands.length, review?.pending ? undefined : 'ok'], ['任务', result.taskCommands.length, 'info'], ['事件', result.eventCommands.length, 'info'], ['未解决事项', result.unresolved.length, 'warn']]} />
    <Meta items={[
      ['未来计划', planned], ['线索候选', result.visibleHooks.length], ['时间轴候选', history],
      ['正文版本', candidate.storyRevision], ['变量候选版本', candidate.basedOnVariableRevision ?? '缺失'], ['世界候选版本', candidate.candidateRevision],
    ]} />
    <CandidateLink onAll={onAll} />
    <StageUsage saveId={saveId} stage="world" />
    <Note>{worldNotice}</Note>
  </>;
}

function WorldList({ result, pending, currencies }: { result: WorldResult; pending?: string; currencies: CurrencyRegistry }) {
  return <>
    <SectionTitle>{pending ? '待确认的候选' : '程序校验后的候选'}</SectionTitle>
    {pending && <Note>{pending}</Note>}
    <WorldRows result={result} />
    <Note>{worldNotice}</Note>
    <CandidateDetails currencies={currencies} name="世界" value={{ worldCommands: result.worldCommands, taskCommands: result.taskCommands,
      eventCommands: result.eventCommands, visibleHooks: result.visibleHooks, unresolved: result.unresolved }} />
  </>;
}

function useStageRecord(saveId: string, turnId: string | undefined, stage: WorkflowStage, draft?: TurnDraft) {
  const records = useSyncExternalStore(stageResponses.subscribe, stageResponses.getSnapshot);
  return selectStageResponse(records, saveId, turnId, stage, draft);
}

function StageRaw({ saveId, turnId, stage, draft }: { saveId: string; turnId?: string; stage: WorkflowStage; draft?: TurnDraft }) {
  const record = useStageRecord(saveId, turnId, stage, draft);
  const label = rawLabels[stage];
  return (
    <section className="stage-responses wf-raw" aria-label="模型原文">
      <h5 className="wf-sec">
        {label}模型原文（临时响应）
        {record?.status === 'failed' && <span className="wf-pill" data-s="fail">未通过验收</span>}
        {record?.status === 'pending' && <span className="wf-pill" data-s="run">请求中</span>}
      </h5>
      <StageResponseContent record={record} label={label} />
      {!!record?.notes?.length && <div className="stage-notes" role="note"><b>程序处理说明</b><ul>{record.notes.map((note, index) => <li key={index}>{note}</li>)}</ul></div>}
      {record?.error && <p className="wf-raw-error" role="note">{record.error.message}{'details' in record.error && record.error.details?.worldRule ? ` · ${worldRuleNames[record.error.details.worldRule]}` : ''}</p>}
      {record?.error && 'details' in record.error && record.error.details?.storyRule && <small className="wf-raw-error">正文失败类型：{record.error.details.storyRule} · {storyRuleNames[record.error.details.storyRule]}</small>}
      <Note>仅本页面临时保存，刷新或淘汰后无法恢复；模型原文不等于已执行结果。不会写入正式世界或剧情历史，不会发起请求。系统凭证会隐藏。</Note>
      {stage === 'story' && <MemoryResponses saveId={saveId} />}
    </section>
  );
}

function BoundInput({ draft, compact }: { draft: TurnDraft; compact: boolean }) {
  return (
    <section className="bound-input wf-bound" aria-label="本回合已绑定输入">
      <DetailHead eyebrow="BOUND INPUT" title="本回合已绑定输入" compact={compact} badges={<span className="wf-pill" data-s="idle">只读</span>} />
      <div className="wf-dt-body">
        <p className="prose">{draft.userInput || '未填写开局偏好，按人物资料正常生成。'}</p>
      </div>
    </section>
  );
}

function Diagnostics(props: Parameters<typeof DesktopWorkflowPanel>[0] & { hidden: boolean; failedLogs: number; compact: boolean }) {
  const { draft } = props;
  return (
    <section className="workflow-diagnostics wf-diag" hidden={props.hidden} aria-label="运行诊断">
      <DetailHead
        eyebrow="DIAGNOSTICS"
        title="运行诊断"
        compact={props.compact}
        badges={props.failedLogs > 0 ? <span className="wf-pill" data-s="fail">错误 {props.failedLogs} 条</span> : undefined}
      />
      <div className="wf-dt-body">
        {props.summary && (
          <p className="muted" data-testid="summary-length">
            本回合摘要：{props.summary.hanCharacters} 汉字。
            {props.summary.status === 'empty' ? '缺少有效摘要，无法正式结算。' : props.summary.status === 'within_target' ? '符合目标范围。' : '可继续。'}
          </p>
        )}
        <RuntimeLogPanel draft={draft} entries={props.runtimeLogs} feedbackLogs={props.feedbackLogs} onClear={props.onClearLogs} recovery={props.recovery} />
        <RequestUsage saveId={props.saveId} />
      </div>
    </section>
  );
}
