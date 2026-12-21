import { validateVariableEdit } from '../domain/playerVariables';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { applySystemDelivery, commitCommands, fingerprint, type DomainCommand } from '../domain/commands';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { setBalance } from '../domain/economy/accounts';
import { convertAmount, playerValuationEntries, settleExchange, valueHoldings, type FxQuote } from '../domain/economy/exchange';
import { builtInCurrencies, type AccountKind } from '../domain/economy/money';
import { initializeSystem, createSystemConfig } from '../domain/systemFlow/templates';
import { redeemSystemProduct, systemPoints } from '../domain/systemFlow/rules';
import { defaultSettings } from '../ui/settings/model';
import { parsePartialVariables, parsePartialWorld } from '../services/validation/partialOutputs';
import { SaveRepository } from '../services/storage/saveRepository';
import { backupSummary, serializeBackup, parseBackup } from '../services/storage/backup';
import { composePrompt } from '../prompts/composer';
import { completeDraft, submission } from './fixtures/turn';
import { game, gameTime, organizationBase, story } from './fixtures/game';

const hero = { kind: 'protagonist', id: 'hero' } as const;
const account = (currencyId: string, kind: AccountKind = 'cash') => ({ currencyId, kind });
const custom = { id: 'TAEL_3', name: '本地银两', symbol: '两', precision: 3 };
const quote: FxQuote = { fromCurrencyId: 'HKD', toCurrencyId: 'CNY', rate: '0.92',
  asOf: gameTime, source: 'player', note: '按柜台实际成交明细' };
const exchange = {
  type: 'ExchangeFunds', commandId: 'exchange-hkd', evidence: '玩家明确委托并成交',
  from: account('HKD'), to: account('CNY', 'onlineBalance'), sourceMinor: 10_000, quote,
} as const;
const receive = (currencyId: string, amount: number, kind: AccountKind = 'cash') => ({
  type: 'ReceiveIncome', commandId: 'receive-' + currencyId, evidence: '已收款',
  income: { id: 'pay-' + currencyId, source: '报酬', amount, currencyId, status: 'received', receivedAt: gameTime, account: kind },
} as const);
const property = { id: 'hk-home', ownerRef: hero, kind: 'property', name: '香港住所', locationId: 'hong-kong',
  currencyId: 'HKD', estimatedValue: 120000000, statusText: '当地估值', source: '已确认取得', ownershipText: '个人所有' } as const;
const buy = { type: 'PurchaseProperty', commandId: 'buy-home', evidence: '美元支付房款', account: account('USD'), price: 5000, property } as const;
const command = (value: string) => '<thinking>事实归账。</thinking><说明></说明><命令>\n' + value + '\n</命令>';
const line = (op: string, path: string, value: unknown) => op + ' ' + path + ' = ' + JSON.stringify(value);
const fxLine = (value: object = {}) => {
  const { type, commandId, evidence, ...payload } = exchange;
  void type; void commandId; void evidence;
  return line('push', 'economy.exchanges', { ...payload, ...value });
};
const commit = (state: ReturnType<typeof game>, round: string, commands: readonly DomainCommand[], world: DomainCommand[] = []) =>
  commitCommands(state, round, state.revision, [...commands], state.updatedAt, undefined, new Set(), world);

describe('多币种余额路径兼容', () => {
  const submit = (state: ReturnType<typeof game>, lines: string[]) =>
    parsePartialVariables(command(lines.join('\n')), state,
      rerollStory(createTurnDraft(state.saveId, state.revision, 'balance-path', 'opening', '结算账目', true, false, false),
        { ...story, turnKind: 'opening' }));

  it.each([
    { label: '单币种', balances: {}, extra: [], expected: {} },
    { label: '双币种', balances: { USD: { cash: 8000, onlineBalance: 6000 } }, extra: [
      { currency: 'USD', kind: 'cash', op: 'add', input: -1000 },
    ], expected: { USD: { cash: 7000, onlineBalance: 6000 } } },
    { label: '多币种', balances: { USD: { cash: 8000, onlineBalance: 6000 }, JPY: { cash: 150 },
      HKD: { cash: null, onlineBalance: 65 }, TAEL_3: { cash: 4096 } }, extra: [
      { currency: 'USD', kind: 'cash', op: 'add', input: -1000 },
      { currency: 'USD', kind: 'onlineBalance', op: 'add', input: -125 },
      { currency: 'JPY', kind: 'onlineBalance', op: 'set', input: 33 },
      { currency: 'HKD', kind: 'cash', op: 'set', input: 91 },
      { currency: 'TAEL_3', kind: 'cash', op: 'add', input: -19 },
    ], expected: { USD: { cash: 7000, onlineBalance: 5875 }, JPY: { cash: 150, onlineBalance: 33 },
      HKD: { cash: 91, onlineBalance: 65 }, TAEL_3: { cash: 4077 } } },
  ])('$label 账户的命令、余额、回执及重放行为一致', async ({ balances, extra, expected }) => {
    const state = game();
    state.economy.currencies[custom.id] = custom;
    Object.assign(state.economy.balances, balances);
    const rows = [{ currency: 'CNY', kind: 'cash', op: 'add', input: -125 }, ...extra];
    const compile = (dot: boolean) => submit(state, rows.map(({ currency, kind, op, input }) =>
      line(op, `economy.balances${dot ? '.' + currency : '[' + currency + ']'}.${kind}`, input)));
    const bracket = await compile(false), dotted = await compile(true);
    expect(bracket.settlement?.skipped ?? []).toEqual([]);
    expect(bracket.commands).toMatchObject(rows.map(({ currency, kind, op, input }) => ({
      type: op === 'add' ? 'SpendFunds' : 'EstablishBalance',
      account: { currencyId: currency, kind },
      amount: op === 'add' ? -input : input,
    })));
    expect(dotted.settlement?.skipped ?? []).toEqual([]);
    expect(dotted.commands).toEqual(bracket.commands);
    const paid = commit(state, 'balance-path', dotted.commands);
    expect(paid).toEqual(commit(state, 'balance-path', bracket.commands));
    expect(paid.economy).toEqual({ ...state.economy,
      balances: { CNY: { cash: 9875, onlineBalance: 20000 }, ...expected } });
    expect(commitCommands(paid, 'balance-path', state.revision, bracket.commands, paid.updatedAt)).toEqual(paid);
  });

  it.each([
    { currency: 'USD', balance: null, input: -1, rule: 'unknown_balance' },
    { currency: 'USD', balance: 1, input: -2, rule: 'insufficient_funds' },
    { currency: 'UNREGISTERED', balance: 1, input: -1, rule: 'unknown_currency' },
  ])('两种写法沿用 $rule 及同批余额隔离', async ({ currency, balance, input, rule }) => {
    const state = game();
    state.economy.balances.USD = { cash: balance, onlineBalance: 50_000 };
    const unchanged = structuredClone(state.economy);
    const compile = (dot: boolean) => submit(state, [
      line('add', `economy.balances${dot ? '.' + currency : '[' + currency + ']'}.cash`, input),
      line('add', dot ? 'economy.balances.CNY.cash' : 'economy.balances[CNY].cash', -100),
      'set protagonist.emotionText = "结束核对账目"',
    ]);
    const bracket = await compile(false), dotted = await compile(true);
    for (const result of [bracket, dotted]) {
      expect(result.settlement?.skipped).toHaveLength(2);
      expect(result.settlement?.skipped[0].detail).toMatchObject({ rule });
      expect(result.commands.map(entry => entry.type)).toEqual(['UpdateProtagonist']);
      expect(commit(state, 'rejected-balance', result.commands).economy).toEqual(unchanged);
    }
  });

  it('方括号可继续使用带连字符的币种，其他路径和金额保持原语义', async () => {
    const state = game();
    const id = 'TAEL-3';
    state.economy.currencies[id] = { ...custom, id };
    state.economy.balances[id] = { cash: 100 };
    const bracket = await submit(state, ['add economy.balances[TAEL-3].cash = -1']);
    expect(commit(state, 'balance-path', bracket.commands).economy.balances[id]).toEqual({ cash: 99 });
    for (const [text, code] of [
      ['add economy.balances.TAEL-3.cash = -1', 'variable_text_syntax'],
      ['add economy.balances.usd.cash = -1', 'unsupported_path'],
      ['set economy.currencies.TAEL_3 = {"name":"本地银两","symbol":"两","precision":3}', 'unsupported_path'],
      ['add economy.balances.USD.cash = 1', 'invalid_amount'],
    ]) {
      const result = await submit(state, [text]);
      expect(result.commands, text).toEqual([]);
      expect(result.settlement?.skipped[0].detail?.code, text).toBe(code);
    }
  });
});

describe('多币种正式命令', () => {
  it('多轮收支、同币划转、港币借贷与不同币种付款/估值分别结算', () => {
    const initial = game();
    initial.locations['hong-kong'] = { id: 'hong-kong', name: '香港' };
    const start = commit(initial, 'income', [receive('HKD', 20_000), receive('USD', 200_000), receive('MOP', 100), receive('JPY', 501)]);
    const borrow: Extract<DomainCommand, { type:'Borrow' }> = { type: 'Borrow', commandId: 'loan', evidence: '实际借款', account: account('HKD', 'onlineBalance'),
      debt: { id: 'hkd-loan', creditor: '贷方', principal: 10_000, outstanding: 10_000, currencyId: 'HKD',
        status: 'active', repaymentTerms: '可部分偿还', collateralAssetIds: [], autoPaymentAuthorized: false, source: '合同' } };
    const planned = { type: 'SetExpectedIncome', commandId: 'planned', evidence: '约定下次收款', incomeId: 'next-pay',
      schedule: { source: '下次报酬', currencyId: 'USD', amount: 500, account: 'cash', scheduleText: '下周' } } as const;
    const after = commit(start, 'loan-home', [planned, borrow, buy,
      { type: 'TransferFunds', commandId: 'internal', evidence: '港币线上转现金', from: account('HKD','onlineBalance'), to: account('HKD'), amount: 2500 },
      { type: 'IncreaseDebt', commandId: 'interest', evidence: '合同计息', debtId: 'hkd-loan', kind: 'interest', amount: 130, currencyId: 'HKD', reason:'合同计息' },
      { type: 'IncreaseDebt', commandId: 'penalty', evidence: '约定罚息', debtId: 'hkd-loan', kind: 'penalty', amount: 30, currencyId: 'HKD', reason:'约定罚息' },
      { type: 'IncreaseDebt', commandId: 'additional', evidence: '追加本金到账', debtId: 'hkd-loan', kind: 'additional', amount: 1000, currencyId: 'HKD', reason:'贷款增额', account: account('HKD') },
      { type: 'RepayDebt', commandId: 'repay', evidence: '先还一部分', debtId: 'hkd-loan', account: account('HKD'), amount: 3000 },
    ]);
    expect(after.economy.balances).toEqual({ CNY: { cash: 10000, onlineBalance: 20000 }, HKD: { cash: 20500, onlineBalance: 7500 },
      USD: { cash: 195000 }, MOP: { cash: 100 }, JPY: { cash: 501 } });
    expect(after.economy.debts['hkd-loan']).toMatchObject({ currencyId:'HKD', principal:11000, outstanding:8160 });
    expect(after.economy.properties['hk-home']).toEqual(property);
    expect(after.economy.incomes['next-pay']).toMatchObject({ status:'expected', amount:500, currencyId:'USD' });
    expect(initial.economy.balances).toEqual({ CNY: { cash: 10000, onlineBalance: 20000 } });
    expect(() => commit(after,'no-fallback',[{type:'SpendFunds',commandId:'price',evidence:'港币消费',account:account('HKD'),amount:21000,purpose:'消费'}]))
      .toThrow(expect.objectContaining({ code:'INSUFFICIENT_FUNDS' }));
    expect(() => commit(after,'no-fx-transfer',[{type:'TransferFunds',commandId:'bad',evidence:'误选账户',from:account('HKD'),to:account('USD'),amount:10}]))
      .toThrow(expect.objectContaining({ code:'CURRENCY_MISMATCH' }));
    expect(() => commit(after,'no-fx-repay',[{type:'RepayDebt',commandId:'bad',evidence:'误选账户',account:account('USD'),debtId:'hkd-loan',amount:10}]))
      .toThrow(expect.objectContaining({ code:'CURRENCY_MISMATCH' }));

    const sale = commit(after,'sale',[{type:'DisposeAsset',commandId:'sell',evidence:'以日元收款',assetId:property.id,
      disposition:{action:'sold',reason:'确认出售',income:{id:'sale-jpy',source:'售价',currencyId:'JPY',amount:900,account:'cash',receivedAt:gameTime}}}]);
    const rebuy = commit(sale,'rebuy',[{type:'ReacquireAsset',commandId:'rebuy',evidence:'用美元购回',assetId:property.id,
      reacquisition:{action:'purchased',reason:'回购',statusText:'重新持有',account:account('USD'),price:100,from:null}}]);
    expect(rebuy.economy.properties[property.id]).toMatchObject({ ownerRef:hero, currencyId:'HKD', estimatedValue:120000000 });
    expect(rebuy.economy.balances.JPY.cash).toBe(1401);
    expect(rebuy.economy.balances.USD.cash).toBe(194900);
    const gifts = commit(rebuy,'gifts', [
      { type:'AcquireAsset',commandId:'gift',evidence:'赠与',asset:{...property,id:'gift-house',source:'赠与'} },
      { type:'AcquireAsset',commandId:'inherit',evidence:'继承',asset:{...property,id:'inherit-house',source:'继承'} },
      { type:'UpdateAssetValuation',commandId:'revalue',evidence:'明确的新市场评估',table:'properties',assetId:property.id,
        valuation:{estimatedValue:110000000,currencyId:'HKD',statusText:'已重新估值'} },
      { type:'PurchaseItem',commandId:'book',evidence:'港币支付',account:account('HKD'),price:200,
        item:{id:'book',name:'书',category:'other',ownerRef:hero,conditionText:'完整',quantity:1,referenceValue:450,referenceCurrencyId:'JPY'} },
      { type:'CreateOrganization',commandId:'org',evidence:'已存在的企业',organization:{...organizationBase,name:'测试企业',
        kind:'business',sectors:[],businessRelations:[],assetsEstimate:30000,assetsCurrencyId:'USD',liquidityEstimate:40000,liquidityCurrencyId:'MOP'} },
    ]);
    expect(gifts.economy.properties['gift-house'].source).toBe('赠与');
    expect(gifts.economy.properties['inherit-house'].source).toBe('继承');
    expect(gifts.items.book).toMatchObject({ referenceValue:450, referenceCurrencyId:'JPY' });
    expect(gifts.organizations['org-a']).toMatchObject({ assetsCurrencyId:'USD', liquidityCurrencyId:'MOP' });
    expect(gifts.economy.balances.HKD.cash).toBe(20300);
    expect(gifts.economy.balances.JPY.cash).toBe(1401);
  });

  it('开局先登记再初始化，保留原值和未知账户，后续首收建立账户', () => {
    const state = game();
    state.openingInitializationPending = true;
    const register = { type:'RegisterCurrency',commandId:'register',evidence:'玩家自定银两',currency:custom } as const;
    const open: Extract<DomainCommand, { type:'InitializeOpeningState' }> = { type:'InitializeOpeningState',commandId:'init',evidence:'确定的初始资产',
      changes:{ balances:[{account:account('TAEL_3'),amount:1000},{account:account('JPY'),amount:0}] } };
    expect(() => commit(state,'wrong-order',[open,register])).toThrow(expect.objectContaining({code:'UNKNOWN_CURRENCY'}));
    const started = commit(state,'opening',[register,open]);
    expect(started.economy.balances).toEqual({ CNY:{cash:10000,onlineBalance:20000}, TAEL_3:{cash:1000}, JPY:{cash:0} });
    expect(commit(started,'again',[{...register,commandId:'again'}]).economy.currencies).toEqual(started.economy.currencies);
    expect(() => commit(started,'redefine',[{...register,currency:{...custom,precision:0}}]))
      .toThrow(expect.objectContaining({code:'CURRENCY_CONFLICT'}));
    setBalance(started.economy, account('USD'), null);
    expect(() => commit(started,'unknown',[receive('USD',2)])).toThrow(expect.objectContaining({code:'UNKNOWN_BALANCE'}));
    const earned = commit(started,'new-account',[receive('HKD',2)]);
    expect(earned.economy.balances.HKD).toEqual({ cash:2 });
    expect(earned.economy.balances.USD).toEqual({ cash:null });
  });

  it('变量纠错应用到唯一账户和资产来源，未登记币种与任意改精度被拒绝', () => {
    const state = commit(game(),'balances',[receive('HKD',12_000),receive('USD',4567)]);
    const corrected = validateVariableEdit(state,{ ...state, economy:{...state.economy,
      balances:{...state.economy.balances,HKD:{cash:11000,onlineBalance:null}}} });
    expect(corrected.economy.balances.HKD).toEqual({cash:11000,onlineBalance:null});
    expect(corrected.economy.balances.USD).toEqual(state.economy.balances.USD);
    expect(corrected.economy.balances.CNY).toEqual(state.economy.balances.CNY);
    expect(corrected.protagonist).toEqual(state.protagonist);
    expect(() => validateVariableEdit(state,{...state,economy:{...state.economy,
      balances:{...state.economy.balances,UNKNOWN:{cash:1}}}})).toThrow();
    expect(() => validateVariableEdit(state,{...state,economy:{...state.economy,
      currencies:{...state.economy.currencies,JPY:{...builtInCurrencies.JPY,precision:2}}}})).toThrow();
  });

  it('不同币种的系统任务奖励各用本币额度，商店发货仅使用指定账户', () => {
    const state = game();
    const config = createSystemConfig('faction');
    state.system = initializeSystem({ ...config, rewardCaps:{ ...config.rewardCaps, money:1000 } });
    const issued = commit(state,'issue',[{type:'ProposeSystemTask',commandId:'task',evidence:'系统任务',
      task:{id:'task',kind:'normal',goal:'办事',condition:'完成',deadline:'2026-10-18T18:00:00+08:00',
        reward:{points:5,deliveries:[{kind:'money',currencyId:'HKD',account:'onlineBalance',amount:700},
          {kind:'money',currencyId:'JPY',account:'cash',amount:1100},{kind:'money',currencyId:'HKD',account:'cash',amount:700}]}}},
      {type:'RestockSystemShop',commandId:'stock',evidence:'商品到货',products:[{id:'mop',name:'澳门元红包',description:'',price:2,
        delivery:{kind:'money',currencyId:'MOP',account:'cash',amount:800}}]}]);
    const awarded = commit(issued,'reward',[{type:'ResolveSystemTask',commandId:'finish',evidence:'任务完成',taskId:'task',outcome:'completed'}]);
    expect(awarded.economy.balances.HKD).toEqual({onlineBalance:700,cash:300});
    expect(awarded.economy.balances.JPY).toEqual({cash:1000});
    const points = systemPoints(awarded.system!).value;
    redeemSystemProduct(awarded,'mop','receipt',applySystemDelivery);
    redeemSystemProduct(awarded,'mop','receipt',applySystemDelivery);
    expect(awarded.economy.balances.MOP.cash).toBe(800);
    expect(systemPoints(awarded.system!).value).toBe(points - 2);
    expect(awarded.system!.records.filter(row => row.operationId === 'receipt')).toHaveLength(1);
    expect(awarded.economy.balances.CNY).toEqual(state.economy.balances.CNY);
  });
});

describe('兑换事务与只读折合', () => {
  it('100 HKD适用0.92，净到账92 CNY，只记录一次原命令及实际回执', () => {
    const base = commit(game(), 'start', [receive('HKD',15_000)]);
    const after = commit(base,'fx',[exchange]);
    expect(after.economy.balances.HKD.cash).toBe(5000);
    expect(after.economy.balances.CNY.onlineBalance).toBe(29200);
    expect(after.economy.incomes).toEqual(base.economy.incomes);
    expect(after.appliedCommands.at(-1)).toEqual({turnId:'fx',commandId:exchange.commandId,fingerprint:fingerprint(exchange),
      exchange:{at:gameTime,netTargetMinor:9200}});
    expect(commitCommands(after,'fx',base.revision,[exchange],after.updatedAt)).toEqual(after);
    expect(() => commitCommands(after,'fx',base.revision,[{...exchange,sourceMinor:9999}],after.updatedAt))
      .toThrow(expect.objectContaining({code:'COMMAND_CONFLICT'}));
    expect(() => commitCommands(after,'other',base.revision,[exchange],after.updatedAt))
      .toThrow(expect.objectContaining({code:'REVISION_CONFLICT'}));
    expect(() => commit(base,'world',[],[exchange])).toThrow(expect.objectContaining({code:'STAGE_PERMISSION'}));
  });

  it.each(['source','target'] as const)('明确手续费从%s扣除，双方原子变化', side => {
    const state = commit(game(),'start',[receive('HKD',15_000)]);
    const fee = { side, currencyId:side === 'source' ? 'HKD' : 'CNY', minor:50, note:'柜台收费单' };
    const after = commit(state,'fx',[{...exchange,fee,targetMinor:side === 'source' ? 9200 : 9150}]);
    expect(after.economy.balances.HKD.cash).toBe(side === 'source' ? 4950 : 5000);
    expect(after.economy.balances.CNY.onlineBalance).toBe(side === 'source' ? 29200 : 29150);
    expect(after.appliedCommands.at(-1)?.exchange?.netTargetMinor).toBe(side === 'source' ? 9200 : 9150);
  });

  it.each([
    {cash:500,credit:0,change:{},code:'INSUFFICIENT_FUNDS'},
    {cash:15000,credit:null,change:{},code:'UNKNOWN_BALANCE'},
    {cash:15000,credit:Number.MAX_SAFE_INTEGER,change:{},code:'MONEY_RANGE'},
    {cash:15000,credit:0,change:{quote:{...quote,toCurrencyId:'USD'}},code:'FX_DIRECTION'},
    {cash:15000,credit:0,change:{fee:{side:'target',currencyId:'HKD',minor:50,note:'账单'}},code:'FX_FEE'},
    {cash:15000,credit:0,change:{targetMinor:100},code:'FX_PROCEEDS'},
    {cash:15000,credit:0,change:{quote:{...quote,rate:'0.000000000000000001'}},code:'FX_PROCEEDS'},
    {cash:15000,credit:0,change:{quote:{...quote,asOf:'2030-02-01T08:00:00+08:00'}},code:'FX_TIME'},
  ] as const)('$code 失败保留两端账户及回执', ({cash,credit,change,code}) => {
    const state = game();
    state.economy.balances.HKD = {cash};
    state.economy.balances.CNY.onlineBalance = credit;
    const before = structuredClone(state);
    expect(() => commit(state,'failure',[{...exchange,...change}])).toThrow(expect.objectContaining({code}));
    expect(state).toEqual(before);
  });

  it('汇率为精确小数，换算零位、三位及自定义币种，舍入后资产总计只读', () => {
    const state = game();
    state.economy.currencies.TAEL_3 = custom;
    state.economy.balances.JPY = { cash:1 };
    state.economy.balances.HKD = { onlineBalance:null };
    state.economy.balances.KWD = { cash:1234 };
    state.economy.balances.TAEL_3 = { cash:1234 };
    const fx = (fromCurrencyId:string,toCurrencyId:string,rate:string) => ({...quote,fromCurrencyId,toCurrencyId,rate});
    expect(convertAmount(state.economy.currencies,{currencyId:'KWD',minor:1234},fx('KWD','JPY','500'))).toEqual({currencyId:'JPY',minor:617});
    expect(convertAmount(state.economy.currencies,{currencyId:'JPY',minor:1},fx('JPY','TAEL_3','0.0005'))).toEqual({currencyId:'TAEL_3',minor:1});
    for (const rate of ['NaN','Infinity','0','-0.9','1e9','1.1234567890123456789'])
      expect(() => convertAmount(builtInCurrencies,{currencyId:'HKD',minor:10000},{ ...quote,rate })).toThrow();
    const before = structuredClone(state);
    const estimate = valueHoldings(state.economy.currencies,playerValuationEntries(state),'CNY',[fx('KWD','CNY','23.40')]);
    expect(estimate).toMatchObject({complete:false,totalMinor:null,partialMinor:'32888',
      missing:[{id:'JPY:cash',reason:'missing_quote'},{id:'HKD:onlineBalance',reason:'unknown_amount'},{id:'TAEL_3:cash',reason:'missing_quote'}]});
    expect(state).toEqual(before);
    expect(() => settleExchange(state.economy, {...exchange,from:account('JPY'),to:account('JPY','onlineBalance')},gameTime)).toThrow();
    expect(state).toEqual(before);
  });

  it('正式候选保留无货币说明、保护阶段权限，并把失败的组合兑换与购买一起隔离', async () => {
    const state = commit(game(),'start',[receive('HKD',15000)]);
    state.locations['hong-kong'] = {id:'hong-kong',name:'香港'};
    const draft = rerollStory(createTurnDraft(state.saveId,state.revision,'candidate','opening','查看报价',true,false,false),{...story,turnKind:'opening'});
    const plan = await parsePartialVariables(command('set protagonist.emotionText = "盘算中"'),state,draft);
    expect(plan.commands.map(c => c.type)).toEqual(['UpdateProtagonist']);
    const old = await parsePartialVariables(command('add economy.cash = -1'),state,draft);
    expect(old.commands).toEqual([]);
    expect(old.settlement?.skipped[0].detail?.rule).toBe('explicit_currency_required');
    const {id,...home} = property;
    const linked = await parsePartialVariables(command([
      fxLine({tradeId:'for-house'}), line('set',`economy.properties[${id}].purchase`,{
        price:99999, account:exchange.to, tradeId:'for-house', property:home }),
      'set protagonist.emotionText = "尝试后作罢"',
    ].join('\n')),state,draft);
    expect(linked.commands.map(c=>c.type)).toEqual(['UpdateProtagonist']);
    expect(linked.settlement?.skipped).toHaveLength(2);
    expect(state.economy.balances.HKD.cash).toBe(15000);
    const valid = await parsePartialVariables(command([
      fxLine({tradeId:'for-house'}), line('set',`economy.properties[${id}].purchase`,{
        price:8000, account:exchange.to, tradeId:'for-house', property:home }),
    ].join('\n')),state,draft);
    expect(valid.commands.map(c=>c.type)).toEqual(['ExchangeFunds','PurchaseProperty']);
    const world = await parsePartialWorld('<命令>' + JSON.stringify({
      worldCommands:[exchange],taskCommands:[],eventCommands:[],visibleHooks:[],unresolved:[],
    }) + '</命令>',state,{...draft,useVariableStage:false});
    expect(world.worldCommands).toEqual([]);
    const prompt = await composePrompt({stage:'story',mode:'opening',state,draft,settings:defaultSettings(),userInput:'查询折合价值'});
    const wire = JSON.stringify(prompt.context.SAVE_STATE);
    expect(wire).toContain('"HKD":{"cash":15000}');
    expect(wire).not.toContain('exchange-hkd');
    expect(wire).not.toContain('"KWD"');
  });

  it('正式存档事务、导出再导入及回滚保全同一兑换和旧资料', async () => {
    const repo = await SaveRepository.open('phase-2-fx',new IDBFactory());
    try {
      const state = game();
      state.economy.balances.HKD = {cash:15000};
      await repo.create(state);
      const empty = { worldCommands:[],taskCommands:[],eventCommands:[],visibleHooks:[],unresolved:[] };
      const opening = await completeDraft(repo,{useEntityStage:false,variables:{commands:[],rejectedSuggestions:[],unresolved:[]},world:empty});
      const first = await repo.commitTurn(submission(opening,'去柜台兑换港币'));
      const draft = await completeDraft(repo,{useEntityStage:false,variables:{
        commands:[{type:'SetWorldClock',commandId:'clock',evidence:'在柜台办理手续',worldClock:'2026-10-18T08:01:00+08:00'},
          exchange],rejectedSuggestions:[],unresolved:[],
      },world:empty});
      const request = submission(draft);
      const settled = await repo.commitTurn(request);
      const replay = await repo.commitTurn(request);
      expect(replay.state.economy).toEqual(settled.state.economy);
      expect(replay.state.appliedCommands.filter(row=>row.exchange)).toHaveLength(1);
      const backup = await parseBackup(await serializeBackup([{ summary:backupSummary(settled.state),state:settled.state }],'phase-2'));
      const entry = backup.entries[0];
      if (!entry.ok) throw new Error(entry.error);
      expect(entry.state.appliedCommands).toEqual(settled.state.appliedCommands);
      expect(entry.state.economy).toEqual(settled.state.economy);
      const restored = await repo.undoTurn({saveId:state.saveId,expectedRevision:settled.state.revision,
        expectedDraft:settled.draft,operationId:'undo-exchange'});
      expect(restored.state.economy).toEqual(first.state.economy);
      expect(restored.state.appliedCommands).toEqual(first.state.appliedCommands);
      expect(restored.state.journal).toEqual(first.state.journal);
    } finally { repo.close(); }
  });
});
