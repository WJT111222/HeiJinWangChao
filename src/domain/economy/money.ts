import { z } from 'zod';
import { DataError, requireData } from '../common';

export const CurrencyIdSchema = z.string().regex(/^[A-Z][A-Z0-9_-]{2,31}$/u);
export const CurrencySchema = z.strictObject({
  id: CurrencyIdSchema, name: z.string().trim().min(1).max(128), symbol: z.string().trim().min(1).max(16),
  precision: z.int().min(0).max(9),
});
export type Currency = Readonly<z.infer<typeof CurrencySchema>>;
/** 为台湾开局登记 ISO 4217 的 TWD 定义，已存档的自定义币种仍沿用其原定义。 */
export const taiwanDollar = { id: 'TWD', name: '新台币', symbol: 'NT$', precision: 2 } as const satisfies Currency;
export const MinorUnitsSchema = z.int().nonnegative();
export const AmountSchema = z.strictObject({ currencyId: CurrencyIdSchema, minor: MinorUnitsSchema });
export type Amount = z.infer<typeof AmountSchema>;
export const AccountSchema = z.enum(['cash', 'onlineBalance']);
export type AccountKind = z.infer<typeof AccountSchema>;
export const AccountRefSchema = z.strictObject({ currencyId: CurrencyIdSchema, kind: AccountSchema });
export type AccountRef = z.infer<typeof AccountRefSchema>;

const definitions = [
  { id: 'CNY', name: '人民币', symbol: '¥', precision: 2 },
  { id: 'HKD', name: '港币', symbol: 'HK$', precision: 2 },
  { id: 'MOP', name: '澳门元', symbol: 'MOP$', precision: 2 },
  { id: 'USD', name: '美元', symbol: 'US$', precision: 2 },
  { id: 'EUR', name: '欧元', symbol: '€', precision: 2 },
  { id: 'GBP', name: '英镑', symbol: '£', precision: 2 },
  { id: 'JPY', name: '日元', symbol: 'JP¥', precision: 0 },
  { id: 'KWD', name: '科威特第纳尔', symbol: 'KD', precision: 3 },
] as const;
export const builtInCurrencies: Readonly<Record<string, Currency>> = Object.freeze(
  Object.fromEntries(definitions.map(currency => [currency.id, Object.freeze(currency)])),
);

export const CurrencyRegistrySchema = z.record(CurrencyIdSchema, CurrencySchema).superRefine((currencies, ctx) => {
  for (const [id, currency] of Object.entries(currencies)) {
    const builtin = builtInCurrencies[id];
    if (currency.id !== id || (builtin && !sameDefinition(builtin, currency)))
      ctx.addIssue({ code: 'custom', path: [id], message: '币种定义冲突' });
  }
});
export type CurrencyRegistry = z.infer<typeof CurrencyRegistrySchema>;

export function sameDefinition(a: Currency, b: Currency) {
  return a.id === b.id && a.name === b.name && a.symbol === b.symbol && a.precision === b.precision;
}
export function registerCurrency(currencies: CurrencyRegistry, input: Currency): CurrencyRegistry {
  const currency = CurrencySchema.parse(input);
  const old = currencies[currency.id] ?? builtInCurrencies[currency.id];
  requireData(!old || sameDefinition(old, currency), 'CURRENCY_CONFLICT', '不能重新定义已登记的币种');
  return Object.hasOwn(currencies, currency.id) ? currencies : { ...currencies, [currency.id]: currency };
}

export function currencyFor(currencies: CurrencyRegistry, id: string): Currency {
  const currency = Object.hasOwn(currencies, id) ? currencies[id] : undefined;
  requireData(currency, 'UNKNOWN_CURRENCY', '该币种未登记');
  return currency;
}

export function minorFromBigInt(value: bigint): number {
  requireData(value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER), 'MONEY_RANGE', '金额超出有效范围');
  return Number(value);
}

export function adjustMinor(current: number, delta: number): number {
  requireData(Number.isSafeInteger(current) && current >= 0 && Number.isSafeInteger(delta),
    'MONEY_RANGE', '金额必须为有效的整数最小单位');
  return minorFromBigInt(BigInt(current) + BigInt(delta));
}

export function addAmounts(left: Amount, right: Amount): Amount {
  requireData(left.currencyId === right.currencyId, 'CURRENCY_MISMATCH', '不同币种金额不能相加');
  return { currencyId: left.currencyId, minor: adjustMinor(left.minor, MinorUnitsSchema.parse(right.minor)) };
}

export function parseAmount(text: string, currency: Currency): Amount {
  const match = /^(\d+)(?:\.(\d+))?$/u.exec(text.trim());
  const fraction = match?.[2] ?? '';
  if (!match || fraction.length > currency.precision)
    throw new DataError('MONEY_PRECISION', '金额格式不正确或小数位超过币种精度');
  const integer = BigInt(match[1]);
  const minor = integer * 10n ** BigInt(currency.precision) + BigInt(fraction.padEnd(currency.precision, '0') || '0');
  return { currencyId: currency.id, minor: minorFromBigInt(minor) };
}

export function formatMinor(value: number | bigint, currency: Currency, grouped = true): string {
  const minor = typeof value === 'bigint' ? value : BigInt(MinorUnitsSchema.parse(value));
  const scale = 10n ** BigInt(currency.precision);
  const whole = minor / scale;
  const integer = grouped ? whole.toLocaleString('zh-CN') : whole.toString();
  return currency.precision ? integer + '.' + (minor % scale).toString().padStart(currency.precision, '0') : integer;
}

export function formatAmount(amount: Amount, currencies: CurrencyRegistry): string {
  const currency = currencyFor(currencies, amount.currencyId);
  return formatMinor(amount.minor, currency) + ' ' + (currency.id === 'CNY' ? '元' : currency.id);
}

export function totalsByCurrency(amounts: readonly Amount[]): ReadonlyMap<string, bigint> {
  const totals = new Map<string, bigint>();
  for (const amount of amounts)
    totals.set(amount.currencyId, (totals.get(amount.currencyId) ?? 0n) + BigInt(MinorUnitsSchema.parse(amount.minor)));
  return totals;
}
