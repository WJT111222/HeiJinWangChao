import { z } from 'zod';
import type { GameState } from '../state';
import { GameTimeSchema, TextSchema, requireData } from '../common';
import { AccountRefSchema, CurrencyIdSchema, MinorUnitsSchema, currencyFor, minorFromBigInt,
  type Amount, type CurrencyRegistry } from './money';
import { postAmount, type Accounts } from './accounts';

const ratePattern = /^\d{1,18}(?:\.\d{1,18})?$/u;
export const FxQuoteSchema = z.strictObject({
  fromCurrencyId: CurrencyIdSchema, toCurrencyId: CurrencyIdSchema,
  rate: z.string().regex(ratePattern).refine(rate => /[1-9]/u.test(rate), '汇率必须为正'),
  asOf: GameTimeSchema, source: z.enum(['story', 'player', 'ai_estimate']), note: TextSchema,
});
export type FxQuote = z.infer<typeof FxQuoteSchema>;

export const ExchangeSchema = z.strictObject({
  from: AccountRefSchema, to: AccountRefSchema, sourceMinor: MinorUnitsSchema.positive(), quote: FxQuoteSchema,
  // Fee side determines whether its currency is debited with the principal or
  // deducted from proceeds. Both forms are included in the same transaction.
  fee: z.strictObject({ side: z.enum(['source', 'target']), currencyId: CurrencyIdSchema,
    minor: MinorUnitsSchema.positive(), note: TextSchema }).optional(),
  targetMinor: MinorUnitsSchema.positive().optional().describe('可选的实际净到账，用于核对报价及费用'),
});
export type Exchange = z.infer<typeof ExchangeSchema>;

export function convertAmount(currencies: CurrencyRegistry, amount: Amount, quote: FxQuote): Amount {
  const { fromCurrencyId, toCurrencyId, rate } = FxQuoteSchema.parse(quote);
  requireData(amount.currencyId === fromCurrencyId && fromCurrencyId !== toCurrencyId,
    'FX_DIRECTION', '换算金额与汇率方向不符');
  const from = currencyFor(currencies, fromCurrencyId);
  const to = currencyFor(currencies, toCurrencyId);
  const [whole, fraction = ''] = rate.split('.');
  const numerator = BigInt(MinorUnitsSchema.parse(amount.minor)) * BigInt(whole + fraction) * 10n ** BigInt(to.precision);
  const denominator = 10n ** BigInt(from.precision + fraction.length);
  return { currencyId: toCurrencyId, minor: minorFromBigInt((numerator + denominator / 2n) / denominator) };
}

export function settleExchange(accounts: Accounts, exchange: Exchange, gameTime: string) {
  const { from, to, sourceMinor, quote, fee, targetMinor } = ExchangeSchema.parse(exchange);
  requireData(from.currencyId === quote.fromCurrencyId && to.currencyId === quote.toCurrencyId,
    'FX_DIRECTION', '兑换账户与报价方向不符');
  requireData(Date.parse(quote.asOf) <= Date.parse(gameTime), 'FX_TIME', '兑换报价时间不能晚于当前游戏时间');
  const gross = convertAmount(accounts.currencies, { currencyId: from.currencyId, minor: sourceMinor }, quote).minor;
  const feeAccount = fee?.side === 'source' ? from : to;
  requireData(!fee || fee.currencyId === feeAccount.currencyId, 'FX_FEE', '手续费与扣费一端的币种不一致');
  const debit = minorFromBigInt(BigInt(sourceMinor) + BigInt(fee?.side === 'source' ? fee.minor : 0));
  const credit = gross - (fee?.side === 'target' ? fee.minor : 0);
  requireData(credit > 0 && (targetMinor === undefined || credit === targetMinor), 'FX_PROCEEDS', '净到账与兑换报价及费用不符');
  const pending = { ...accounts };
  postAmount(pending, from, { currencyId: from.currencyId, minor: debit }, -1);
  postAmount(pending, to, { currencyId: to.currencyId, minor: credit }, 1);
  accounts.balances = pending.balances;
  return credit;
}

export interface ValuationEntry {
  id: string;
  currencyId: string;
  minor: number | null | undefined;
  kind: 'account' | 'asset' | 'debt';
}

/** Only the supplied items and direction-specific quotes participate in the total. */
export function valueHoldings(currencies: CurrencyRegistry, entries: readonly ValuationEntry[],
  targetCurrencyId: string, quotes: readonly FxQuote[]) {
  currencyFor(currencies, targetCurrencyId);
  const missing: Array<{ id: string; reason: 'unknown_amount' | 'missing_quote' }> = [];
  let partialMinor = 0n;
  const converted = entries.flatMap(entry => {
    currencyFor(currencies, entry.currencyId);
    if (entry.minor == null) {
      missing.push({ id: entry.id, reason: 'unknown_amount' });
      return [];
    }
    const original = { currencyId: entry.currencyId, minor: MinorUnitsSchema.parse(entry.minor) };
    const quote = quotes.find(q => q.fromCurrencyId === entry.currencyId && q.toCurrencyId === targetCurrencyId);
    if (entry.currencyId !== targetCurrencyId && !quote) {
      missing.push({ id: entry.id, reason: 'missing_quote' });
      return [];
    }
    const value = entry.currencyId === targetCurrencyId ? original : convertAmount(currencies, original, quote!);
    partialMinor += BigInt(value.minor) * (entry.kind === 'debt' ? -1n : 1n);
    return [{ id: entry.id, kind: entry.kind, original, value, quote }];
  });
  // Signed decimal strings keep read-only aggregate totals exact and JSON-safe.
  return { targetCurrencyId, partialMinor: partialMinor.toString(),
    totalMinor: missing.length === 0 ? partialMinor.toString() : null, complete: missing.length === 0, missing, converted };
}

export function accountValuationEntries(accounts: Accounts): ValuationEntry[] {
  return Object.entries(accounts.balances).flatMap(([currencyId, balances]) =>
    Object.entries(balances).map(([kind, minor]) => ({ id: currencyId + ':' + kind, currencyId, minor, kind: 'account' })));
}

/** Snapshot of the player's accounts, owned property and open liabilities.
 * Income history and organization bookkeeping do not represent additional holdings.
 */
export function playerValuationEntries(state: GameState): ValuationEntry[] {
  const { economy } = state;
  const entries = accountValuationEntries(economy);
  for (const table of [economy.properties, economy.vehicles, economy.otherAssets])
    for (const asset of Object.values(table))
      if (asset.ownerRef?.kind === 'protagonist' && asset.ownerRef.id === state.protagonist.id)
        entries.push({ id: asset.id, currencyId: asset.currencyId, minor: asset.estimatedValue, kind: 'asset' });
  for (const debt of Object.values(economy.debts))
    if (debt.status === 'active' || debt.status === 'disputed')
      entries.push({ id: debt.id, currencyId: debt.currencyId, minor: debt.outstanding, kind: 'debt' });
  return entries;
}
