import type { Accounts } from '../../domain/economy/accounts';
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import type { GameState } from '../../domain/state';
import { accountBalances, debtLabels, ownedAssets } from '../panels/economyView';
import { loanDate, phoneDate, phoneRecordMoney } from './phoneView';

function Card({ title, children }: { title: string; children: ReactNode[] }) {
  return (
    <section className="ph-card">
      <h4>{title}</h4>
      {children.length ? children : <small>暂无</small>}
    </section>
  );
}

export function PhoneBalances({ economy, includeCash = false }: { economy: Accounts; includeCash?: boolean }) {
  const balances = accountBalances(economy);
  const compact = balances.length === 1 && balances[0].id === 'CNY';
  const visible = includeCash && !compact ? balances : balances.filter(row => row.onlineBalance !== undefined);
  if (compact && visible.length)
    return <strong className="ph-money">{phoneRecordMoney(visible[0].onlineBalance ?? null, 'CNY', economy.currencies)}</strong>;
  return <div className="ph-money-currencies">
    {!visible.length && <small>尚未建立线上账户</small>}
    {visible.map(row => <div key={row.id} aria-label={row.id + ' 资金'}>
      <strong className="ph-money">{row.id} · 线上 {row.onlineBalance === undefined ? '未建立' : phoneRecordMoney(row.onlineBalance, row.id, economy.currencies)}</strong>
      {includeCash && <div>现金 {row.cash === undefined ? '未建立' : phoneRecordMoney(row.cash, row.id, economy.currencies)}</div>}
    </div>)}
  </div>;
}

export function PhoneAssets({
  state,
  soon,
  selected,
  select,
}: {
  state: GameState;
  soon: Set<string>;
  selected?: { id: string };
  select: (id: string) => void;
}) {
  const focusRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected) {
      focusRow.current?.scrollIntoView({ block: 'nearest' });
      focusRow.current?.focus({ preventScroll: true });
    }
  }, [selected]);
  const economy = state.economy,
    assets = ownedAssets(state);
  const show = (minor: number | null, id: string) => phoneRecordMoney(minor, id, economy.currencies);
  const incoming = Object.values(economy.incomes).filter((item) => item.status === 'expected');
  return (
    <>
      <section className="ph-card">
        <h4>存款</h4>
        <PhoneBalances economy={economy} includeCash />
        {accountBalances(economy).length === 1 && accountBalances(economy)[0].id === 'CNY'
          && <small>现金可在主角的经济与资产中查看</small>}
      </section>
      <Card title="贷款">
        {Object.values(economy.debts).map((debt) => {
          const localDue = debt.dueAt && loanDate(debt.dueAt, state.timeZone);
          const collateral = assets.filter((a) => debt.collateralAssetIds.includes(a.id)).map((a) => a.name);
          return (
            <div
              key={debt.id}
              ref={selected?.id === debt.id ? focusRow : undefined}
              tabIndex={-1}
              className="ph-row"
              data-highlighted={selected?.id === debt.id || undefined}
            >
              <span>
                <b>{debt.source || debt.creditor}</b>
                <small>
                  {debt.creditor} · {debtLabels[debt.status]}
                </small>
                <small>
                  {[
                    debt.repaymentTerms,
                    collateral.length ? '抵押：' + collateral.join('、') : '',
                    debt.autoPaymentAuthorized ? '自动扣款' : '未授权自动扣款',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </span>
              <span className="ph-value" data-due={soon.has(debt.id) || undefined}>
                {show(debt.outstanding,debt.currencyId)}
                <small>{localDue ? phoneDate(localDue) + '到期' : debt.dueAt ? '当地到期日待确认' : '未约定期限'}</small>
              </span>
            </div>
          );
        })}
      </Card>
      <Card title="房产">
        {assets
          .filter((a) => a.kind === 'property')
          .map((a) => (
            <div className="ph-row" key={a.id}>
              <span>
                {a.name}
                <small>
                  {a.ownershipText} · {a.statusText}
                </small>
              </span>
              {a.mortgageDebtId && economy.debts[a.mortgageDebtId] ? (
                <button onClick={() => select(a.mortgageDebtId!)}>查看房贷 ›</button>
              ) : (
                <span className="ph-value">{show(a.estimatedValue,a.currencyId)}</span>
              )}
            </div>
          ))}
      </Card>
      <Card title="车辆">
        {assets
          .filter((a) => a.kind === 'vehicle')
          .map((a) => (
            <div className="ph-row" key={a.id}>
              <span>
                {a.name}
                <small>
                  {[a.model, a.plate, state.locations[a.locationId ?? '']?.name].filter(Boolean).join(' · ')}
                </small>
              </span>
              <span>{a.statusText}</span>
            </div>
          ))}
      </Card>
      <Card title="其他资产">
        {assets
          .filter((a) => a.kind === 'other')
          .map((a) => (
            <div className="ph-row" key={a.id}>
              <span>
                {a.name}
                <small>{a.details}</small>
              </span>
              <span className="ph-value">{show(a.estimatedValue,a.currencyId)}</span>
            </div>
          ))}
      </Card>
      <Card title="待收收入">
        {incoming.map((i) => (
          <div className="ph-row" key={i.id}>
            <span>
              {i.source}
              <small>{i.expectedAt ? '预计 ' + phoneDate(i.expectedAt) : i.scheduleText}</small>
            </span>
            <span className="ph-value">{show(i.amount,i.currencyId)}</span>
          </div>
        ))}
      </Card>
    </>
  );
}
