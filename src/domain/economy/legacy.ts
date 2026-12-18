import { requireData } from '../common';
import type { z } from 'zod';
import { builtInCurrencies, currencyFor, type AccountKind, type AccountRef, type CurrencyRegistry } from './money';
import { LegacyEconomySchema, type Economy } from './schema';

export const LEGACY_CURRENCY = 'CNY' as const;
export const inCny = <T extends object>(record: T) => ({ ...record, currencyId: LEGACY_CURRENCY });
export const cnyItem = <T extends { referenceValue?: number | null }>(item: T) =>
  item.referenceValue === undefined ? item : { ...item, referenceCurrencyId: LEGACY_CURRENCY };
export function cnyOrganization<T extends object>(organization: T) {
  return {
    ...organization,
    ...('funds' in organization && organization.funds !== undefined ? { fundsCurrencyId: LEGACY_CURRENCY } : {}),
    ...('assetsEstimate' in organization && organization.assetsEstimate !== undefined ? { assetsCurrencyId: LEGACY_CURRENCY } : {}),
    ...('liquidityEstimate' in organization && organization.liquidityEstimate !== undefined ? { liquidityCurrencyId: LEGACY_CURRENCY } : {}),
  };
}
export const mapRows = <T, U>(rows: Record<string, T>, convert: (row: T) => U): Record<string, U> =>
  Object.fromEntries(Object.entries(rows).map(([id, row]) => [id, convert(row)]));

export function migrateLegacyEconomy(economy: z.infer<typeof LegacyEconomySchema>): Economy {
  const { cash, onlineBalance, incomes, debts, properties, vehicles, otherAssets } = economy;
  return {
    currencies: { ...builtInCurrencies }, balances: { CNY: { cash, onlineBalance } },
    incomes: mapRows(incomes, inCny), debts: mapRows(debts, inCny),
    properties: mapRows(properties, inCny), vehicles: mapRows(vehicles, inCny), otherAssets: mapRows(otherAssets, inCny),
  };
}

export function assertCny(id: string) {
  requireData(id === LEGACY_CURRENCY, 'CURRENCY_MISMATCH', '此人民币指令不能结算或重估其他币种');
}

/** Legacy candidate and receipt decoding only. Live commands supply these identities. */
export function commandAccount(account: AccountRef | AccountKind): AccountRef {
  return typeof account === 'string' ? { currencyId: LEGACY_CURRENCY, kind: account } : account;
}
export function commandCurrencyId(currencies: CurrencyRegistry, currencyId?: string, previous?: string): string {
  if (currencyId === undefined && previous !== undefined) assertCny(previous);
  return currencyFor(currencies, currencyId ?? LEGACY_CURRENCY).id;
}
export function commandItem<T extends { referenceValue?: number | null; referenceCurrencyId?: string }>(
  currencies: CurrencyRegistry, item: T,
) {
  if (item.referenceValue !== undefined)
    return { ...item, referenceCurrencyId: commandCurrencyId(currencies, item.referenceCurrencyId) };
  requireData(item.referenceCurrencyId === undefined, 'CURRENCY_MISMATCH', '物品参考币种须与参考值同时提供');
  return item;
}

export const organizationMoneyFields = [
  ['funds', 'fundsCurrencyId'], ['assetsEstimate', 'assetsCurrencyId'], ['liquidityEstimate', 'liquidityCurrencyId'],
] as const;

export function commandOrganization<T extends object>(currencies: CurrencyRegistry, organization: T, previous?: object): T {
  const result = { ...organization };
  for (const [amount, currency] of organizationMoneyFields) {
    const value: unknown = Reflect.get(organization, amount);
    const id: unknown = Reflect.get(organization, currency);
    requireData(value !== undefined || id === undefined, 'CURRENCY_MISMATCH', '组织金额和币种须同时提供');
    if (value !== undefined) {
      const previousId: unknown = previous && Reflect.get(previous, currency);
      Reflect.set(result, currency, commandCurrencyId(currencies, typeof id === 'string' ? id : undefined,
        typeof previousId === 'string' ? previousId : undefined));
    }
  }
  return result;
}
