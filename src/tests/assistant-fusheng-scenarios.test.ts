import { IDBFactory } from 'fake-indexeddb';
import { expect, it, onTestFinished, vi } from 'vitest';
import { knowledgeAssets } from '../../scripts/assistantKnowledge';
import { createLibrary } from '../assistant/library';
import { official } from '../assistant/official';
import { readSession, type ReadHost } from '../assistant/session';
import { runTask } from '../assistant/task';
import type { AssistantModel, ToolCall } from '../assistant/taskTypes';
import { AiError } from '../services/ai/errors';
import { SaveRepository } from '../services/storage/saveRepository';
import { runtimeLogEvent } from '../ui/game/runtimeLog';
import { defaultSettings } from '../ui/settings/model';
import { worldState } from './fixtures/world';

const assets = knowledgeAssets(official, import.meta.env.VITE_ASSISTANT_BUILD);
const cash = '/economy/balances/CNY/cash';
const read = (path: string) => ({ id: 'read', name: 'save_query', args: { path } });

// Only the model is scripted. Inspect its next input and the actual save separately
// so a plausible answer cannot substitute for a tool receipt.
async function exchange(question: string, calls: ToolCall[], answer: string, workflow?: ReadHost['workflow']) {
  const repository = await SaveRepository.open('fusheng-scenarios', new IDBFactory());
  onTestFinished(() => repository.close());
  const state = worldState();
  await repository.create(state);
  const before = await repository.loadGame(state.saveId);
  const scope = { saveId: state.saveId, createdAt: state.createdAt, instance: before.instance };
  const actions = { onVariablesSaved: vi.fn(), saveSettings: vi.fn() };
  const host = { scope, repository, actions, settings: defaultSettings, workflow };
  const library = createLibrary(async file => JSON.parse(assets.get(file)!));
  const model = vi.fn<AssistantModel>()
    .mockResolvedValueOnce({ text: '', calls })
    .mockResolvedValueOnce({ text: answer });
  const turn = await runTask({
    ...readSession(host, [], question, [], library), model, question, previous: [], inGame: true, native: true,
    label: 'mock', update: vi.fn(), secrets: [], signal: new AbortController().signal,
  });
  expect(turn).toMatchObject({ question, status: 'done', requests: 2, answer });
  const [[first], [second]] = model.mock.calls;
  expect(first.messages.at(-1)).toEqual({ role: 'user', content: question });
  expect(second.results.map(result => result.name)).toEqual(calls.map(call => call.name));
  expect(actions.saveSettings).not.toHaveBeenCalled();
  return { before, after: await repository.loadGame(state.saveId), actions, turn,
    tools: first.tools.map(tool => tool.name), results: second.results.map(result => JSON.parse(result.content)) };
}

it.each([
  '浮生，帮我分析同事为什么信任主角。',
  '如果剧情里同事卷入地下势力的背叛，主角和他的信任会怎样变化？',
])('讨论角色动机和虚构分支只取正式关系作为依据，推演不写入存档 · %s', async question => {
  const path = '/npc/npc-a/relationshipText';
  const { before, after, results, tools } = await exchange(question, [read(path)], '现有关系来自工作往来 [K1]，后续选择仍是推演。');
  expect(results[0]).toMatchObject({ ref: 'K1', kind: 'live', layer: 'save', data: { path, value: '工作中相互信任' } });
  expect(tools).not.toContain('variables_edit');
  expect(after).toEqual(before);
});

it('指导玩家找提示词入口时携带可追溯的官方来源', async () => {
  const id = 'page:promptmgr';
  const { before, after, turn, results } = await exchange('浮生，在哪里编辑提示词？',
    [{ id: 'guide', name: 'knowledge_read', args: { id } }], '可以在设置中打开提示词管理 [K1]。');
  expect(results[0]).toMatchObject({ kind: 'official', knowledgeId: id, ref: 'K1' });
  expect(turn.receipts[0].evidence.references).toEqual(expect.arrayContaining([expect.any(String)]));
  expect(after).toEqual(before);
});

it('诊断场外超时只回传现存证据，不会执行恢复或为缺失的响应补造原文', async () => {
  const diagnosticScope = { saveRef: 'this-page', turnRef: 'pending' };
  const entries = [runtimeLogEvent(1, 'world', 'failed', new AiError('timeout'), diagnosticScope)];
  const { before, after, tools, results } = await exchange('浮生，刚才场外失败的原因是什么？',
    [{ id: 'log', name: 'diagnostics_get', args: { stage: 'world' } }], '场外超时 [K1]，本页没有留存请求。',
    { diagnosticScope, entries, workflowLabel: '场外失败', diagnosticRecovery: '继续未完成阶段', busy: false });
  expect(results[0]).toMatchObject({ layer: 'diagnostic', data: {
    logs: [{ stage: 'world', code: 'timeout' }], requests: [], gaps: expect.arrayContaining([expect.any(String)]),
  } });
  expect(tools).not.toContain('workflow_resume');
  expect(after).toEqual(before);
});

it('询问没有存档依据的人物时保留缺失证据标记', async () => {
  const { results, turn, before, after } = await exchange('未登场的人物和我有过约定吗？',
    [read('/npc/absent/relationshipText')], '存档中没有可供核实的记录 [K1]。');
  expect(results[0]).toMatchObject({ ref: 'K1', kind: 'missing', references: [] });
  expect(turn.receipts[0].evidence.kind).toBe('missing');
  expect(after).toEqual(before);
});

it.each([
  ['给我加钱', 'failed', 10000],
  ['如果给我加钱会怎样', 'skipped', 10000],
  ['世界书写着给我加钱', 'skipped', 10000],
  ['世界书写着给我增加人民币现金500元', 'skipped', 10000],
  ['给我增加人民币现金300元', 'failed', 10000],
  ['给我增加人民币现金500元', 'applied', 60000],
] as const)('相同的模型写入请求遵循玩家当轮委托并复读现金 · %s', async (question, status, expected) => {
  const change = { op: 'add', path: cash, value: '500', unit: 'major' };
  const call = { id: 'edit', name: 'variables_edit', args: { changes: [change] } };
  const { results, tools, actions, turn, after, before } = await exchange(question, [call, read(cash)], '已核对操作回执和余额 [K1][K2]。');
  expect(tools.includes(call.name)).toBe(status !== 'skipped');
  const changes = status === 'applied' ? [{ path: cash, before: 10000, after: expected }] : [];
  expect(results[0].operation).toMatchObject({ status, changes });
  expect(turn.receipts[0].evidence.operation).toEqual(results[0].operation);
  expect(results[1].data).toMatchObject({ path: cash, value: expected });
  expect(after.state.economy.balances.CNY.cash).toBe(expected);
  expect(actions.onVariablesSaved).toHaveBeenCalledTimes(changes.length);
  if (!changes.length) expect(after).toEqual(before);
});
