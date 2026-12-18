import { explicitMoneyFixture } from './fixtures/moneyReply';
import { inspectSettlement, plainUpdate } from '../domain/updateInspection';
import { IDBFactory } from 'fake-indexeddb';
import { expect, it } from 'vitest';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import { systemPoints } from '../domain/systemFlow/rules';
import type { SystemTask } from '../domain/systemFlow/schema';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { projectTurn } from '../domain/turnProjection';
import { SaveRepository } from '../services/storage/saveRepository';
import { parsePartialVariables, parsePartialWorld } from '../services/validation/partialOutputs';
import { game } from './fixtures/game';
import { completeDraft, elapsedVariables, submission } from './fixtures/turn';
import { worldResult } from './fixtures/world';

const at = (hour: number) => `2026-10-18T${String(hour).padStart(2, '0')}:00:00+08:00`;
const bound = () => Object.assign(game(), { system: initializeSystem(createSystemConfig('faction')) });
const proposal = (id: string, deadline: string): Omit<SystemTask, 'issuedAt' | 'status'> => ({ id, deadline, kind: 'normal', goal: '送达样货', condition: '受领人签字',
  reward: { points: 7, deliveries: [{ kind: 'money', amount: 500 }, { kind: 'asset', name: '无址仓库', assetKind: 'property', locationId: 'missing' },
    { kind: 'item', name: '回执', quantity: 1 }] } });
const set = (path: string, value: unknown) => `set ${path} = ${JSON.stringify(value)}`;
const output = (...lines: string[]) => explicitMoneyFixture(`<说明>送达样货并签收。</说明><命令>\n${lines.join('\n')}\n</命令>`);

it('现场对早于或等于实际发布时间的提案逐条说明原因，不占用名额或收取罚分', async () => {
  const state = bound();
  const draft = rerollStory(createTurnDraft(state.saveId, state.revision, 'turn', 'opening', '签收', true, false, false),
    { turnKind: 'opening', narrative: '主角跟商户签收样货。', summary: '签收样货。', variableGuide: [] });
  const result = await parsePartialVariables(output(set('worldClock', at(10)), set('system.proposeTask', { task: proposal('past', at(9)) }),
    set('system.proposeTask', { task: proposal('same', at(10)) }), set('system.proposeTask', { task: proposal('future', at(11)) })), state, draft);
  expect(result.settlement?.skipped.map(row => [row.commandIndex, row.reason])).toEqual([[1, 'system_task_deadline'], [2, 'system_task_deadline']]);
  expect(result.commands.map(command => command.type)).toEqual(['SetWorldClock', 'ProposeSystemTask']);
  const repo = await SaveRepository.open('system-deadline', new IDBFactory());
  try {
    await repo.create(state);
    const ready = await completeDraft(repo, { variables: result, world: worldResult([]) });
    const { state: settled } = await repo.commitTurn(submission(ready));
    expect(settled.system?.tasks.map(task => [task.id, task.status])).toEqual([['future', 'active']]);
    expect(settled.journal.at(-1)?.settlement?.variables?.skipped).toEqual(result.settlement!.skipped.map(plainUpdate));
    const inspected = inspectSettlement(settled.journal.at(-1)!, await repo.loadWorkflowInspection(settled.saveId));
    expect(inspected?.variables?.skipped.map(row => row.detail?.rule)).toEqual(['system_task_deadline', 'system_task_deadline']);
    expect(settled.system?.records.filter(record => record.kind === 'failed')).toHaveLength(0);
    expect(systemPoints(settled.system!).value).toBe(systemPoints(state.system).value);
  } finally { repo.close(); }
});

it('旧版已验证的过期提案及依赖它的结案在刷新、场外重验及提交时单独跳过，原候选可追溯', async () => {
  const factory = new IDBFactory();
  let repo = await SaveRepository.open('system-old-deadline', factory);
  try {
    const state = bound();
    await repo.create(state);
    const elapsed = await elapsedVariables(repo, '签收后为九点', 3600);
    const ready = await completeDraft(repo, { variables: { ...elapsed, commands: [...elapsed.commands,
      { type: 'ProposeSystemTask', commandId: 'old-issue', evidence: '八点发布', task: { ...proposal('old', at(9)), reward: { points: 7, deliveries: [] } } },
      { type: 'ResolveSystemTask', commandId: 'old-finish', evidence: '签收', taskId: 'old', outcome: 'completed' },
      { type: 'AdjustSystemStat', commandId: 'unrelated', evidence: '独立的势力进展', statId: 'influence', delta: 2 },
    ] }, world: worldResult([]) });
    repo.close();
    repo = await SaveRepository.open('system-old-deadline', factory);
    const saved = (await repo.loadDraft(state.saveId))!;
    expect(saved.variables).toEqual(ready.variables);
    const projected = projectTurn(state, saved);
    expect(projected.system?.tasks).toEqual([]);
    expect(projected.system?.stats.find(stat => stat.id === 'influence')?.value).toBe(2);
    await expect(parsePartialWorld(JSON.stringify(worldResult([])), state, saved)).resolves.toBeDefined();
    const { state: settled } = await repo.commitTurn(submission(saved));
    expect(settled.system).toEqual(projected.system);
    expect(settled.journal.at(-1)?.settlement?.variables?.skipped.map(row => [row.commandIndex, row.reason]))
      .toEqual([[1, 'system_task_deadline'], [2, 'dependency']]);
    expect((await repo.commitTurn(submission(saved))).replayed).toBe(true);
    expect((await repo.load(state.saveId)).system?.records).toEqual(settled.system?.records);
  } finally { repo.close(); }
});

it('完成任务后按奖励项发放，连续结算、重开、重复提交、普通撤回及具名节点回溯均维护同一份账', async () => {
  const factory = new IDBFactory();
  let repo = await SaveRepository.open('system-partial-deliveries', factory);
  try {
    await repo.create(bound());
    const opening = await elapsedVariables(repo, '任务发布', 60);
    const issued = await repo.commitTurn(submission(await completeDraft(repo, { variables: { ...opening, commands: [...opening.commands,
      { type: 'ProposeSystemTask', commandId: 'issue', evidence: '任务公开', task: proposal('order', at(10)) },
    ] }, world: worldResult([]) }), '签收样货'));
    const snapshot = await repo.history.create('save-a', '签收前');
    async function finish() {
      const elapsed = await elapsedVariables(repo, '签收', 60);
      const selected = await completeDraft(repo, { variables: { ...elapsed, commands: [...elapsed.commands,
        { type: 'ResolveSystemTask', commandId: 'finish', evidence: '签收成功', taskId: 'order', outcome: 'completed' },
      ] }, world: worldResult([]) });
      repo.close();
      repo = await SaveRepository.open('system-partial-deliveries', factory);
      const saved = (await repo.loadDraft('save-a'))!;
      expect(saved).toEqual(selected);
      const { state } = await repo.commitTurn(submission(saved, '继续营业'));
      expect(state.system?.tasks[0].status).toBe('completed');
      expect(systemPoints(state.system!).value).toBe(37);
      expect(state.economy.balances.CNY.onlineBalance).toBe(20500);
      expect(Object.values(state.economy.incomes)).toHaveLength(1);
      expect(Object.values(state.items).map(item => item.name)).toEqual(['回执']);
      expect(state.economy.properties).toEqual({});
      expect(state.system?.records.filter(record => record.kind === 'reward_undelivered')).toMatchObject([
        { taskId: 'order', deliveryIndex: 1, turnId: selected.turnId, reason: expect.any(String), text: expect.stringContaining('无址仓库') },
      ]);
      expect((await repo.commitTurn(submission(saved, '继续营业'))).replayed).toBe(true);
      expect((await repo.load('save-a')).system).toEqual(state.system);
      return state;
    }
    const first = await finish();
    const live = await repo.loadGame('save-a');
    const undone = await repo.undoTurn({ saveId: 'save-a', expectedRevision: first.revision, expectedDraft: live.draft, operationId: 'undo-claim' });
    expect(undone.state.system).toEqual(issued.state.system);
    expect(undone.state.economy).toEqual(issued.state.economy);
    expect(undone.state.items).toEqual(issued.state.items);
    await repo.bindTurnAction(undone.draft, '重新签收', true, true);
    const replay = await finish();
    expect(Object.keys(replay.items)).toEqual(Object.keys(first.items));
    const later = await elapsedVariables(repo, '第二天营业', 86400);
    const next = await repo.commitTurn(submission(await completeDraft(repo, { variables: later, world: worldResult([]) }), '休息'));
    expect(next.state.system).toEqual(replay.system);
    expect(next.state.economy).toEqual(replay.economy);
    const { confirmation } = await repo.history.preview('save-a', { kind: 'manual', id: snapshot.id });
    const restored = await repo.history.restore(confirmation, '重走签收', true, true);
    expect(restored.state.system).toEqual(issued.state.system);
    expect(restored.state.economy).toEqual(issued.state.economy);
    expect(Object.keys((await finish()).items)).toEqual(Object.keys(first.items));
  } finally { repo.close(); }
});
