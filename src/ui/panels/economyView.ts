import type { Accounts } from '../../domain/economy/accounts';
import type { AccountKind } from '../../domain/economy/money';
import { recordMoney, type PlayerView } from './playerView';

export function accountBalances(accounts: Accounts) {
  return Object.entries(accounts.balances)
    .filter(([, balance]) => balance.cash !== undefined || balance.onlineBalance !== undefined)
    .map(([id, balance]) => ({ id, ...balance }));
}

export function balanceText(value: number | null | undefined, id: string, accounts: Accounts) {
  return value === undefined ? '未建立' : recordMoney(value, id, accounts.currencies);
}

export function balanceFields(accounts: Accounts) {
  return accountBalances(accounts).flatMap(({ id, ...balances }) => {
    const kinds: AccountKind[] = ['cash', 'onlineBalance'];
    return kinds.map(kind => ({
      id, kind, value: balances[kind], text: balanceText(balances[kind], id, accounts),
      label: id === 'CNY' ? accountLabels[kind] : `${id} ${accountLabels[kind]}`,
    }));
  });
}

export function amountSummaries<T extends { currencyId: string }>(rows: readonly T[], value: (row: T) => number | null) {
  const amounts = new Map<string, Array<number | null>>();
  for (const row of rows) {
    const bucket = amounts.get(row.currencyId) ?? [];
    bucket.push(value(row));
    amounts.set(row.currencyId, bucket);
  }
  return Array.from(amounts, ([id, bucket]) => ({ id, summary: amountSummary(bucket) }));
}

/** Read-only amounts in one currency's minor unit. BigInt is UI-local, never part of a save or settlement. */
export function amountSummary(values: readonly (number | null)[]) {
  let known = 0n, knownCount = 0;
  for (const value of values) if (value !== null) { known += BigInt(value); knownCount++; }
  return { known, knownCount, count: values.length, unknownCount: values.length - knownCount,
    amount: knownCount || !values.length ? known : null };
}
export function ownedAssets(view: Pick<PlayerView,'economy'|'protagonist'>) {
  return [...Object.values(view.economy.properties), ...Object.values(view.economy.vehicles), ...Object.values(view.economy.otherAssets)]
    .filter(asset => asset.ownerRef?.kind === 'protagonist' && asset.ownerRef.id === view.protagonist.id);
}
export function debtProgress(principal: number | null, outstanding: number | null) {
  if (principal === null || outstanding === null) return { width: undefined, note: '本金或未偿金额未确认，暂不显示比例。' };
  if (![principal,outstanding].every(n => Number.isSafeInteger(n) && n >= 0)) return { width: undefined, note: '金额超出有效范围，暂不显示比例。' };
  if (!principal) return { width: undefined, note: '本金为零，未计算比例。' };
  return { width: Math.min(1,outstanding / principal) * 100,
    note: outstanding > principal ? '未偿金额超过本金，进度条按 100% 显示。' : undefined };
}
export const incomeLabels = { received: '已到账', expected: '待确认收入', cancelled: '已取消' };
export const debtLabels = { active: '偿还中', repaid: '已还清', disputed: '有争议', cancelled: '已取消' };
export const debtIncreaseLabels = { interest: '利息', penalty: '罚息', additional: '追加借款', other: '其他增加' };
export const accountLabels = { cash: '现金', onlineBalance: '线上资金' };
