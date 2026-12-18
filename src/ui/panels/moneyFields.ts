import type { CurrencyRegistry } from '../../domain/economy/money';
import { recordMoney } from './playerView';

const currencyField: Readonly<Record<string, string>> = {
  amount: 'currencyId', minor: 'currencyId', value: 'currencyId', principal: 'currencyId',
  outstanding: 'currencyId', estimatedValue: 'currencyId', referenceValue: 'referenceCurrencyId',
  funds: 'fundsCurrencyId', assetsEstimate: 'assetsCurrencyId', liquidityEstimate: 'liquidityCurrencyId',
};

function accountCurrency(value: unknown) {
  return value && typeof value === 'object' && 'currencyId' in value ? value.currencyId : undefined;
}

export function monetaryField(key: string, value: unknown, parent: unknown, currencies?: CurrencyRegistry, balanceCurrency?: string) {
  if (!currencies || (value !== null && (typeof value !== 'number' || !Number.isSafeInteger(value)))) return;
  const record = parent as Record<string, unknown> | undefined;
  const id = key === 'cash' || key === 'onlineBalance' ? balanceCurrency
    : key === 'sourceMinor' ? accountCurrency(record?.from)
    : key === 'targetMinor' ? accountCurrency(record?.to)
    : key === 'price' ? accountCurrency(record?.account)
    : Object.hasOwn(currencyField, key) ? record?.[currencyField[key]] ?? (key === 'amount' ? accountCurrency(record?.account) : undefined)
    : undefined;
  if (typeof id === 'string' && Object.hasOwn(currencies, id))
    return recordMoney(value, id, currencies);
}
