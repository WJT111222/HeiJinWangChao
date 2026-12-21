import { IDBFactory } from 'fake-indexeddb';
import { expect, it, onTestFinished, vi } from 'vitest';
import { readSession } from '../assistant/session';
import { atPath, parsePointer } from '../domain/playerVariables';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { SaveRepository } from '../services/storage/saveRepository';
import { defaultSettings } from '../ui/settings/model';
import { archiveAssetsState } from './fixtures/archiveAssets';

async function delegation(question: string, state = archiveAssetsState()) {
  const repository = await SaveRepository.open('assistant-money-edits', new IDBFactory());
  onTestFinished(() => repository.close());
  const entry = { state };
  await repository.importBackup(entry, (await repository.compareBackup(entry)).confirmation);
  const { saveId, createdAt } = state;
  const load = () => repository.loadGame(saveId);
  const { instance } = await load();
  const onVariablesSaved = vi.fn();
  const session = readSession({ scope: { saveId, createdAt, instance }, repository, settings: defaultSettings,
    actions: { onVariablesSaved, saveSettings: vi.fn() } }, [], question, []);
  const tool = session.tools.find('variables_edit')!;
  async function run(...changes: Record<string, unknown>[]) {
    await session.beforeModel();
    return (await tool.run({ changes }, new AbortController().signal)).evidence.operation!;
  }
  const value = async (path: string) => atPath((await load()).state, parsePointer(path));
  return { run, load, value, onVariablesSaved };
}

const asset = '/economy/vehicles/car/estimatedValue';
const debt = '/economy/debts/loan/outstanding';
const add = (path: string, value: number | string, unit: 'major' | 'minor' = 'major') => ({ path, op: 'add', value, unit });

it.each([
  ['车辆估值', asset, 650000],
  ['债务未偿金额', debt, 1260000],
] as const)('同一委托再次以最小单位增加%s，原子事务只提交一次', async (label, path, initial) => {
  const { run, value, onVariablesSaved } = await delegation('请把' + label + ' ' + path + ' 增加12.29元');
  expect(await run(add(path, '12.29'))).toMatchObject({ status: 'applied' });
  expect(await value(path)).toBe(initial + 1229);
  const receipt = await run(add('variable:' + path, 1229, 'minor'));
  expect(await value(path)).toBe(initial + 1229);
  expect(receipt).toMatchObject({ status: 'applied', replayed: true,
    changes: [{ path, before: initial, after: initial + 1229 }] });
  expect(onVariablesSaved).toHaveBeenCalledTimes(1);
});

it('关联批量覆盖收入、债务本金、房产估值、物品参考价和账户，按各自币种与精度只提交一次', async () => {
  const state = archiveAssetsState();
  state.economy.currencies.TAEL = { id: 'TAEL', name: '银两', symbol: '两', precision: 5 };
  state.economy.properties['asset-home'].currencyId = 'TAEL';
  state.items.coat.referenceCurrencyId = 'KWD';
  state.economy.incomes.wage.currencyId = 'JPY';
  const cases = [
    ['/economy/properties/asset-home/estimatedValue', '0.00011', '银两', 11],
    ['/items/coat/referenceValue', '3.012', 'KWD', 3012],
    ['/economy/incomes/wage/amount', '502', '日元', 502],
    ['/economy/debts/loan/principal', '2.05', '元', 205],
    ['/economy/balances/CNY/cash', '198.05', '元', 19805],
  ] as const;
  const { run, value, onVariablesSaved } = await delegation(cases.map(([path, text, unit]) =>
    '给 ' + path + ' 增加 ' + text + unit).join('，'), state);
  const first = await run(...cases.map(([path, text]) => add(path, text)));
  expect(first).toMatchObject({ status: 'applied' });
  const replay = await run(...cases.map(([path, , , minor]) => ({ path: 'variable:' + path, op: 'add', value: minor })));
  expect(replay).toMatchObject({ status: 'applied', replayed: true, changes: first.changes });
  for (const [path, , , minor] of cases) {
    const before = atPath(state, parsePointer(path)) as number;
    expect(await value(path)).toBe(before + minor);
    expect(replay.changes).toContainEqual({ path, before, after: before + minor });
  }
  expect(onVariablesSaved).toHaveBeenCalledTimes(1);
});

it('同批创建资产后按新增记录币种修订，换单位重放或拆出子操作都不能再加款', async () => {
  const state = archiveAssetsState();
  const root = '/economy/otherAssets/stall';
  const path = root + '/estimatedValue';
  const create = { path: root, op: 'set', value: {
    currencyId: 'KWD', kind: 'other', name: '摊位', ownerRef: { kind: 'protagonist', id: state.protagonist.id },
    estimatedValue: 3200, source: '玩家设定', statusText: '使用中', category: '经营', details: '',
  } };
  const { run, value, onVariablesSaved } = await delegation('新增资产 ' + root + '，给 ' + path + ' 增加 0.012 KWD', state);
  const minor = add(path, 12, 'minor');
  expect(await run(create, add(path, '0.012'), minor)).toMatchObject({
    status: 'failed', changes: [], detail: expect.stringContaining('重复'),
  });
  expect(await value(root)).toBeUndefined();
  expect(await run(create, add(path, '0.012'))).toMatchObject({ status: 'applied' });
  expect(await run(create, minor)).toMatchObject({ replayed: true });
  expect(await run(minor)).toMatchObject({ status: 'failed', changes: [] });
  expect(await value(path)).toBe(3212);
  expect(onVariablesSaved).toHaveBeenCalledTimes(1);
});

it('数值、方向、币种和字段按实际委托匹配；同一路径不同金额是独立操作', async () => {
  const { run, value, onVariablesSaved } = await delegation('请将日常代步车的车辆估值增加人民币12.29元，车辆估值再减少1.5元');
  for (const change of [add(asset, '12.30'), add(asset, '-12.29'), add(debt, '12.29'),
    add('/economy/properties/asset-home/estimatedValue', '12.29'), add('/economy/balances/CNY/cash', '12.29'),
    { ...add(asset, '12.29'), op: 'set' }])
    expect(await run(change)).toMatchObject({ status: 'failed', changes: [] });
  expect(onVariablesSaved).not.toHaveBeenCalled();
  expect(await run(add(asset, '12.29'), add(asset, '-1.50'))).toMatchObject({ status: 'applied' });
  const replay = await run(add(asset, 1229, 'minor'), add(asset, -150, 'minor'));
  expect(replay).toMatchObject({ replayed: true, changes: [{ path: asset, before: 650000, after: 651079 }] });
  expect(await value(asset)).toBe(651079);
  expect(onVariablesSaved).toHaveBeenCalledTimes(1);
});

it('玩家明确委托自主估价时允许根据现状选择金额；精度超标或指定其他币种不能扩大权限', async () => {
  const session = await delegation('根据市场行情自行调整车辆估值。');
  const chosen = { path: asset, op: 'set', value: '3250.01', unit: 'major' };
  expect(await session.run(chosen)).toMatchObject({ status: 'applied' });
  expect(await session.run({ ...chosen, value: 325001, unit: 'minor' })).toMatchObject({ replayed: true });
  expect(await session.value(asset)).toBe(325001);
  const precise = await delegation('车辆估值增加12.291元，车辆估值增加13美元');
  expect((await precise.run(add(asset, '12.29'))).status).toBe('failed');
  expect((await precise.run(add(asset, '13'))).status).toBe('failed');
  expect(precise.onVariablesSaved).not.toHaveBeenCalled();
});

it('先改币种再调整估值时以该步的币种解读；原币和新币同额不会互相吞掉', async () => {
  const currency = '/economy/vehicles/car/currencyId';
  const { run, value, onVariablesSaved } = await delegation(
    '给 ' + asset + ' 增加人民币1.23元，把 ' + currency + ' 改为KWD，给 ' + asset + ' 增加0.123 KWD',
  );
  expect((await run(add(asset, '1.23'))).status).toBe('applied');
  const changeCurrency = { path: currency, op: 'set', value: 'KWD' };
  expect((await run(changeCurrency, add(asset, '0.123'))).status).toBe('applied');
  expect(await run(changeCurrency, add(asset, 123, 'minor'))).toMatchObject({ replayed: true });
  expect(await value(asset)).toBe(650246);
  expect(await value(currency)).toBe('KWD');
  expect(onVariablesSaved).toHaveBeenCalledTimes(2);
});

it('追加新对象后引用其金额字段，重复单位在第一次写入之前就能识别，非金额积分不受影响', async () => {
  const state = archiveAssetsState();
  state.system = initializeSystem(createSystemConfig('checkin'));
  const products = '/system/shop/products', price = products + '/0/price', path = products + '/0/delivery/amount';
  const create = { path: products, op: 'push', value: { id: 'credit', name: '现金券', description: '测试兑换券',
    price: 10, delivery: { kind: 'money', currencyId: 'KWD', amount: 1000, account: 'cash' } } };
  const { run, value } = await delegation('请追加商品 ' + products + '，给 ' + path + ' 增加0.012 KWD，给 ' + price + ' 增加2', state);
  const points = { op: 'add', path: price, value: 2 };
  const major = add(path, '0.012'), minor = add(path, 12, 'minor');
  expect(await run(create, major, minor, points)).toMatchObject({
    status: 'failed', changes: [], detail: expect.stringContaining('重复'),
  });
  expect(await value(products)).toEqual([]);
  expect(await run(create, major, points)).toMatchObject({ status: 'applied' });
  expect(await run(create, minor, points)).toMatchObject({ replayed: true });
  expect(await value(path)).toBe(1012);
  expect(await value(price)).toBe(12);
});

it.each([
  '请自行调整车辆估值，但把日常代步车的车辆估值增加12.29元。',
  '请把日常代步车的车辆估值增加12.29元，车辆估值可自行调整。',
  '车辆估值可自行调整并且日常代步车的车辆估值增加12.29元。',
])('同车同字段的精确金额优先于开放委托，其他车辆仍可自主估值 · %s', async question => {
  const state = archiveAssetsState();
  state.economy.vehicles.van = { ...state.economy.vehicles.car, id: 'van', name: '备用货车', plate: '渝A·00002' };
  const other = '/economy/vehicles/van/estimatedValue';
  const { run, value, onVariablesSaved } = await delegation(question, state);
  const chosen = { ...add(other, '8023.45'), op: 'set' };
  expect(await run(add(asset, '12.30'))).toMatchObject({ status: 'failed', changes: [] });
  expect(await run(chosen, add(asset, -1229, 'minor'))).toMatchObject({ status: 'failed', changes: [] });
  expect(await run({ ...add(asset, '12.29'), op: 'set' })).toMatchObject({ status: 'failed', changes: [] });
  expect(await value(asset)).toBe(650000);
  expect(await value(other)).toBe(650000);
  expect(onVariablesSaved).not.toHaveBeenCalled();
  expect(await run(chosen, add(asset, '12.29'))).toMatchObject({ status: 'applied' });
  expect(await run(chosen, add(asset, 1229, 'minor'))).toMatchObject({ replayed: true });
  expect(await value(asset)).toBe(651229);
  expect(await value(other)).toBe(802345);
  expect(onVariablesSaved).toHaveBeenCalledTimes(1);
});

it('同一债务的未偿金额有精确指令时，不限制另一字段本金的自主调整', async () => {
  const principal = '/economy/debts/loan/principal';
  const { run, value } = await delegation('请自行调整债务，但把合作贷款机构的未偿金额增加12.29元。');
  expect(await run(add(debt, 1230, 'minor'))).toMatchObject({ status: 'failed', changes: [] });
  expect(await run(add(principal, '20'), add(debt, '12.29'))).toMatchObject({ status: 'applied' });
  expect(await value(principal)).toBe(1802000);
  expect(await value(debt)).toBe(1261229);
});

it.each(['12.29美元', '12.291元'])('同一车辆指定的金额 %s 不适用于人民币分时，不能退回自主估值', async amount => {
  const { run, value, onVariablesSaved } = await delegation('请自行调整车辆估值，但把日常代步车的车辆估值增加' + amount + '。');
  expect(await run(add(asset, '12.29'))).toMatchObject({ status: 'failed', changes: [] });
  expect(await value(asset)).toBe(650000);
  expect(onVariablesSaved).not.toHaveBeenCalled();
});

it('多币种现金同符号、未知和零余额时不猜币种，明确日元修正仅按原币写入一次', async () => {
  const state = archiveAssetsState();
  state.economy.currencies.STORY_YEN = { id: 'STORY_YEN', name: '旧港银', symbol: '¥', precision: 3 };
  state.economy.balances = { JPY: { cash: 100 }, USD: { cash: null }, CNY: { cash: 0 }, STORY_YEN: { cash: 3500 } };
  const cny = '/economy/balances/CNY/cash', yen = '/economy/balances/JPY/cash';
  for (const instruction of ['请把现金增加100元', '请把现金增加¥100']) {
    const { load, run, onVariablesSaved } = await delegation(instruction, state);
    expect(await run(add(cny, 100))).toMatchObject({ status: 'failed' });
    expect((await load()).state.economy.balances).toEqual(state.economy.balances);
    expect(onVariablesSaved).not.toHaveBeenCalled();
  }
  const { run, load, onVariablesSaved } = await delegation('请把日元现金增加100日元', state);
  expect(await run(add(yen, 100))).toMatchObject({ status: 'applied' });
  expect(await run(add(yen, 100, 'minor'))).toMatchObject({ status: 'applied', replayed: true });
  expect(onVariablesSaved).toHaveBeenCalledTimes(1);
  expect((await load()).state.economy.balances).toEqual({ ...state.economy.balances, JPY: { cash: 200 } });
});
