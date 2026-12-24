import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { commitCommands, type DomainCommand } from '../domain/commands';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { compileVariableCommands, simulateVariablePlan } from '../executors/variableText';
import { parseVariableText } from '../parsers/variableText';
import { parsePartialVariables } from '../services/validation/partialOutputs';
import { backupSummary, parseBackup, serializeBackup } from '../services/storage/backup';
import { SaveRepository } from '../services/storage/saveRepository';
import { completeDraft, submission } from './fixtures/turn';
import { game, gameTime, story } from './fixtures/game';
import { variableTextEnvelope } from './fixtures/variableReply';

const turnId = 'income-compat';
const receipt = {
  id: 'inheritance-1', source: '遗产银行实际到账', status: 'received',
  currencyId: 'CNY', account: 'onlineBalance', amount: 58_000_000, receivedAt: gameTime,
} as const;
const line = (path: string, value: unknown) => `set ${path} = ${JSON.stringify(value)}`;
const submit = (state: ReturnType<typeof game>, ...lines: string[]) => parsePartialVariables(
  variableTextEnvelope('<命令>\n' + lines.join('\n') + '\n</命令>'), state,
  rerollStory(createTurnDraft(state.saveId, state.revision, turnId, 'opening', '核对款项', true, false, false),
    { ...story, turnKind: 'opening', narrative: '银行通知遗产已转入线上账户。' }),
);
const post = (state: ReturnType<typeof game>, commands: DomainCommand[]) =>
  commitCommands(state, turnId, state.revision, commands, state.updatedAt);

describe('收入到账与余额初始化', () => {
  it('模拟错用数字设余额，隔离后保留正文的其他合法变量', async () => {
    const state = game();
    state.economy.balances.CNY.onlineBalance = 580_000;
    const result = await submit(state, line('protagonist.emotionText', '确认到账'),
      line('economy.balances[CNY].onlineBalance', receipt.amount));
    expect(result.commands.map(c => c.type)).toEqual(['UpdateProtagonist']);
    expect(result.settlement?.skipped[0].detail).toMatchObject({ command: 'EstablishBalance', rule: 'balance_already_known' });
    expect(post(state, result.commands).economy.balances.CNY.onlineBalance).toBe(580_000);
  });

  it.each([580_000, 0])('同一份完整的实际收款记录从余额路径或正式路径入账，原值 %s', async opening => {
    const state = game();
    state.economy.balances.CNY.onlineBalance = opening;
    const { id, ...income } = receipt;
    const wrongPath = line('economy.balances.CNY.onlineBalance', receipt);
    const correctPath = line(`economy.incomes[${id}]`, income);
    const alias = await submit(state, wrongPath);
    const standard = await submit(state, correctPath);
    expect(alias.commands).toEqual(standard.commands);
    const next = post(state, alias.commands);
    expect(next.economy.balances.CNY.onlineBalance).toBe(opening + receipt.amount);
    expect(next.economy.incomes[id]).toMatchObject(receipt);
    expect(commitCommands(next, turnId, state.revision, alias.commands, next.updatedAt)).toEqual(next);
    const duplicate = await submit(state, correctPath, wrongPath);
    expect(duplicate.commands).toHaveLength(1);
    expect(post(state, duplicate.commands).economy).toEqual(next.economy);
  });

  it.each([false, true])('同批不同 ID 的完整收款资料经两种路径提交只记正式收入，兼容路径在前 %s', async aliasFirst => {
    const state = game();
    state.economy.balances.CNY.onlineBalance = 580_000;
    const { id, ...details } = receipt;
    const formal = line(`economy.incomes[${id}]`, details);
    const alias = line('economy.balances[CNY].onlineBalance', { ...details, id: 'alternate-inheritance' });
    const entries = aliasFirst ? [alias, formal] : [formal, alias];
    const candidate = await submit(state, ...entries, line('protagonist.emotionText', '已核对入账'));
    const settled = post(state, candidate.commands);
    expect(settled.economy.balances.CNY.onlineBalance).toBe(58_580_000);
    expect(settled.economy.incomes).toEqual({ [id]: receipt });
    expect(settled.protagonist.emotionText).toBe('已核对入账');
    expect(candidate.settlement?.skipped).toMatchObject([{ commandIndex: aliasFirst ? 0 : 1,
      detail: { rule: 'income_receipt_shadowed', command: 'ReceiveIncome' } }]);
  });

  it('同额同一时刻入同一账户的独立收入都结算，正式路径的记录身份各自保留', async () => {
    const state = game();
    const { id, ...details } = receipt;
    const independent = { ...details, source: '另一笔赠款', id: 'gift-2' };
    const result = await submit(state, line(`economy.incomes[${id}]`, details),
      line('economy.incomes[second-inheritance]', details),
      line('economy.balances.CNY.onlineBalance', independent));
    const settled = post(state, result.commands);
    expect(result.settlement?.skipped ?? []).toEqual([]);
    expect(Object.keys(settled.economy.incomes)).toEqual([id, 'second-inheritance', independent.id]);
    expect(settled.economy.balances.CNY.onlineBalance).toBe(20_000 + 3 * receipt.amount);
  });

  it('正式路径误用其他实体 ID 时，有效的兼容记录仍入账', async () => {
    const state = game();
    const { id, ...details } = receipt;
    const candidate = await submit(state, line(`economy.incomes[${state.protagonist.id}]`, details),
      line('economy.balances.CNY.onlineBalance', receipt));
    expect(post(state, candidate.commands).economy.incomes).toEqual({ [id]: receipt });
    expect(candidate.settlement?.skipped).toHaveLength(1);
  });

  it('正式收入随失败的资金组合被隔离后，仍尝试独立的兼容记录', async () => {
    const state = game();
    const { id, ...details } = receipt;
    const candidate = await submit(state, line('economy.balances.CNY.onlineBalance', receipt),
      line('economy.incomes[formal-inheritance]', details), 'add economy.balances[CNY].cash = -10001');
    expect(post(state, candidate.commands).economy.incomes).toEqual({ [id]: receipt });
    expect(candidate.settlement?.skipped).toHaveLength(2);
  });

  it('正式 ID 已登记一致收款时，重复提交正式记录和兼容副本都不再加款', async () => {
    const state = game();
    const { id, ...details } = receipt;
    state.economy.incomes[id] = { ...receipt, status: 'received' };
    const candidate = await submit(state, line(`economy.incomes[${id}]`, details),
      line('economy.balances.CNY.onlineBalance', { ...receipt, id: 'alternate-inheritance' }));
    expect(candidate.commands).toEqual([]);
    expect(candidate.settlement?.skipped.map(row => row.detail?.rule)).toEqual(['duplicate_entity_id', 'income_receipt_shadowed']);
    expect(post(state, candidate.commands).economy).toEqual(state.economy);
  });

  it('跨路径候选的相同编译计划可以精确重放', async () => {
    const state = game();
    const { id, ...details } = receipt;
    const ast = parseVariableText(variableTextEnvelope([
      '<命令>', line(`economy.incomes[${id}]`, details),
      line('economy.balances.CNY.onlineBalance', { ...receipt, id: 'alternate-inheritance' }), '</命令>',
    ].join('\n')));
    if (!ast.ok) throw new Error(ast.error.code);
    const draft = rerollStory(createTurnDraft(state.saveId, state.revision, turnId, 'opening', '', true, false, false),
      { ...story, turnKind: 'opening' });
    const context = { draft, expectedRevision: state.revision, explicitMoney: true };
    const initial = await compileVariableCommands(ast.value, state, context);
    if (!initial.ok) throw new Error(initial.error.code);
    const first = await simulateVariablePlan(initial.value, state, context);
    if (!first.ok) throw new Error(first.error.code);
    const replay = await compileVariableCommands(ast.value, first.value, context);
    if (!replay.ok) throw new Error(replay.error.code);
    expect(await simulateVariablePlan(replay.value, first.value, context)).toEqual(first);
    expect(first.value.economy.incomes).toEqual({ [id]: receipt });
  });

  it('未知余额只初始化，其他币种和多个到账、支出、划转按命令顺序结算', async () => {
    const state = game();
    state.economy.balances.USD = { cash: null, onlineBalance: 0 };
    const usdWage = { ...receipt, id: 'wage-1', source: '工资到账', currencyId: 'USD', account: 'cash', amount: 1234 };
    const { id, ...gift } = { ...receipt, id: 'gift-1', source: '赠款到账', amount: 17 };
    const result = await submit(state, line('economy.balances[USD].cash', 100),
      line('economy.balances[USD].cash', usdWage), line(`economy.incomes[${id}]`, gift),
      'add economy.balances[USD].cash = -34',
      'push economy.transfers = {"from":{"currencyId":"USD","kind":"cash"},"to":{"currencyId":"USD","kind":"onlineBalance"},"amount":200}',
      line('protagonist.emotionText', '已核对账目'));
    expect(result.settlement?.skipped ?? []).toEqual([]);
    const next = post(state, result.commands);
    expect(result.commands.map(c => c.type)).toEqual(['EstablishBalance','ReceiveIncome','ReceiveIncome','SpendFunds','TransferFunds','UpdateProtagonist']);
    expect(next.economy.balances).toEqual({ CNY: { cash: 10000, onlineBalance: 20017 }, USD: { cash: 1100, onlineBalance: 200 } });
    expect(next.protagonist.emotionText).toBe('已核对账目');
  });

  it.each([
    { amount: -1 }, { currencyId: 'USD' }, { account: 'cash' }, { status: 'expected' }, { id: null },
  ])('不完整、矛盾或非实际到账的记录 %j 单独隔离，独立收入仍入账', async edit => {
    const state = game();
    const {id, ...gift} = { ...receipt, id: 'known-gift', amount: 22, source: '已到账赠款' };
    const result = await submit(state, line('economy.balances[CNY].onlineBalance', { ...receipt, ...edit }),
      line(`economy.incomes[${id}]`, gift), line('economy.balances[CNY].onlineBalance', 99));
    expect(result.settlement?.skipped).toHaveLength(2);
    expect(result.commands.map(c => c.type)).toEqual(['ReceiveIncome']);
    expect(post(state, result.commands).economy.balances.CNY).toEqual({ cash: 10000, onlineBalance: 20022 });
  });
});

it('入账候选重生成、正式提交重放、备份恢复及撤回保持完整账目', async () => {
  const database = new IDBFactory();
  const repo = await SaveRepository.open('income-compat', database);
  const other = await SaveRepository.open('income-compat-import', database);
  try {
    const initial = game();
    initial.economy.balances.CNY.onlineBalance = 580_000;
    await repo.create(initial);
    const world = { worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] };
    const opening = await completeDraft(repo, { useEntityStage: false, world,
      variables: { commands: [], rejectedSuggestions: [], unresolved: [] } });
    const basis = await repo.commitTurn(submission(opening, '查看银行通知'));
    const narrative = '一分钟后，银行通知遗产已转入线上账户。';
    const candidate = (amount: number) => parsePartialVariables(variableTextEnvelope([
      '<命令>', line('worldClock', '2026-10-18T08:01:00+08:00'),
      line('economy.balances[CNY].onlineBalance', { ...receipt, amount }), '</命令>',
    ].join('\n')), basis.state, rerollStory(basis.draft, { ...story, narrative }));
    const first = await completeDraft(repo, { world, narrative, variables: await candidate(100) });
    expect((await repo.load(initial.saveId)).economy).toEqual(basis.state.economy);
    const selected = await completeDraft(repo, { world, narrative, variables: await candidate(receipt.amount) });
    expect(selected.storyRevision).toBeGreaterThan(first.storyRevision);
    const request = submission(selected);
    const committed = await repo.commitTurn(request);
    expect((await repo.commitTurn(request)).state).toEqual(committed.state);
    expect(committed.state.economy.balances.CNY.onlineBalance).toBe(58_580_000);
    expect(Object.keys(committed.state.economy.incomes)).toEqual([receipt.id]);
    const backup = await parseBackup(await serializeBackup([
      { summary: backupSummary(committed.state), state: committed.state },
    ], 'income-compat'));
    const entry = backup.entries[0];
    if (!entry.ok) throw new Error(entry.error);
    const imported = { state: entry.state };
    await other.importBackup(imported, (await other.compareBackup(imported)).confirmation);
    expect((await other.load(initial.saveId)).economy).toEqual(committed.state.economy);
    const undone = await repo.undoTurn({ saveId: initial.saveId, expectedRevision: committed.state.revision,
      expectedDraft: committed.draft, operationId: 'undo-income-compat' });
    expect(undone.state.economy).toEqual(basis.state.economy);
    expect(undone.state.appliedCommands).toEqual(basis.state.appliedCommands);
  } finally { repo.close(); other.close(); }
});
