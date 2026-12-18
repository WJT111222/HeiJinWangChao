import type { GameState } from '../state';
import type { ImportantItem } from '../items/schema';
import type { Organization } from '../organizations/schema';
import { readCnyBalance } from './accounts';
import { mapRows } from './legacy';
import type { Economy } from './schema';

function cnyItemView({ referenceCurrencyId, referenceValue, ...item }: ImportantItem) {
  return referenceValue === undefined ? item : { ...item, referenceValue: referenceCurrencyId === 'CNY' ? referenceValue : null };
}

function cnyOrgView(org: Organization) {
  if (org.kind === 'gang') {
    const { fundsCurrencyId, funds, ...record } = org;
    return fundsCurrencyId === 'CNY' ? { ...record, funds } : record;
  }
  if (org.kind === 'business') {
    const { assetsCurrencyId, liquidityCurrencyId, assetsEstimate, liquidityEstimate, ...record } = org;
    return {
      ...record, ...(assetsCurrencyId === 'CNY' ? { assetsEstimate } : {}),
      ...(liquidityCurrencyId === 'CNY' ? { liquidityEstimate } : {}),
    };
  }
  return org;
}

function cnyEconomyView(economy: Economy) {
  function records<T extends { currencyId: string }>(rows: Record<string, T>) {
    return Object.fromEntries(Object.entries(rows).flatMap(([id, { currencyId, ...row }]) =>
      currencyId === 'CNY' ? [[id, row]] : []));
  }
  return {
    cash: readCnyBalance(economy, 'cash'), onlineBalance: readCnyBalance(economy, 'onlineBalance'),
    incomes: records(economy.incomes), debts: records(economy.debts),
    properties: records(economy.properties), vehicles: records(economy.vehicles), otherAssets: records(economy.otherAssets),
  };
}

/** Phase-one model contexts retain the old RMB protocol. The projection is never persisted. */
export function cnyModelEconomy(state: Pick<GameState, 'economy' | 'items' | 'organizations'>) {
  return {
    items: mapRows(state.items, cnyItemView),
    economy: cnyEconomyView(state.economy),
    organizations: mapRows(state.organizations, cnyOrgView),
  };
}

export const cnyModelOrganizations = (state: Pick<GameState, 'organizations'>) => mapRows(state.organizations, cnyOrgView);
