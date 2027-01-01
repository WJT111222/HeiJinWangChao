import { isInitialCompanion } from '../../domain/npc/initialCompanions';
import { useId, useState, useSyncExternalStore } from 'react';
import type { KeyboardEvent } from 'react';
import type { GameState } from '../../domain/state';
import { formatAmount } from '../../domain/economy/money';
import { pendingOpeningClock } from '../../domain/openingTime';
import { hasSystemCapability } from '../../domain/systemFlow/capabilities';
import { systemDollId } from '../../domain/systemFlow/doll';
import { attentionConversion, systemPoints } from '../../domain/systemFlow/rules';
import { stageResponses } from '../../services/ai/stageResponses';
import { Dialog } from '../Dialog';
import { dateTime } from '../panels/playerView';
import { FailedBookResponse } from './FailedBookResponse';
import type { useSystemShop } from './useSystemShop';
import './system-flow.css';

type System = NonNullable<GameState['system']>;
type Task = System['tasks'][number];
type Delivery = System['shop']['products'][number]['delivery'];
type SystemRecord = System['records'][number];
type Shop = ReturnType<typeof useSystemShop>;
const systemSeals = { faction: '黑', checkin: '签', clown: '丑', red: '颜', doll: '零', custom: '自' } as const;
const eventTag = { issued: '发布', completed: '完成', failed: '失败', cancelled: '取消', restocked: '进货', redeemed: '兑换', stat: '数值', reward_undelivered: '奖励未发放' };
const tabs = ['任务', '商城', '记录'] as const;
type SystemTab = typeof tabs[number];
const taskStatus = { active: '进行中', completed: '已完成', failed: '已失败', cancelled: '已取消' };
const recordSource = { affinity: '好感档位奖励', periodic: '定时发放', decay: '数值衰减', conversion: '积分换算' };
const recordKind = { issued: '发布任务', completed: '完成任务', failed: '任务失败', cancelled: '已取消', restocked: '商城进货', redeemed: '兑换商品', stat: '数值变化', reward_undelivered: '奖励未发放' };

function remainingTime(deadline: number, clock: string) {
  const minutes = Math.ceil((deadline - Date.parse(clock)) / 60_000);
  if (minutes <= 0) return '已到期限';
  if (minutes < 60) return `剩余 ${minutes} 分钟`;
  if (minutes < 1440) return `剩余 ${Math.floor(minutes / 60)} 小时`;
  return `剩余 ${Math.floor(minutes / 1440)} 天`;
}

export function SystemFlowEntry({ system, clock, onOpen }: { system: System; clock: string; onOpen: () => void }) {
  const active = system.tasks.filter(task => task.status === 'active');
  const nearest = active.reduce((earliest, task) => Math.min(earliest, Date.parse(task.deadline)), Infinity);
  return <button type="button" className={`system-flow-entry system-hud system-${system.templateId}`} data-testid="system-flow-entry"
    aria-label="打开系统面板" aria-haspopup="dialog" onClick={onOpen}>
    <span className="system-glyph" aria-hidden="true">{systemSeals[system.templateId]}</span>
    <strong>{system.name}</strong><span className="system-points">{systemPoints(system).value} 积分</span>
    <span className="system-label" aria-hidden="true">SYSTEM // ONLINE</span>
    <span className="system-summary"><span>{active.length ? `进行中 ${active.length}` : '暂无进行中的任务'}</span>
      {active.length > 0 && <span>{remainingTime(nearest, clock)}</span>}</span>
  </button>;
}

export function systemTurnNotices(records: SystemRecord[] | undefined, journal: GameState['journal']) {
  const byTurn = new Map<string | undefined, SystemRecord[]>();
  for (const record of records ?? []) {
    if (!record.source && record.kind === 'stat') continue;
    // Manual shop receipts occur between turns. Their stored position also covers purchases before turn one.
    const key = record.turnId ?? record.afterStoryTurnId ?? journal[record.afterTurnNumber - 1]?.turnId;
    const existing = byTurn.get(key);
    if (existing) existing.push(record);
    else byTurn.set(key, [record]);
  }
  return byTurn;
}

export function SystemTurnNotice({ records, system, dollName }: { records?: SystemRecord[]; system: System; dollName?: string }) {
  if (!records?.length) return null;
  return <section className={`system-flow-notice system-hud system-${system.templateId}`} data-testid="system-flow-notice" aria-label="系统提示">
    <header><span aria-hidden="true" className="system-glyph">{systemSeals[system.templateId]}</span><h3>叮——</h3>
      <span className="system-label">SYSTEM NOTICE · {system.name}</span></header>
    <ul>{records.map(record => <li key={record.id} data-event={record.source === 'conversion' ? 'redeemed' : record.kind}>
      <span className="system-event-tag">{record.source === 'conversion' ? '兑换' : eventTag[record.kind]}</span>
      <span>{record.text}</span></li>)}</ul>
    {hasSystemCapability(system.templateId, 'privateCompanion') && dollName && <p className="system-signature">—— {dollName}</p>}
  </section>;
}

function deliveryText(delivery: Delivery, state: GameState) {
  if (delivery.kind === 'money') return formatAmount({ minor: delivery.amount, currencyId: delivery.currencyId ?? state.system!.currencyId }, state.economy.currencies);
  if (delivery.kind === 'item') return `${delivery.name} × ${delivery.quantity}`;
  const estimate = delivery.value === undefined ? ''
    : ' · 估值 ' + formatAmount({ minor: delivery.value, currencyId: delivery.currencyId ?? state.system!.currencyId }, state.economy.currencies);
  return `资产 · ${delivery.name}${estimate}`;
}
function taskPersonName(state: GameState, id: string) {
  const npc = state.npc[id];
  if (!npc) return '人物未在当前档案';
  const familiar = npc.lastInteractionAt || isInitialCompanion(state, id) || state.contactNpcIds.includes(id)
    || (npc.phoneContact && npc.phoneContact.status !== 'unknown');
  return familiar ? npc.name : '姓名待确认';
}
function SystemTask({ task, state }: { task: Task; state: GameState }) {
  const rewards = [task.reward.points > 0 ? `${task.reward.points} 积分` : '', ...task.reward.deliveries.map(delivery => deliveryText(delivery, state))].filter(Boolean);
  return <li className="system-task" data-status={task.status}>
    <header><strong>{task.goal}</strong><span className="system-task-status">{taskStatus[task.status]}</span></header>
    <p>{task.condition}</p>
    <dl>
      {task.npcId && <div><dt>任务对象</dt><dd>{taskPersonName(state, task.npcId)}</dd></div>}
      {task.participantNpcIds?.some(id => id !== task.npcId) && <div><dt>其他参与者</dt>
        <dd>{task.participantNpcIds.filter(id => id !== task.npcId).map(id => taskPersonName(state, id)).join('、')}</dd></div>}
      {task.kind === 'checkin' && task.locationId && <div><dt>签到地点</dt><dd>{state.locations[task.locationId]?.name ?? task.locationId}</dd></div>}
      {task.startsAt && <div><dt>开始时间</dt><dd><time dateTime={task.startsAt}>{dateTime(task.startsAt)}</time></dd></div>}
      <div><dt>截止时间</dt><dd><time dateTime={task.deadline}>{dateTime(task.deadline)}</time></dd></div>
      {task.status === 'active' && <div className="system-task-clock"><dt>倒计时</dt><dd>{remainingTime(Date.parse(task.deadline), state.worldClock)}</dd></div>}
      <div><dt>奖励</dt><dd>{rewards.join('、') || '无'}</dd></div>
      {state.system?.taskRules.penaltyEnabled && state.system.taskRules.penaltyPoints > 0 && <div className="system-task-penalty">
        <dt>失败惩罚</dt><dd>扣除 {state.system.taskRules.penaltyPoints} 积分</dd></div>}
    </dl>
  </li>;
}
function ShopTime({ value }: { value: string }) {
  return value === pendingOpeningClock ? <>开局前</> : <time dateTime={value}>{dateTime(value)}</time>;
}
function ShopResult({ feedback }: { feedback: NonNullable<Shop['feedback']> }) {
  const records = useSyncExternalStore(stageResponses.subscribe, stageResponses.getSnapshot, stageResponses.getSnapshot);
  const response = feedback.raw?.responseId ? records.find(record => record.id === feedback.raw?.responseId) : undefined;
  return <div className="system-shop-result">
    <p role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>
    {feedback.raw && <FailedBookResponse response={response} linked={Boolean(feedback.raw.responseId)} />}
  </div>;
}

export function SystemFlowPanel({ system, state, shop, busy, sceneEnabled, onClose }: {
  system: System; state: GameState; shop: Shop; busy: boolean; sceneEnabled: boolean; onClose: () => void;
}) {
  const [tab, setTab] = useState<SystemTab>('任务');
  const id = useId();
  const balance = systemPoints(system).value;
  const conversion = attentionConversion(system);
  const dollId = systemDollId(state);
  const doll = dollId && state.npc[dollId];
  const automaticRules = [
    system.pointSources.some(source => source.kind === 'affinity') && '好感档位奖励',
    system.pointSources.some(source => source.kind === 'periodic') && '定时发放',
    hasSystemCapability(system.templateId, 'attentionDecay') && '关注度衰减',
  ].filter(Boolean).join('、');
  function changeTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const keys: Record<string, number> = { ArrowLeft: (index + 2) % 3, ArrowRight: (index + 1) % 3, Home: 0, End: 2 };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    const next = keys[event.key];
    setTab(tabs[next]);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  }
  return <Dialog title={system.name} eyebrow="SYSTEM // 仅你可见" subtitle={system.personality} closeLabel="关闭系统面板" seal={systemSeals[system.templateId]} tone="system"
    className={`system-flow-dialog system-hud system-${system.templateId}`} mobileVariant="sheet" sheetExpandable onClose={onClose}
    returnFocus={() => document.querySelector<HTMLButtonElement>('[data-testid="system-flow-entry"]')}>
    <div className="system-flow-content" data-testid="system-flow-panel">
      {!sceneEnabled && <p role="note" className="field-hint">主角与现场阶段已关闭，系统任务暂停。签到和到期仍按游戏时间正常结算。{automaticRules && `${automaticRules}也照常结算。`}</p>}
      <dl className="system-balances">
        {system.stats.map(stat => <div key={stat.id}><dt>{stat.name}</dt><dd>{stat.value}
          {stat.id !== 'points' && <small> / {stat.max}</small>}</dd>
          {stat.id !== 'points' && <dd className="system-meter" aria-hidden="true"><i style={{ width: `${stat.max === stat.min ? 100 : (stat.value - stat.min) / (stat.max - stat.min) * 100}%` }} /></dd>}</div>)}
        {doll && <div><dt>{doll.name}好感</dt><dd>{doll.affinity}<small> / 100</small></dd>
          <dd className="system-meter" aria-hidden="true"><i style={{ width: `${(doll.affinity + 100) / 2}%` }} /></dd></div>}
      </dl>
      <div className="system-flow-tabs" role="tablist" aria-label="系统面板">
        {tabs.map((name, i) => <button key={name} type="button" role="tab" aria-selected={tab === name} tabIndex={tab === name ? 0 : -1}
          id={`${id}-tab-${i}`} aria-controls={`${id}-panel`} onKeyDown={event => changeTab(event, i)} onClick={() => setTab(name)}>{name}</button>)}
      </div>
      <section role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${tabs.indexOf(tab)}`}>
        {tab === '任务' && (system.tasks.length ? <ul className="system-task-list">{[...system.tasks].reverse().sort((a, b) =>
          Number(b.status === 'active') - Number(a.status === 'active')).map(task => <SystemTask key={task.id} task={task} state={state}/>)}</ul>
          : <p className="empty">暂无系统任务</p>)}
        {tab === '商城' && <>
          {conversion && <div className="system-attention-exchange">
            <button type="button" disabled={busy || !conversion.points} aria-describedby={`${id}-rate`}
              onClick={() => void shop.convertAttention()}>把关注度换成积分</button>
            <small id={`${id}-rate`}>每 {conversion.unitsPerPoint} 点关注度换 1 积分。当前可换 {conversion.points} 积分，消耗 {conversion.units} 点关注度。</small>
          </div>}
          <div className="system-stock-tools"><button type="button" disabled={busy} aria-describedby={`${id}-refresh-cost`} onClick={() => void shop.refresh()}>
            {shop.operation?.kind === 'refresh' ? '正在刷新…' : '刷新商品'}</button><small id={`${id}-refresh-cost`}>会调用一次模型</small></div>
          {system.shop.lastStockAt && <p className="field-hint">上次进货 <ShopTime value={system.shop.lastStockAt} /></p>}
          {shop.feedback && <ShopResult feedback={shop.feedback}/>}
          {system.shop.products.length ? <ul className="system-product-list">{system.shop.products.map(product => {
            const shortfall = product.price - balance;
            return <li key={product.id}>
              <header><strong>{product.name}</strong><span className="system-points">{product.price} 积分</span></header>
              <p>{product.description}</p><small>发放 {deliveryText(product.delivery, state)}</small>
              <div className="system-exchange"><button type="button" disabled={busy || shortfall > 0}
                onClick={() => void shop.redeem(product.id)}>兑换</button>{shortfall > 0 && <small>还差 {shortfall} 积分</small>}</div>
            </li>;
          })}</ul> : <p className="empty">暂无商品</p>}
        </>}
        {tab === '记录' && (system.records.length ? <ol className="system-record-list">{[...system.records].reverse().map(record => <li key={record.id} data-event={record.source === 'conversion' ? 'redeemed' : record.kind}>
          <header><strong className="system-event-tag">{record.source ? recordSource[record.source] : recordKind[record.kind]}</strong><ShopTime value={record.at} /></header>
          <p>{record.text}</p></li>)}</ol> : <p className="empty">暂无系统记录</p>)}
      </section>
    </div>
  </Dialog>;
}
