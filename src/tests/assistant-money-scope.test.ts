import { expect, it } from 'vitest';
import { balanceMinor, permitsBalance } from '../assistant/moneyScope';
import { worldState } from './fixtures/world';

const state = worldState();
const cash = '/economy/balances/CNY/cash';
const credit = { path: cash, op: 'add', unit: 'major', value: '500.25' };

it('现金委托与供应商调用的金额按已登记币种精度比较，主单位、小单位和知识目录路径有相同幂等值', () => {
  const request = '请直接修改当前存档，查找名叫现场人物的 NPC 并改名为江衡，同时给我的人民币现金增加 500.25 元。只执行一次，改完请读回核对。';
  for (const row of [credit, { ...credit, value: 500.25 }, { ...credit, unit: 'minor', value: 50025 },
    { op: 'add', path: 'variable:' + cash, value: 50025 }]) {
    expect(balanceMinor(row, state)).toBe(50025);
    expect(permitsBalance(request, row, state)).toBe(true);
    expect(permitsBalance('请先查一下人民币现金，再给我增加 500.25 元人民币现金。', row, state)).toBe(true);
  }
  for (const patch of [{ op: 'set' }, { value: '-500.25' }, { value: '500.26' }, { value: 50025 },
    { path: cash.replace('CNY', 'USD') }, { path: cash.replace('cash', 'onlineBalance') }])
    expect(permitsBalance(request, { ...credit, ...patch }, state)).toBe(false);
});

it('两个货币委托的金额、方向、账户不串用，明确目标余额不能当成增量', () => {
  const request = '现金增加人民币500.25元，然后把美元线上余额调到100元。';
  const online = { path: '/economy/balances/USD/onlineBalance', op: 'set', value: 10000 };
  expect(permitsBalance(request, credit, state)).toBe(true);
  expect(permitsBalance(request, online, state)).toBe(true);
  expect(permitsBalance(request, { ...online, op: 'add' }, state)).toBe(false);
  expect(permitsBalance(request, { ...online, value: 50025 }, state)).toBe(false);
  expect(permitsBalance(request, { ...credit, value: '100' }, state)).toBe(false);
  expect(permitsBalance('人民币现金减去五百元', { ...credit, value: '-500' }, state)).toBe(true);
  expect(permitsBalance('人民币现金减去五百元', { ...credit, value: '500' }, state)).toBe(false);
  expect(permitsBalance('人民币现金清零', { op: 'set', path: cash, value: 0 }, state)).toBe(true);
  expect(permitsBalance('现金增至1.5万元', { op: 'set', path: cash, value: 1500000 }, state)).toBe(true);
  expect(permitsBalance('设置人民币现金为1,234.56元', { op: 'set', path: cash, value: 123456 }, state)).toBe(true);
  expect(permitsBalance('给 variable:' + cash + ' 增加 50025', credit, state)).toBe(true);
});

it('精度和未知币种不推断，零位、三位与自定义精度按存档处理，不将畸形输入归作已执行过的金额', () => {
  const custom = worldState();
  custom.economy.currencies.TAEL = { id: 'TAEL', name: '银两', symbol: '两', precision: 5 };
  const row = (id: string, value: string) => ({ ...credit, path: cash.replace('CNY', id), value });
  expect(balanceMinor(row('JPY', '500'), custom)).toBe(500);
  expect(balanceMinor(row('KWD', '-10.011'), custom)).toBe(-10011);
  expect(balanceMinor(row('TAEL', '0.00001'), custom)).toBe(1);
  expect(permitsBalance('请给银两现金增加0.00001', row('TAEL', '0.00001'), custom)).toBe(true);
  for (const bad of [row('ABC', '10'), row('JPY', '1.1'), row('CNY', '0.001'), row('TAEL', 'Infinity'),
    row('USD', '9007199254740991.11'), { ...credit, value: null }, { ...credit, path: '/npc/test/name' }])
    expect(balanceMinor(bad, custom)).toBeUndefined();
});
