import capturedMoney from './fixtures/storage-v18-money.json' with { type: 'json' };
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { commitCommands, fingerprint } from '../domain/commands';
import { postAmount, readBalance, setBalance, transferAmount } from '../domain/economy/accounts';
import { economyForModel } from '../prompts/economyContext';
import { addAmounts, builtInCurrencies, formatAmount, parseAmount, registerCurrency, totalsByCurrency } from '../domain/economy/money';
import { GameStateSchema } from '../domain/state';
import { TurnSubmissionSchema } from '../domain/turnCommit';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { backupSummary, parseBackup, serializeBackup } from '../services/storage/backup';
import { request } from '../services/storage/idb';
import { migrateSave } from '../services/storage/migrations';
import { SaveRepository, saveDatabaseVersion } from '../services/storage/saveRepository';
import { archiveAssetsState } from './fixtures/archiveAssets';
import { game } from './fixtures/game';
import { legacyMoneyFixture } from './fixtures/legacyMoney';
import { installHistoricalDatabase, storageHistory, type HistoricalDatabase } from './fixtures/storageHistory';
import { submission } from './fixtures/turn';

const currency = { id: 'HIST_TAEL', name: '地方记账银两', symbol: '两', precision: 3 };
const usdCash = { currencyId: 'USD', kind: 'cash' } as const;
const usdOnline = { currencyId: 'USD', kind: 'onlineBalance' } as const;
const cnyCash = { currencyId: 'CNY', kind: 'cash' } as const;

describe('货币最小单位与账户', () => {
  it('保留未建户、未知、已知零三个状态；各币种持有与转账隔离', () => {
    const { economy } = game();
    expect(readBalance(economy, usdCash)).toBeUndefined();
    setBalance(economy, usdCash, null);
    expect(readBalance(economy, usdCash)).toBeNull();
    setBalance(economy, usdCash, 0);
    expect(readBalance(economy, usdCash)).toBe(0);
    setBalance(economy, usdOnline, 15_000);
    transferAmount(economy, usdOnline, usdCash, { currencyId: 'USD', minor: 4_050 });
    expect(readBalance(economy, usdCash)).toBe(4_050);
    expect(readBalance(economy, usdOnline)).toBe(10_950);
    expect(readBalance(economy, cnyCash)).toBe(10_000);
    const before = structuredClone(economy);
    expect(() => transferAmount(economy, usdOnline, cnyCash, { currencyId: 'USD', minor: 200 }))
      .toThrow(expect.objectContaining({ code: 'CURRENCY_MISMATCH' }));
    expect(economy).toEqual(before);
  });

  it('精确读写零位、三位和自定义精度，可统计超过安全整数的只读合计', () => {
    const currencies = registerCurrency({ ...builtInCurrencies }, currency);
    expect(parseAmount('501', currencies.JPY)).toEqual({ currencyId: 'JPY', minor: 501 });
    expect(parseAmount('2.019', currencies.KWD)).toEqual({ currencyId: 'KWD', minor: 2019 });
    expect(formatAmount(parseAmount('0.007', currencies.HIST_TAEL), currencies)).toBe('0.007 HIST_TAEL');
    expect(formatAmount(parseAmount('0', currencies.JPY), currencies)).toBe('0 JPY');
    expect(parseAmount('90071992547409.91', currencies.CNY).minor).toBe(Number.MAX_SAFE_INTEGER);
    expect(formatAmount({ currencyId: 'CNY', minor: Number.MAX_SAFE_INTEGER }, currencies)).toBe('90,071,992,547,409.91 元');
    expect(totalsByCurrency([
      { currencyId: 'USD', minor: Number.MAX_SAFE_INTEGER },
      { currencyId: 'USD', minor: 3 },
      { currencyId: 'CNY', minor: 42 },
    ])).toEqual(new Map([['USD', 9007199254740994n], ['CNY', 42n]]));
    expect(() => addAmounts({ currencyId: 'USD', minor: 1 }, { currencyId: 'CNY', minor: 1 })).toThrow();
  });

  it('识别重复登记、定义冲突、非法币种引用及整数溢出', () => {
    const state = game(), { economy } = state;
    economy.currencies = registerCurrency(economy.currencies, currency);
    expect(registerCurrency(economy.currencies, currency)).toBe(economy.currencies);
    expect(() => registerCurrency(economy.currencies, { ...currency, precision: 2 })).toThrow();
    expect(() => registerCurrency({}, { ...builtInCurrencies.JPY, precision: 2 })).toThrow();
    expect(() => registerCurrency(economy.currencies, { ...currency, id: '¥' })).toThrow();
    expect(() => readBalance(economy, { currencyId: 'OTHER', kind: 'cash' })).toThrow();
    for (const value of ['-1', '1.001', '90071992547409.92', 'NaN', '3e1', '$10'])
      expect(() => parseAmount(value, economy.currencies.CNY), value).toThrow();
    expect(() => parseAmount('1.0', economy.currencies.JPY)).toThrow();
    expect(() => setBalance(economy, usdCash, 1.1)).toThrow();
    expect(() => setBalance(economy, usdCash, -1)).toThrow();
    expect(() => registerCurrency(economy.currencies, { ...currency, id: 'CUSTOM_01', name: '长'.repeat(129) })).toThrow();
    expect(() => registerCurrency(economy.currencies, { ...currency, id: 'CUSTOM_02', symbol: '两'.repeat(17) })).toThrow();
    setBalance(economy, usdCash, Number.MAX_SAFE_INTEGER);
    setBalance(economy, usdOnline, 2);
    expect(() => transferAmount(economy, usdOnline, usdCash, { currencyId: 'USD', minor: 1 })).toThrow();
    expect(() => postAmount(economy, usdOnline, { currencyId: 'USD', minor: 3 }, -1)).toThrow();
    expect(() => transferAmount(economy, usdOnline, usdCash, { currencyId: 'USD', minor: 0 }))
      .toThrow(expect.objectContaining({ code: 'MONEY_RANGE' }));
    expect(readBalance(economy, usdOnline)).toBe(2);
    expect(readBalance(economy, usdCash)).toBe(Number.MAX_SAFE_INTEGER);
    expect(GameStateSchema.safeParse({ ...state, economy: { ...economy, balances: { UNREGISTERED: { cash: 0 } } } }).success).toBe(false);
  });
});

function financialState() {
  const state = archiveAssetsState();
  state.organizations.gang = {
    id: 'gang', kind: 'gang', name: '旧社团', description: '', protagonistRelation: '无关联', relationHistory: [],
    keyNpcIds: [], currentTaskIds: [], industries: [], funds: 409, fundsCurrencyId: 'CNY',
  };
  state.organizations.business = {
    id: 'business', kind: 'business', name: '档案书局', description: '', protagonistRelation: '无关联', relationHistory: [],
    keyNpcIds: [], currentTaskIds: [], sectors: [], businessRelations: [],
    assetsEstimate: Number.MAX_SAFE_INTEGER, assetsCurrencyId: 'CNY', liquidityEstimate: 0, liquidityCurrencyId: 'CNY',
  };
  state.system = initializeSystem(createSystemConfig('checkin'));
  state.economy.balances.CNY = { cash: Number.MAX_SAFE_INTEGER, onlineBalance: null };
  return state;
}

describe('历史数据迁移', () => {
  it.each([10, 11, 12, 13, 14, 15, 16])('V%s 保留每笔原金额、ID、来源和非货币记录', version => {
    const expected = financialState();
    const legacy = legacyMoneyFixture({ ...expected, schemaVersion: version });
    const raw: Record<string, unknown> = legacy;
    if (version === 10) delete raw.phone;
    if (version === 11) raw.phone = { threads: {}, scheduled: [], topics: [] };
    if (version < 16) delete raw.relationshipMode;
    const original = structuredClone(raw);
    const current = migrateSave(raw);
    expect(raw).toEqual(original);
    expect(current.economy).toEqual(expected.economy);
    expect(current.organizations).toEqual(expected.organizations);
    expect(current.items).toEqual(expected.items);
    expect(current.system).toEqual(expected.system);
    expect(current.journal).toEqual(expected.journal);
    expect(current.appliedCommands).toEqual(expected.appliedCommands);
    expect(current.timeline).toEqual(expected.timeline);
    expect(current.turnNumber).toBe(expected.turnNumber);
    expect(current.protagonist.currentWear).toEqual(expected.protagonist.currentWear);
    expect(migrateSave(JSON.parse(JSON.stringify(current)))).toEqual(JSON.parse(JSON.stringify(current)));
  });

  it('正式 V16 纯爱档迁移保留日记原文、来源和全部非货币字段', () => {
    const snapshot = storageHistory.find(entry => entry.label === 'saves-v1.4.5')!;
    const raw = structuredClone(snapshot.stores.find(store => store.name === 'saves')!.rows[0].value) as GameStateSchemaInput;
    const before = structuredClone(raw);
    const current = migrateSave(raw);
    const { economy, schemaVersion, ...rest } = current;
    const { economy: originalEconomy, schemaVersion: originalVersion, ...originalRest } = before;
    expect(schemaVersion).toBe(17);
    expect(originalVersion).toBe(16);
    expect(rest).toEqual(originalRest);
    expect(economy.balances.CNY).toEqual({ cash: originalEconomy.cash, onlineBalance: originalEconomy.onlineBalance });
    expect(current.pureLove?.diaries[0].body).toContain('  早晨');
    expect(raw).toEqual(before);
  });

  it('同一资产保留 CNY 付款回执与独立 USD 估值，备份导入逐字段一致', async () => {
    const state = financialState();
    state.economy.balances.CNY.cash = 100_000;
    const purchase = {
      type: 'PurchaseOtherAsset', commandId: 'purchase-desk', evidence: '使用现金购置书桌', account: 'cash', price: 123,
      asset: { id: 'desk', kind: 'other', name: '书桌', ownerRef: { kind: 'protagonist', id: state.protagonist.id },
        estimatedValue: 200, source: '购置', statusText: '', category: '家具', details: '' },
    } as const;
    const purchased = commitCommands(state, 'independent-valuation', state.revision, [purchase]);
    purchased.economy.otherAssets.desk.currencyId = 'USD';
    purchased.economy.otherAssets.desk.estimatedValue = 12345;
    setBalance(purchased.economy, usdCash, 303);
    const city = structuredClone(purchased);
    city.locations['new-city'] = { id: 'new-city', name: '新城市' };
    city.protagonist.locationId = 'new-city';
    for (const npc of Object.values(city.npc)) if (npc.onScene) npc.locationId = 'new-city';
    const validCity = GameStateSchema.parse(city);
    const parsed = await parseBackup(await serializeBackup([{ summary: backupSummary(validCity), state: validCity }], 'fixture'));
    const entry = parsed.entries[0];
    if (!entry.ok) throw new Error(entry.error);
    expect(entry.state).toEqual(JSON.parse(JSON.stringify(validCity)));
    expect(entry.state.economy.otherAssets.desk).toMatchObject({ currencyId: 'USD', estimatedValue: 12345 });
    expect(entry.state.appliedCommands.at(-1)?.fingerprint).toBe(fingerprint(purchase));
    expect(economyForModel(entry.state).otherAssets.desk).toMatchObject({ currencyId: 'USD', estimatedValue: 12345 });
  });

  it('旧 V18 写入连接关闭；带原 CNY 指令的草稿、历史回执和撤回不会重复结算', async () => {
    const fixture = capturedMoney as HistoricalDatabase;
    const factory = new IDBFactory();
    await installHistoricalDatabase(fixture, factory);
    const oldDb = await request(factory.open(fixture.name, 18));
    const changes: (number | null)[] = [];
    oldDb.onversionchange = event => { changes.push(event.newVersion); oldDb.close(); };
    const repository = await SaveRepository.open(fixture.name, factory);
    vi.stubGlobal('indexedDB', factory);
    try {
      await installHistoricalDatabase(capturedMoney.worldview as HistoricalDatabase, factory);
      const base = await repository.loadGame('save-a');
      expect(changes).toEqual([saveDatabaseVersion]);
      expect(() => oldDb.transaction('saves', 'readwrite')).toThrow();
      await expect(request(factory.open(fixture.name, 18))).rejects.toMatchObject({ name: 'VersionError' });
      expect(base.draft?.userInput).toBe('购买另一本书');
      expect(base.draft?.variables?.result.commands.at(-1)).toMatchObject({ type: 'SpendFunds', amount: 377 });
      const previous = TurnSubmissionSchema.parse(capturedMoney.request);
      const previousReplay = await repository.commitTurn(previous);
      expect(previousReplay.replayed).toBe(true);
      expect(previousReplay.state).toEqual(base.state);
      expect(previousReplay.state.economy.balances.CNY.cash).toBe(9877);
      expect((await repository.exportRaw('save-a')).records.turnReceipts)
        .toEqual(fixture.stores.find(store => store.name === 'turnReceipts')!.rows);
      const submitted = submission(base.draft!);
      const first = await repository.commitTurn(submitted);
      expect(first.state.economy.balances.CNY.cash).toBe(9500);
      const replay = await repository.commitTurn(submitted);
      expect(replay.replayed).toBe(true);
      expect(replay.state).toEqual(first.state);
      expect(first.state.appliedCommands.slice(0, base.state.appliedCommands.length)).toEqual(base.state.appliedCommands);
      const restored = await repository.undoTurn({
        saveId: 'save-a', expectedRevision: first.state.revision, expectedDraft: first.draft, operationId: 'restore-cny',
      });
      expect(restored.state.economy).toEqual(base.state.economy);
      expect(restored.state.pureLove).toEqual(base.state.pureLove);
    } finally { repository.close(); vi.unstubAllGlobals(); }
  });
});

type GameStateSchemaInput = { schemaVersion: number; economy: { cash: number | null; onlineBalance: number | null } };
