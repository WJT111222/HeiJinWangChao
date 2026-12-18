import { expect, it } from 'vitest';
import { registerCurrency } from '../domain/economy/money';
import { validateVariableEdit } from '../domain/playerVariables';
import { amountSummaries, balanceFields } from '../ui/panels/economyView';
import { monetaryField } from '../ui/panels/moneyFields';
import { recordMoney } from '../ui/panels/playerView';
import { diffTurn } from '../ui/game/turnChanges';
import { phoneGame } from './fixtures/phone';

it('按原币生成账户和收入合计，并区分空账户、未知和零', () => {
  const game = phoneGame();
  const { economy } = game;
  economy.balances.JPY = { cash: 0 };
  economy.balances.KWD = { onlineBalance: null };
  economy.balances.USD = {};
  expect(balanceFields(economy).filter(row => row.id !== 'CNY').map(row => [row.id, row.text])).toEqual([
    ['JPY', '0 JPY'], ['JPY', '未建立'], ['KWD', '未建立'], ['KWD', '未确认 · KWD'],
  ]);
  expect(amountSummaries([
    { currencyId: 'HKD', amount: 100 },
    { currencyId: 'HKD', amount: null },
    { currencyId: 'CNY', amount: 200 },
  ], row => row.amount)).toMatchObject([
    { id: 'HKD', summary: { known: 100n, knownCount: 1, unknownCount: 1 } },
    { id: 'CNY', summary: { known: 200n, knownCount: 1, unknownCount: 0 } },
  ]);
  expect(recordMoney(-12n, 'KWD', economy.currencies)).toBe('-0.012 KWD');
  expect(recordMoney(12345n, 'JPY', economy.currencies)).toBe('12,345 JPY');
  expect(monetaryField('price', 40, { price: 40, delivery: { currencyId: 'KWD' } }, economy.currencies)).toBeUndefined();
  expect(monetaryField('price', 40, { account: { currencyId: 'KWD', kind: 'cash' } }, economy.currencies)).toBe('0.040 KWD');
});

it('保留已有权限下的多币种金额修订，拒绝非法币种、越界金额和无效权属引用', () => {
  const original = phoneGame();
  original.economy.currencies = registerCurrency(original.economy.currencies, { id: 'LOCAL3', name: '银两', symbol: '¥', precision: 3 });
  original.items.note = { id: 'note', name: '票据', quantity: 1, category: 'document', conditionText: '完好' };
  const updated = structuredClone(original);
  updated.economy.balances.HKD = { cash: 111, onlineBalance: null };
  Object.assign(updated.economy.incomes.royalty, { currencyId: 'HKD', amount: 12500 });
  Object.assign(updated.economy.debts.mortgage, { currencyId: 'USD', principal: 5000, outstanding: 2500 });
  Object.assign(updated.economy.properties.flat, { currencyId: 'JPY', estimatedValue: 123456789 });
  Object.assign(updated.items.note, { referenceCurrencyId: 'LOCAL3', referenceValue: 1234 });
  Object.assign(updated.organizations.org, { assetsCurrencyId: 'USD', assetsEstimate: 8500,
    liquidityCurrencyId: 'MOP', liquidityEstimate: 2560 });
  const saved = validateVariableEdit(original, updated);
  expect(saved.economy).toEqual(updated.economy);
  expect(saved.items).toEqual(updated.items);
  expect(saved.organizations).toEqual(updated.organizations);
  expect(saved.economy.currencies).toEqual(original.economy.currencies);
  expect(saved.economy.properties.flat.ownerRef).toEqual(original.economy.properties.flat.ownerRef);
  expect(validateVariableEdit(original, updated).protagonist).toEqual(original.protagonist);
  const invalid = structuredClone(updated);
  invalid.economy.balances.HKD.cash = Number.MAX_SAFE_INTEGER + 1;
  expect(() => validateVariableEdit(original, invalid)).toThrow();
  invalid.economy.balances.HKD.cash = 1;
  invalid.economy.incomes.royalty.currencyId = 'MISSING';
  expect(() => validateVariableEdit(original, invalid)).toThrow();
  invalid.economy.incomes.royalty.currencyId = 'HKD';
  invalid.economy.properties.flat.ownerRef = { kind: 'npc', id: 'missing' };
  expect(() => validateVariableEdit(original, invalid)).toThrow();
  invalid.economy.properties.flat.ownerRef = original.economy.properties.flat.ownerRef;
  invalid.economy.currencies.LOCAL3 = { ...invalid.economy.currencies.LOCAL3, precision: 1 };
  expect(() => validateVariableEdit(original, invalid)).toThrow();
});

it('历史对比显示原币增减，并保留零、未建立和未知余额的区别', () => {
  const before = phoneGame();
  before.economy.balances.JPY = { cash: 2 };
  const after = structuredClone(before);
  after.economy.balances.JPY = { cash: 0, onlineBalance: null };
  after.economy.properties.flat.estimatedValue = 1234;
  after.economy.properties.flat.currencyId = 'KWD';
  const changes = diffTurn(before, after).flatMap(group => group.rows);
  expect(changes).toEqual(expect.arrayContaining([
    expect.objectContaining({ subject: 'JPY 现金', value: '-2 JPY', detail: '2 JPY → 0 JPY' }),
    expect.objectContaining({ subject: 'JPY 线上资金', detail: '未建立 → 未确认 · JPY' }),
    expect.objectContaining({ subject: '临江公寓', field: '资产估值', newValue: '1.234 KWD' }),
  ]));
});
