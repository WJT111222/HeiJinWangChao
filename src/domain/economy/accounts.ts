import { z } from 'zod';
import { requireData } from '../common';
import { AccountSchema, CurrencyIdSchema, CurrencyRegistrySchema, MinorUnitsSchema, adjustMinor, currencyFor,
  type AccountKind, type AccountRef, type Amount } from './money';

export const AccountsSchema = z.strictObject({
  currencies: CurrencyRegistrySchema,
  balances: z.record(CurrencyIdSchema, z.partialRecord(AccountSchema, MinorUnitsSchema.nullable())),
});
export type Accounts = z.infer<typeof AccountsSchema>;

/** undefined is absent, null is established but unknown, and zero is known. */
export function readBalance(accounts: Accounts, ref: AccountRef): number | null | undefined {
  currencyFor(accounts.currencies, ref.currencyId);
  return accounts.balances[ref.currencyId]?.[ref.kind];
}

export function setBalance(accounts: Accounts, ref: AccountRef, value: number | null): void {
  currencyFor(accounts.currencies, ref.currencyId);
  const balance = MinorUnitsSchema.nullable().parse(value);
  accounts.balances = {
    ...accounts.balances, [ref.currencyId]: { ...accounts.balances[ref.currencyId], [ref.kind]: balance },
  };
}

function nextBalance(accounts: Accounts, ref: AccountRef, amount: Amount, direction: 1 | -1) {
  requireData(ref.currencyId === amount.currencyId, 'CURRENCY_MISMATCH', '金额与账户币种不一致');
  const current = readBalance(accounts, ref);
  requireData(current != null, 'UNKNOWN_BALANCE', '余额未定，不能执行交易');
  const minor = MinorUnitsSchema.parse(amount.minor);
  requireData(minor > 0, 'MONEY_RANGE', '资金变动金额必须为正');
  const delta = minor * direction;
  requireData(delta >= -current && (delta < 0 || delta <= Number.MAX_SAFE_INTEGER - current),
    'INSUFFICIENT_FUNDS', '资金不足或金额超出安全范围');
  return adjustMinor(current, delta);
}
export function postAmount(accounts: Accounts, ref: AccountRef, amount: Amount, direction: 1 | -1): void {
  setBalance(accounts, ref, nextBalance(accounts, ref, amount, direction));
}
export function transferAmount(accounts: Accounts, from: AccountRef, to: AccountRef, amount: Amount): void {
  requireData(from.currencyId !== to.currencyId || from.kind !== to.kind, 'SAME_ACCOUNT', '内部转账需要两个不同账户');
  const debit = nextBalance(accounts, from, amount, -1);
  const credit = nextBalance(accounts, to, amount, 1);
  setBalance(accounts, from, debit);
  setBalance(accounts, to, credit);
}

// The phase-one command protocol and compact RMB views use these explicit adapters.
export const cnyAccount = (kind: AccountKind): AccountRef => ({ kind, currencyId: 'CNY' });
export const cnyAmount = (minor: number): Amount => ({ currencyId: 'CNY', minor });
export const readCnyBalance = (accounts: Accounts, kind: AccountKind) => accounts.balances.CNY?.[kind] ?? null;
export const setCnyBalance = (accounts: Accounts, kind: AccountKind, minor: number | null) => setBalance(accounts, cnyAccount(kind), minor);
export const postCnyAmount = (accounts: Accounts, kind: AccountKind, change: number) =>
  postAmount(accounts, cnyAccount(kind), cnyAmount(Math.abs(change)), change < 0 ? -1 : 1);
