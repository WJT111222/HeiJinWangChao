import { describe, expect, it } from 'vitest';
import { fingerprint } from '../domain/commands';
import { createTurnDraft, rerollStory, TurnDraftSchema } from '../domain/drafts';
import { settleTurn } from '../domain/turnCommit';
import { parsePartialVariables } from '../services/validation/partialOutputs';
import { game, gameTime, story } from './fixtures/game';
import { variableTextEnvelope } from './fixtures/variableReply';

const cash = { currencyId: 'CNY', kind: 'cash' };
const owner = { kind: 'protagonist', id: 'hero' };
const shirt = { name: '上衣', category: 'top', quantity: 1, ownerRef: owner, conditionText: '完好' };
const asset = { name: '收藏品', category: '收藏', details: '交易凭单齐备', ownerRef: owner,
  estimatedValue: 2500, currencyId: 'CNY', source: '购买', statusText: '完好' };
const receipt = { id: 'review-income', source: '工资到账', amount: 4000, currencyId: 'CNY',
  status: 'received', account: 'cash', receivedAt: gameTime } as const;
const { id: incomeId, ...income } = receipt;
const set = (path: string, value: unknown) => `set ${path} = ${JSON.stringify(value)}`;
const wrongBalance = 'set economy.balances[CNY].cash = 7500';
const registerShirt = set('items[review-shirt]', shirt);
const registerAsset = set('economy.otherAssets[review-asset]', asset);
const buyAsset = set('economy.otherAssets[review-asset].purchase', { account: cash, price: 2500, asset: { ...asset, kind: 'other' } });

async function settle(...commands: string[]) {
  const state = game();
  const draft = rerollStory(createTurnDraft(state.saveId, state.revision, 'review-purchase', 'opening', '', true, false, false),
    { ...story, turnKind: 'opening', narrative: '林舟核对交易。' });
  const result = await parsePartialVariables(variableTextEnvelope('<命令>\n' + commands.join('\n') + '\n</命令>'), state, draft);
  const ready = TurnDraftSchema.parse({ ...draft, stageStatus: { ...draft.stageStatus, variables: 'ready' },
    variables: { storyRevision: draft.storyRevision, requestRevision: draft.stageRequestRevisions.variables,
      candidateRevision: 1, validation: 'validated', result } });
  const settled = settleTurn(state, ready, state.updatedAt);
  expect(settled.turnNumber).toBe(1);
  const journal = settled.journal.at(-1);
  expect(journal?.turnId).toBe(draft.turnId);
  expect(journal?.settlement?.variables).toEqual(result.settlement ?? { accepted: result.commands.length, skipped: [] });
  expect(settled.appliedCommands).toEqual(result.commands.map(command => ({
    turnId: draft.turnId, commandId: command.commandId, fingerprint: fingerprint(command),
  })));
  return { settled, result };
}

function expectFailedPurchase(result: Awaited<ReturnType<typeof settle>>['result'], accepted: number, category: 'item' | 'economy') {
  expect(result.settlement).toMatchObject({ accepted, skipped: [
    { commandIndex: 0, category: 'economy', detail: { command: 'EstablishBalance' } },
    { commandIndex: 1, category, reason: 'dependency', detail: { dependsOn: 0 } },
  ] });
}

describe('扣款与购买登记的正式结算', () => {
  it('复审原样的错误余额赋值和上衣登记一起隔离', async () => {
    const { settled, result } = await settle(wrongBalance, registerShirt);
    expect(settled.economy.balances.CNY.cash).toBe(10000);
    expect(settled.items).toEqual({});
    expect(settled.economy.otherAssets).toEqual({});
    expect(settled.economy.incomes).toEqual({});
    expect(settled.appliedCommands).toEqual([]);
    expectFailedPurchase(result, 0, 'item');
  });

  it.each([false, true])('失败购买同批的独立收入正常结算，走兼容路径 %s', async compatible => {
    const incomeCommand = compatible
      ? set('economy.balances.CNY.cash', receipt)
      : set(`economy.incomes[${incomeId}]`, income);
    const { settled, result } = await settle(wrongBalance, registerShirt, incomeCommand);
    expect(settled.economy.balances.CNY.cash).toBe(14000);
    expect(settled.items).toEqual({});
    expect(settled.economy.otherAssets).toEqual({});
    expect(settled.economy.incomes).toEqual({ [incomeId]: receipt });
    expect(result.commands.map(command => command.type)).toEqual(['ReceiveIncome']);
    expectFailedPurchase(result, 1, 'item');
  });

  it('同批还有失败扣款时，正式与兼容收入副本只入账一次', async () => {
    const { settled, result } = await settle(
      wrongBalance, registerShirt, 'add economy.balances[CNY].cash = -20000',
      set('economy.balances.CNY.cash', { ...receipt, id: 'review-income-copy' }),
      set(`economy.incomes[${incomeId}]`, income),
    );
    expect(settled.economy.balances.CNY.cash).toBe(14000);
    expect(settled.items).toEqual({});
    expect(settled.economy.otherAssets).toEqual({});
    expect(settled.economy.incomes).toEqual({ [incomeId]: receipt });
    expect(result.commands.map(command => command.type)).toEqual(['ReceiveIncome']);
    expect(result.settlement).toMatchObject({ accepted: 1, skipped: [
      { commandIndex: 0, detail: { command: 'EstablishBalance' } },
      { commandIndex: 1, reason: 'dependency', detail: { dependsOn: 0 } },
      { commandIndex: 2, reason: 'dependency', detail: { dependsOn: 0 } },
      { commandIndex: 3, detail: { command: 'ReceiveIncome', rule: 'income_receipt_shadowed' } },
    ] });
  });

  it.each([
    { label: '显式购买', commands: [set('items[review-shirt].purchase', { account: cash, price: 2500, item: shirt })],
      types: ['PurchaseItem'] },
    { label: '原有扣款和登记', commands: ['add economy.balances[CNY].cash = -2500', registerShirt],
      types: ['SpendFunds', 'AcquireItem'] },
  ])('$label 正常扣款入库并留下正式回执', async ({ commands, types }) => {
    const { settled, result } = await settle(...commands);
    expect(settled.economy.balances.CNY.cash).toBe(7500);
    expect(settled.items['review-shirt']).toMatchObject({ id: 'review-shirt', ...shirt });
    expect(settled.economy.otherAssets).toEqual({});
    expect(settled.economy.incomes).toEqual({});
    expect(result.settlement?.skipped ?? []).toEqual([]);
    expect(result.commands.map(command => command.type)).toEqual(types);
  });

  it.each([{ label: '资产登记', command: registerAsset }, { label: '显式资产购买', command: buyAsset }])(
    '$label 与错误余额赋值一同隔离并保留独立收入', async ({ command }) => {
      const { settled, result } = await settle(wrongBalance, command, set(`economy.incomes[${incomeId}]`, income));
      expect(settled.economy.balances.CNY.cash).toBe(14000);
      expect(settled.items).toEqual({});
      expect(settled.economy.otherAssets).toEqual({});
      expect(settled.economy.incomes).toEqual({ [incomeId]: receipt });
      expect(result.commands.map(entry => entry.type)).toEqual(['ReceiveIncome']);
      expectFailedPurchase(result, 1, 'economy');
    },
  );

  it('正常资产购买扣款并留下正式资产回执', async () => {
    const { settled, result } = await settle(buyAsset);
    expect(settled.economy.balances.CNY.cash).toBe(7500);
    expect(settled.items).toEqual({});
    expect(settled.economy.otherAssets['review-asset']).toMatchObject({ id: 'review-asset', kind: 'other', ...asset });
    expect(settled.economy.incomes).toEqual({});
    expect(result.settlement?.skipped ?? []).toEqual([]);
    expect(result.commands.map(command => command.type)).toEqual(['PurchaseOtherAsset']);
  });
});
