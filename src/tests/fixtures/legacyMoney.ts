/** Produce legacy test input, leaving the historical fixture itself untouched. */
export function legacyMoneyFixture<T extends object>(state: T) {
  const copy = structuredClone(state);
  const raw = copy as Record<string, unknown>;
  if (raw.economy && typeof raw.economy === 'object' && 'balances' in raw.economy) {
    const { currencies, balances, ...tables } = raw.economy as {
      currencies: unknown; balances: Record<string, { cash?: number | null; onlineBalance?: number | null }>;
    } & Record<string, Record<string, Record<string, unknown>>>;
    void currencies;
    for (const rows of Object.values(tables)) for (const row of Object.values(rows)) delete row.currencyId;
    raw.economy = { cash: balances.CNY?.cash ?? null, onlineBalance: balances.CNY?.onlineBalance ?? null, ...tables };
  }
  for (const item of Object.values((raw.items ?? {}) as Record<string, Record<string, unknown>>))
    delete item.referenceCurrencyId;
  for (const org of Object.values((raw.organizations ?? {}) as Record<string, Record<string, unknown>>)) {
    delete org.fundsCurrencyId;
    delete org.assetsCurrencyId;
    delete org.liquidityCurrencyId;
  }
  if (raw.system && typeof raw.system === 'object' && 'currencyId' in raw.system) delete raw.system.currencyId;
  return copy;
}
