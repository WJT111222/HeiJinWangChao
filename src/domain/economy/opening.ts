import { internationalCurrencySuggestion } from '../cities/currency';
import type { DomainCommand } from '../commands';
import type { GameState } from '../state';
import { registerCurrency, sameDefinition } from './money';

/** Update only the in-memory opening projection. Assets and balances are still
 * established by the original explicit-currency commands, in their original order. */
export function resolveOpeningCurrency(base: GameState, commands: readonly DomainCommand[]) {
  const profile = base.openingCityProfile;
  if (!base.openingInitializationPending || !profile || !('geography' in profile)) return;
  const { geography } = profile;
  const suggestion = internationalCurrencySuggestion(geography.country.code, base.worldClock, base.economy.currencies);
  if (!suggestion || geography.currencySuggestion) return;
  // An explicit registration in this candidate must have the same priority as
  // a definition already present in the save. Do not reorder or rewrite it.
  if (commands.some(c => c.type === 'RegisterCurrency' && c.currency.id === suggestion.id && !sameDefinition(c.currency, suggestion))) return;
  base.openingCityProfile = { ...profile, geography: { ...geography, currencySuggestion: suggestion } };
  base.economy = { ...base.economy, currencies: registerCurrency(base.economy.currencies, suggestion) };
}
