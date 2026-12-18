import type { GameState } from '../../domain/state';
import { ValuationPanel } from './ValuationPanel';
import './economy-panel.css';
import { ImageEntry } from '../images/ImageGallery';
import type { CSSProperties, ReactNode } from 'react';
import { useState } from 'react';
import type { PlayerView } from './playerView';
import { recordMoney, dateTime } from './playerView';
import { Empty } from '../Dialog';
import { RecordList, WorldRecord } from './WorldRecord';
import { accountBalances, accountLabels, amountSummaries, amountSummary, balanceText, debtIncreaseLabels, debtLabels, debtProgress, incomeLabels, ownedAssets } from './economyView';

function Records<T>({ label, entries, text, render }: { label:string;entries:readonly T[];text:(entry:T)=>string;render:(entry:T)=>ReactNode }) {
  return entries.length>20 ? <RecordList label={label} entries={entries} text={text} render={render} />
    : <div role="region" aria-label={label}>{entries.map((entry,i)=><div key={i}>{render(entry)}</div>)}</div>;
}
function Amount({ text }: { text: string }) {
  const width = Array.from(text).reduce((size, character) => size + (character.charCodeAt(0) > 127 ? 1 : .62), 0);
  return <b className="metric-amount" style={{ '--amount-width': width } as CSSProperties}>
    {text.endsWith(' 元') ? <>{text.slice(0, -2)}<em> 元</em></> : text}
  </b>;
}
type SummaryRows = ReturnType<typeof amountSummaries>;
type ShowAmount = (minor: number | bigint | null, currencyId: string) => string;
function Summary({ rows, noun, show }: { rows: SummaryRows; noun: string; show: ShowAmount }) {
  if (!rows.length) return <p>暂无{noun}</p>;
  return <>{rows.map(({ id, summary }) => <div key={id}>
    <Amount text={show(summary.amount, id)} />
    <p>{summary.unknownCount ? summary.knownCount
      ? `已知部分；${summary.unknownCount} ${noun}金额未确认，合计不完整。`
      : `${summary.unknownCount} ${noun}金额未确认，无法计算合计。`
      : `${summary.count} ${noun}`}</p>
  </div>)}</>;
}

function AccountMetric({ kind, value }: { kind: keyof typeof accountLabels; value: string }) {
  const label = accountLabels[kind];
  return <section className={kind === 'cash' ? 'metric m-cash' : 'metric m-online'} aria-label={label}>
    <small><i aria-hidden="true">{kind === 'cash' ? '现' : '线'}</i>{label}</small>
    <Amount text={value} />
  </section>;
}
function AssetIcon({ kind }: {kind:'property'|'vehicle'|'other'}) {
  const paths={property:'M3 11 12 4l9 7 M5 10v10h14V10 M10 20v-6h4v6',vehicle:'M3 15l2-6h14l2 6v4H3z M7 19v2 M17 19v2 M6 15h2 M16 15h2',other:'m3 7 9-4 9 4-9 4Z M3 7v12l9 3 9-3V7 M12 11v11'};
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true"><path d={paths[kind]}/></svg>;
}

export function EconomyPanel({ view, state, mobile = false }: { view: PlayerView; state?: GameState; mobile?: boolean }) {
  const [tab, setTab] = useState('income');
  const [showValuation, setShowValuation] = useState(false);
  const { economy } = view;
  const assets = ownedAssets(view), incomes = Object.values(economy.incomes), debts = Object.values(economy.debts);
  const show: ShowAmount = (minor, currencyId) => recordMoney(minor, currencyId, economy.currencies);
  const active = debts.filter(debt => debt.status === 'active');
  const assetTotals = amountSummaries(assets, asset => asset.estimatedValue);
  const debtTotals = amountSummaries(active, debt => debt.outstanding);
  const balances = accountBalances(economy);
  const compact = balances.length === 1 && balances[0].id === 'CNY';
  const location = (id: string) => view.locations.find(place => place.id === id)?.name || '地点未确认';
  const accounts = ({ id, cash, onlineBalance }: typeof balances[number]) => <>
    <AccountMetric kind="cash" value={balanceText(cash, id, economy)} />
    <AccountMetric kind="onlineBalance" value={balanceText(onlineBalance, id, economy)} />
  </>;
  const liquidity = ({ id, cash, onlineBalance }: typeof balances[number]) =>
    [{ id, summary: amountSummary([cash, onlineBalance].filter(value => value !== undefined)) }];
  const valuationAction = state && <button type="button" aria-expanded={showValuation}
    onClick={() => setShowValuation(!showValuation)}>折合估值</button>;
  const valuation = state && showValuation && <ValuationPanel state={state} />;
  return <div className="eco" data-mobile={mobile || undefined}>
    {!compact && valuationAction && <div className="economy-tools">{valuationAction}</div>}
    {!compact && valuation}
    {!compact && <section className="currency-accounts" aria-label="按币种查看账户">
      {!balances.length && <Empty>尚未建立资金账户</Empty>}
      {balances.map(row => <section key={row.id} className="currency-account" aria-label={row.id + ' 账户'}>
        <h3>{economy.currencies[row.id].name} <small>{row.id}</small></h3>
        <div className="metric-row">
          {accounts(row)}
          <section className="metric derived" aria-label="流动资金合计">
            <small>同币种流动资金合计</small>
            <Summary rows={liquidity(row)} noun="个账户" show={show} />
          </section>
        </div>
      </section>)}
    </section>}
    <div className="metric-row" aria-label="资金与派生合计">
      {compact && accounts(balances[0])}
      <section className="metric m-debt derived" aria-label="未偿金额合计">
        <small><i aria-hidden="true">债</i>未偿金额合计</small>
        <Summary rows={debtTotals} noun="笔债务" show={show} />
        <p>{active.length} 笔偿还中 · 仅统计偿还中债务</p>
      </section>
      <section className="metric m-asset derived" aria-label="资产估值合计">
        <small><i aria-hidden="true">资</i>资产估值合计</small>
        <Summary rows={assetTotals} noun="项资产" show={show} />
      </section>
    </div>
    {compact && <div className="economy-tools">
      <section aria-label="流动资金合计">
        <small>流动资金合计</small>
        <Summary rows={liquidity(balances[0])} noun="个账户" show={show} />
      </section>
      {valuationAction}
    </div>}
    {compact && valuation}
    {mobile&&<nav className="paper-segments economy-tabs" aria-label="经济分类">{[['income','收入',incomes.length],['debt','债务',debts.length],['assets','资产',assets.length]].map(([id,label,count])=><button key={id} aria-pressed={tab===id} onClick={()=>setTab(String(id))}>{label} {count}</button>)}</nav>}
    <div className="eco-grid"><div>
      <section className="sec" hidden={mobile&&tab!=='income'}><h3>收入</h3>
        {(['received', 'expected'] as const).map(status => {
          const totals = amountSummaries(incomes.filter(row => row.status === status), row => row.amount);
          return totals.length > 0 && <div className="category-currency-totals" key={status}>
            <small>{incomeLabels[status]}合计</small><Summary rows={totals} noun="笔收入" show={show} />
          </div>;
        })}
        {incomes.length ? <Records label="收入记录" entries={incomes} text={i=>`${i.source} ${i.scheduleText||''} ${incomeLabels[i.status]}`} render={income=><article className={`ledger-row ${income.status}`}>
        <h4>{income.source}</h4><span className="amt" data-known={income.amount!==null}>{show(income.amount,income.currencyId)}</span>
        <div className="sub"><span className={`st ${income.status}`}>{incomeLabels[income.status]}</span><span>入账账户：{accountLabels[income.account]}</span>
          {income.expectedAt&&<span>预计 {dateTime(income.expectedAt)}</span>}{income.receivedAt&&<span>到账 {dateTime(income.receivedAt)}</span>}<span>{income.scheduleText}</span></div>
        <WorldRecord title="收入完整记录" value={income} currencies={economy.currencies}/>
      </article>}/> : <Empty>暂无收入记录</Empty>}</section>
      <section className="sec" hidden={mobile&&tab!=='debt'}><h3>债务</h3>{debts.length ? <Records label="债务记录" entries={debts} text={d=>`${d.creditor} ${d.repaymentTerms} ${d.source} ${debtLabels[d.status]}`} render={debt=>{
        const progress=debtProgress(debt.principal,debt.outstanding);
        return <article className="debt" data-debt-id={debt.id}>
          <div className="hd"><h4>{debt.creditor}</h4><span className={`st ${debt.status}`}>{debtLabels[debt.status]}</span></div>
          <div className="nums"><span>本金 <b className="debt-amount">{show(debt.principal,debt.currencyId)}</b></span><span>未偿金额 <b className="debt-amount">{show(debt.outstanding,debt.currencyId)}</b></span>{debt.dueAt&&<span>到期 <b>{dateTime(debt.dueAt)}</b></span>}</div>
          {progress.width!==undefined&&<div className="debt-bar" role="progressbar" aria-label="未偿金额与本金比例" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.width} aria-valuetext={`本金 ${show(debt.principal,debt.currencyId)}，未偿金额 ${show(debt.outstanding,debt.currencyId)}`}><i style={{width:`${progress.width}%`}}/></div>}
          {progress.note&&<p className="debt-progress-note">{progress.note}</p>}<p>{debt.repaymentTerms}</p>
          <DebtIncreases entries={view.debtIncreases.filter(entry => entry.debtId === debt.id)} show={show}/>
          <WorldRecord title="债务完整记录" value={debt} currencies={economy.currencies}/>
        </article>;
      }}/> : <Empty>暂无债务记录</Empty>}</section>
    </div><div>
      <section className="sec" hidden={mobile&&tab!=='assets'}><h3>资产</h3>{(['property','vehicle','other'] as const).map((kind,index)=>{
        const entries=assets.filter(a=>a.kind===kind),label=['房产','车辆','其他资产'][index];
        return <section key={kind}><div className="asset-k"><h4>{label}</h4><span>{entries.length}</span></div>
          {entries.length > 0 && <div className="category-currency-totals">
            <small>{label}估值合计</small><Summary rows={amountSummaries(entries, row => row.estimatedValue)} noun="项资产" show={show} />
          </div>}
          {entries.length ? <Records label={`${label}记录`} entries={entries} text={a=>`${a.name} ${a.statusText} ${a.source}`} render={asset=><article className="asset" data-asset-id={asset.id}>
            <span className="ic"><AssetIcon kind={asset.kind}/></span><h4>{asset.name}</h4><span className={`val ${asset.estimatedValue===null?'null':''}`}>估值 <span className="asset-amount">{show(asset.estimatedValue,asset.currencyId)}</span></span>
            {asset.kind==='vehicle'&&<ImageEntry kind="vehicle" id={asset.id}/>}
          {asset.kind==='vehicle'&&<span className="src">{asset.model}{asset.plate?` · ${asset.plate}`:''}{asset.id===view.protagonist.currentWear.currentVehicleAssetId?' · 当前载具':''}</span>}
            <span className="st">{asset.statusText}</span><span className="src">来源：{asset.source}</span>
            {'locationId' in asset&&asset.locationId&&<span className="src">地点：{location(asset.locationId)}</span>}
            {asset.acquiredAt&&<span className="src">取得时间：{dateTime(asset.acquiredAt)}</span>}
            {asset.kind==='property'&&<span className="src">权属：{asset.ownershipText}</span>}
            {asset.kind==='other'&&<span className="src">{asset.category} · {asset.details}</span>}
            <WorldRecord title="资产完整记录" value={asset} currencies={economy.currencies}/>
          </article>}/> : <Empty>暂无记录</Empty>}
        </section>;
      })}</section>
    </div></div>
  </div>;
}

function DebtIncreases({ entries, show }: { entries: PlayerView['debtIncreases']; show: ShowAmount }) {
  if (!entries.length) return null;
  return <Records label="债务增加记录" entries={entries} text={entry => `${debtIncreaseLabels[entry.kind]} ${entry.reason}`}
    render={entry => <p>{debtIncreaseLabels[entry.kind]} +{show(entry.amount, entry.currencyId ?? 'CNY')} · {entry.reason}
      {entry.account && ` · 到账 ${accountLabels[typeof entry.account === 'string' ? entry.account : entry.account.kind]}`}</p>}/>;
}
