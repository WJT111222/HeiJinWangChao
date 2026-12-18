import { requireData } from '../common';
import type { z } from 'zod';
import { builtInCurrencies } from './money';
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
