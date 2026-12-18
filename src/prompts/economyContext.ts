import type { GameState } from '../domain/state';

export function economyForModel(state: GameState, relevantText = '') {
  const { currencies, ...economy } = state.economy;
  const used = new Set(Object.keys(economy.balances));
  for (const rows of [economy.incomes, economy.debts, economy.properties, economy.vehicles, economy.otherAssets])
    for (const row of Object.values(rows)) used.add(row.currencyId);
  for (const item of Object.values(state.items)) if (item.referenceCurrencyId) used.add(item.referenceCurrencyId);
  for (const org of Object.values(state.organizations)) {
    if (org.kind === 'gang' && org.fundsCurrencyId) used.add(org.fundsCurrencyId);
    if (org.kind === 'business') {
      if (org.assetsCurrencyId) used.add(org.assetsCurrencyId);
      if (org.liquidityCurrencyId) used.add(org.liquidityCurrencyId);
    }
  }
  const system = state.system;
  if (system) {
    used.add(system.currencyId);
    for (const delivery of [...system.tasks.filter(task => task.status === 'active').flatMap(task => task.reward.deliveries),
      ...system.shop.products.map(product => product.delivery)])
      if (delivery.kind !== 'item' && delivery.currencyId) used.add(delivery.currencyId);
  }
  return { ...economy, currencies: Object.fromEntries(Object.values(currencies)
    .filter(({ id, name }) => used.has(id) || relevantText.includes(id) || relevantText.includes(name))
    .map(({ id, name, precision }) => [id, { name, precision }])) };
}
