import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { internationalCurrencySuggestion as suggest } from '../domain/cities/currency';
import currencyData from '../domain/cities/currencyData.json';
import { commitCommands, type DomainCommand } from '../domain/commands';
import { builtInCurrencies, CurrencySchema, parseAmount, registerCurrency } from '../domain/economy/money';
import { openingCityContext } from '../domain/openingCity';
import { backupSummary, parseBackup, serializeBackup } from '../services/storage/backup';
import { SaveRepository } from '../services/storage/saveRepository';
import { buildCreationState, newCreation } from '../ui/creation/model';
import { defaultSettings } from '../ui/settings/model';
import { gameTime } from './fixtures/game';
import { completeDraft, submission } from './fixtures/turn';

const brazil = { id: 'geo-gn-3448439', name: 'São Paulo', region: '巴西', code: 'BR' };
function opening({ id, name, region, code } = brazil, pending = false) {
  const form = newCreation();
  form.saveId = 'save-a';
  form.person = { name: '林舟', age: '30', gender: '男性', appearance: '', personality: '' };
  form.customProfession = '记者';
  form.city = 'custom';
  form.customCity = { id, name, region, geography: {
    country: { code, name: region }, source: 'geonames', dataVersion: '3.0.2',
  } };
  if (!pending) {
    delete form.clockMode; // Phase 1 fixed V2 draft without a city time zone.
    delete form.openingTimePending;
    form.worldClock = gameTime;
  }
  const state = buildCreationState(form, defaultSettings());
  expect(form.customCity.geography).not.toHaveProperty('currencySuggestion');
  return state;
}

describe('国际开局的当地币种建议', () => {
  it('索引中的小数精度和名称都符合登记契约，按代表日期核对唯一定义的覆盖数', () => {
    for (const [id, data] of Object.entries(currencyData.definitions))
      expect(CurrencySchema.parse({ id, ...data })).toEqual({ id, ...data });
    expect(Object.keys(currencyData.regions).filter(code => suggest(code, '2026-12-20'))).toHaveLength(242);
    expect(Object.keys(builtInCurrencies)).toEqual(['CNY', 'HKD', 'MOP', 'USD', 'EUR', 'GBP', 'JPY', 'KWD']);
  });

  it.each([
    ['JP', 'JPY', 0], ['CL', 'CLP', 0], ['BR', 'BRL', 2], ['DE', 'EUR', 2],
    ['NZ', 'NZD', 2], ['ZA', 'ZAR', 2], ['IQ', 'IQD', 3], ['KW', 'KWD', 3],
  ] as const)('%s 采用现有最小单位契约', (code, id, precision) => {
    const currency = suggest(code, gameTime)!;
    expect(currency).toMatchObject({ id, precision });
    if (builtInCurrencies[id]) expect(currency).toEqual(builtInCurrencies[id]);
    expect(parseAmount('1', currency)).toEqual({ currencyId: id, minor: 10 ** precision });
    expect(() => parseAmount('1.' + '1'.repeat(precision + 1), currency)).toThrow();
  });

  it('按游戏当地日期筛选，过渡期首尾均不推断，并对不支持的历史币种留空', () => {
    expect(suggest('BG', '2025-12-31T23:59:59-03:00')?.id).toBe('BGN');
    expect(suggest('BG', '2026-01-01T00:00:00+02:00')).toBeUndefined();
    expect(suggest('BG', '2026-01-31')).toBeUndefined();
    expect(suggest('BG', '2026-02-01T00:00:00+02:00')?.id).toBe('EUR');
    expect(suggest('DE', '1998-12-31')).toBeUndefined();
    expect(suggest('DE', '2001-01-01')).toBeUndefined();
    expect(suggest('JP', '1850-01-01')).toBeUndefined();
  });

  it('国内地区、未知、多币并行、非十进制及未定时间均不产生国际建议或默认账户', () => {
    for (const code of ['CN', 'HK', 'MO', 'TW', 'ZZ', 'constructor', 'PA', 'LS', 'ZW', 'MG', 'MR'])
      expect(suggest(code, gameTime)).toBeUndefined();
    expect(suggest('BR')).toBeUndefined();
    expect(suggest('BR', '2026-02-30')).toBeUndefined();
    for (const state of [opening(brazil, true), opening({ id: 'geo-gn-3703443', name: 'Panamá', region: '巴拿马', code: 'PA' })]) {
      expect(openingCityContext(state)).not.toHaveProperty('currencySuggestion');
      expect(state.economy.balances).toEqual({});
      expect(state.economy.currencies).toEqual(builtInCurrencies);
    }
  });

  it('同 ID 自定义币种优先，读取及备份保留原有精度、金额与兑换回执', async () => {
    const state = opening();
    const custom = { id: 'BRL', name: '旧档币', symbol: '旧', precision: 4 };
    state.economy.currencies.BRL = custom;
    state.economy.balances.BRL = { cash: 15_000 };
    state.economy.balances.USD = { onlineBalance: 1000 };
    expect(suggest('BR', gameTime, state.economy.currencies)).toBeUndefined();
    expect(openingCityContext(state)).not.toHaveProperty('currencySuggestion');
    expect(() => registerCurrency(state.economy.currencies, suggest('BR', gameTime)!))
      .toThrow(expect.objectContaining({ code: 'CURRENCY_CONFLICT' }));
    const settled = commitCommands(state, 'custom-brl', 0, [exchange], state.updatedAt);
    expect(settled.economy.balances).toEqual({ BRL: { cash: 5000 }, USD: { onlineBalance: 1020 } });
    expect(settled.appliedCommands.at(-1)?.exchange?.netTargetMinor).toBe(20);
    const entry = await roundTrip(settled);
    expect(entry.state.economy.currencies.BRL).toEqual(custom);
    expect(entry.state.economy).toEqual(settled.economy);
    expect(entry.state.appliedCommands).toEqual(settled.appliedCommands);
  });
});

const exchange = {
  type: 'ExchangeFunds', commandId: 'exchange-brl', evidence: '按明确成交报价兑换',
  from: { currencyId: 'BRL', kind: 'cash' }, to: { currencyId: 'USD', kind: 'onlineBalance' }, sourceMinor: 10_000,
  quote: { fromCurrencyId: 'BRL', toCurrencyId: 'USD', rate: '0.2', asOf: gameTime, source: 'player', note: '柜台确认' },
} as const;
const asset = {
  id: 'watch', ownerRef: { kind: 'protagonist', id: 'protagonist' }, kind: 'other', name: '旧表', category: '收藏',
  details: '保留原估值', currencyId: 'JPY', estimatedValue: 5000, statusText: '已持有', source: '玩家设定',
} as const;
const draftWith = (repo: SaveRepository, commands: DomainCommand[]) => completeDraft(repo, {
  useEntityStage: false, variables: { commands, rejectedSuggestions: [], unresolved: [] },
  world: { worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] },
});
async function roundTrip(state: ReturnType<typeof opening>) {
  const backup = await parseBackup(await serializeBackup([{ summary: backupSummary(state), state }], 'international'));
  const entry = backup.entries[0];
  if (!entry.ok) throw new Error(entry.error);
  return entry;
}

describe('国际城市建档及正式结算', () => {
  it.each([
    [{ id: 'geo-gn-1850147', name: '東京', region: '日本', code: 'JP' }, 'JPY', 0],
    [{ id: 'geo-gn-98182', name: 'بغداد', region: '伊拉克', code: 'IQ' }, 'IQD', 3],
  ] as const)('%s 仅登记建议，玩家明确的其他币种优先', async (city, id, precision) => {
    const state = opening(city);
    expect(state.economy.currencies[id]).toMatchObject({ id, precision });
    expect(state.openingCityProfile).toMatchObject({ geography: { currencySuggestion: state.economy.currencies[id] } });
    expect(openingCityContext(state)?.currencySuggestion).toContain(id);
    expect(state.economy.balances).toEqual({});
    const repo = await SaveRepository.open('international-' + id, new IDBFactory());
    try {
      await repo.create(state);
      const draft = await draftWith(repo, [{ type: 'InitializeOpeningState', commandId: 'explicit', evidence: '玩家指定欧元',
        changes: { balances: [{ account: { currencyId: 'EUR', kind: 'cash' }, amount: 321 }] } }]);
      const first = await repo.commitTurn(submission(draft));
      expect(first.state.economy.balances).toEqual({ EUR: { cash: 321 } });
      expect(openingCityContext(first.state)).not.toHaveProperty('currencySuggestion');
    } finally { repo.close(); }
  });

  it('余额、资产原币及兑换保留到重开和跨库导入，失败原子回滚、重复提交幂等、撤回还原', async () => {
    const factory = new IDBFactory();
    let repo = await SaveRepository.open('international-fx', factory);
    const imported = await SaveRepository.open('international-import', factory);
    try {
      const state = opening();
      expect(state.economy.currencies.BRL).toEqual({ id: 'BRL', name: '巴西雷亚尔', symbol: 'R$', precision: 2 });
      expect(state.economy.balances).toEqual({});
      await repo.create(state);
      const draft = await draftWith(repo, [
        { type: 'InitializeOpeningState', commandId: 'init', evidence: '原币账户', changes: { balances: [
          { account: exchange.from, amount: 15_000 }, { account: exchange.to, amount: 1000 },
        ] } },
        { type: 'AcquireAsset', commandId: 'asset', evidence: '已有资产', asset },
      ]);
      const first = await repo.commitTurn(submission(draft, '去柜台办理兑换'));
      expect(first.state.economy.balances).toEqual({ BRL: { cash: 15_000 }, USD: { onlineBalance: 1000 } });
      expect(first.state.economy.otherAssets.watch).toEqual(asset);
      const before = structuredClone(first.state);
      expect(() => commitCommands(first.state, 'invalid', first.state.revision, [{ ...exchange, sourceMinor: 15_001 }]))
        .toThrow(expect.objectContaining({ code: 'INSUFFICIENT_FUNDS' }));
      expect(first.state).toEqual(before);
      const request = submission(await draftWith(repo, [
        { type: 'SetWorldClock', commandId: 'time', evidence: '柜台办理', worldClock: '2026-10-18T08:01:00+08:00' },
        exchange,
      ]));
      const settled = await repo.commitTurn(request);
      expect(settled.state.economy.balances).toEqual({ BRL: { cash: 5000 }, USD: { onlineBalance: 3000 } });
      expect(settled.state.economy.otherAssets.watch).toEqual(asset);
      const replay = await repo.commitTurn(request);
      expect(replay.state.appliedCommands.filter(row => row.exchange)).toHaveLength(1);
      expect(replay.state.economy).toEqual(settled.state.economy);
      repo.close();
      repo = await SaveRepository.open('international-fx', factory);
      const loaded = await repo.load(state.saveId);
      const entry = await roundTrip(loaded);
      await imported.importBackup(entry, (await imported.compareBackup(entry)).confirmation);
      for (const restored of [loaded, await imported.load(state.saveId)]) {
        expect(restored.openingCityProfile).toEqual(state.openingCityProfile);
        expect(restored.economy).toEqual(settled.state.economy);
        expect(restored.appliedCommands).toEqual(settled.state.appliedCommands);
      }
      const undo = await repo.undoTurn({ saveId: state.saveId, expectedRevision: settled.state.revision,
        expectedDraft: settled.draft, operationId: 'undo-international-fx' });
      expect(undo.state.economy).toEqual(first.state.economy);
      expect(undo.state.appliedCommands).toEqual(first.state.appliedCommands);
    } finally { repo.close(); imported.close(); }
  });
});
