import { readBalance, setBalance } from './economy/accounts';
import { commandCurrencyId } from './economy/legacy';
import { z } from 'zod';
import { MoneySchema, TextSchema, requireData } from './common';
import { AccountRefSchema } from './economy/money';
import { commandCurrency, ExpectedIncomeSchema } from './economy/schema';
import type { GameState } from './state';

// Reuse the existing income record. This is an expectation, never a receipt or credit.
export const OpeningInitialStateSchema = z.strictObject({
  weatherText: TextSchema.optional(), environmentText: TextSchema.optional(),
  cash: MoneySchema.optional(), onlineBalance: MoneySchema.optional(),
  balances: z.array(z.strictObject({ account: AccountRefSchema, amount: MoneySchema })).optional(),
  expectedIncomes: z.array(ExpectedIncomeSchema.extend(commandCurrency)).max(30).optional(),
}).refine(value => Object.keys(value).length > 0, '初始化至少提供一个字段');

export function initializeOpeningState(state: GameState, changes: z.infer<typeof OpeningInitialStateSchema>, newEntity: (id: string) => void) {
  requireData(state.openingInitializationPending && state.turnNumber === 0 && state.revision === 0 && state.journal.length === 0,
    'OPENING_INITIALIZATION', '仅新创建且尚未结算的开局可初始化一次');
  for (const field of ['weatherText', 'environmentText'] as const) if (changes[field] !== undefined) {
    requireData(state[field] === '' || state[field] === changes[field], 'INITIAL_VALUE_CONFLICT', '不能覆盖已有明确初始数据');
    state[field] = changes[field];
  }
  const balances = [...(changes.balances ?? [])];
  for (const kind of ['cash', 'onlineBalance'] as const) {
    const amount = changes[kind];
    if (amount !== undefined) balances.push({ account: { currencyId: 'CNY', kind }, amount });
  }
  for (const { account, amount } of balances) {
    const known = readBalance(state.economy, account);
    requireData(known == null || known === amount, 'INITIAL_VALUE_CONFLICT', '不能覆盖已有明确初始数据');
    setBalance(state.economy, account, amount);
  }
  for (const income of changes.expectedIncomes ?? []) {
    newEntity(income.id);
    requireData(!income.expectedAt || Date.parse(income.expectedAt) >= Date.parse(state.worldClock),
      'INCOME_TIME', '初始预期收入日期不能早于当前游戏时间');
    state.economy.incomes[income.id] = { ...income, currencyId: commandCurrencyId(state.economy.currencies, income.currencyId) };
  }
  delete state.openingInitializationPending;
}
