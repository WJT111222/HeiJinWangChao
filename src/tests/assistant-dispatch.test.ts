import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { operation } from '../assistant/actions';
import type { Thread, Turn } from '../assistant/chatTypes';
import { runTask, type AssistantTask } from '../assistant/task';
import type { AssistantModel, ToolCall, ToolResult } from '../assistant/taskTypes';
import { createThreads } from '../assistant/threads';
import { defineTool, registerTools, type ToolOutput, type ToolRegistry } from '../assistant/tools';
import { AiError } from '../services/ai/errors';

const read = { id: 'dispatch_read', domain: 'fixture', kind: 'read', description: '读取余额', sources: ['fixture'] } as const;
const write = { ...read, id: 'dispatch_credit', kind: 'action', description: '增加现金' } as const;
const input = z.object({ id: z.string() });
const change = { path: '/economy/balances/CNY/cash', before: 10000, after: 10025 };
const applied = operation('增加现金', 'applied', [change], '已入账 0.25 元');
const call = (id: string, name: string = write.id): ToolCall => ({ id, name, args: { id } });
const balance = (value: number): ToolOutput => ({
  evidence: { kind: 'live', layer: 'save', title: '现金', excerpt: String(value), references: [change.path] }, data: value,
});

function task(tools: ToolRegistry, model: AssistantModel): AssistantTask {
  return { tools, model, question: '请给我增加 0.25 元现金并核对余额', previous: [], secrets: [],
    native: true, inGame: true, signal: new AbortController().signal, update: vi.fn(), label: 'mock' };
}

function gate() {
  let open!: () => void;
  const ready = new Promise<void>(resolve => { open = resolve; });
  return { open, ready };
}

afterEach(() => vi.unstubAllGlobals());

it.each(['applied', 'partial'] as const)('停止时等待已提交操作的 %s 回执，后续操作未发起', async status => {
  const controller = new AbortController();
  const started = gate(), commit = gate();
  const frames: Turn[] = [];
  const execute = vi.fn(async () => {
    started.open();
    await commit.ready;
    return operation('增加现金', status, [change], status === 'partial' ? '已保存，界面同步失败' : '已入账');
  });
  const query = vi.fn(async () => balance(change.after));
  const tools = registerTools([defineTool(write, input, execute), defineTool(read, input, query)]);
  const model = vi.fn<AssistantModel>().mockResolvedValueOnce({
    text: '', calls: [call('credit'), call('verify', read.id), call('later'), call('last')],
  });
  const completed = runTask({ ...task(tools, model), signal: controller.signal, update: turn => frames.push(turn) });
  await started.ready;
  expect(frames.at(-1)?.receipts).toMatchObject([{ ref: 'K1', evidence: { operation: { status: 'pending' } } }]);
  controller.abort();
  commit.open();
  const stopped = await completed;
  expect(stopped).toMatchObject({ status: 'stopped', answer: '', requests: 1 });
  expect(stopped.receipts).toMatchObject([
    { ref: 'K1', evidence: { operation: { status, changes: [change] } } },
    { ref: 'K3', evidence: { operation: { status: 'skipped', changes: [] } } },
    { ref: 'K4', evidence: { operation: { status: 'skipped', changes: [] } } },
  ]);
  expect(frames.at(-1)).toEqual(stopped);
  expect(execute).toHaveBeenCalledOnce();
  expect(query).not.toHaveBeenCalled();
  expect(model).toHaveBeenCalledOnce();
});

it('并行读取完成后顺序入账，再读取得到最终余额，模型按调用顺序接收回执', async () => {
  let cash = change.before;
  const secondRead = gate();
  const events: string[] = [];
  const tools = registerTools([
    defineTool(read, input, async ({ id }) => {
      events.push(id);
      if (id === 'A') await secondRead.ready;
      if (id === 'B') secondRead.open();
      events.push(id + '完成');
      return balance(cash);
    }),
    defineTool(write, input, async ({ id }) => {
      events.push(id);
      const before = cash;
      await Promise.resolve();
      cash = before + 25;
      events.push(id + '完成');
      return operation('入账', 'applied', [{ ...change, before, after: cash }], '已入账');
    }),
  ]);
  const model = vi.fn<AssistantModel>().mockResolvedValueOnce({ text: '', calls: [
    call('A', read.id), call('B', read.id), call('C'), call('D'), call('E', read.id),
  ] }).mockResolvedValueOnce({ text: '已完成并复核' });
  const result = await runTask(task(tools, model));
  expect(events).toEqual(['A', 'B', 'B完成', 'A完成', 'C', 'C完成', 'D', 'D完成', 'E', 'E完成']);
  expect(result.status).toBe('done');
  expect(result.receipts).toHaveLength(5);
  const wire = model.mock.calls[1][0].results;
  expect(wire.map(row => row.id)).toEqual(['A', 'B', 'C', 'D', 'E']);
  expect(wire.map(row => JSON.parse(row.content))).toMatchObject([
    { ref: 'K1', data: 10000 }, { ref: 'K2', data: 10000 },
    { ref: 'K3', operation: { status: 'applied', changes: [change] } },
    { ref: 'K4', operation: { status: 'applied', changes: [{ ...change, before: 10025, after: 10050 }] } },
    { ref: 'K5', data: 10050 },
  ]);
});

it.each([true, false])('总结失败保留回执，重新生成即使传入写工具也只能重新核对（原生协议 %s）', async native => {
  const execute = vi.fn(async () => applied);
  const query = vi.fn(async () => balance(change.after));
  const tools = registerTools([defineTool(write, input, execute), defineTool(read, input, query)]);
  const reply = (...calls: ToolCall[]) => native ? { text: '', calls }
    : { text: JSON.stringify({ kind: 'calls', calls }) };
  const model = vi.fn<AssistantModel>().mockResolvedValueOnce(reply(call('first')))
    .mockRejectedValueOnce(new AiError('timeout'));
  const failed = await runTask({ ...task(tools, model), native });
  expect(failed).toMatchObject({ status: 'failed', requests: 2, error: new AiError('timeout').message,
    receipts: [{ ref: 'K1', tool: write.id, evidence: applied.evidence }] });
  expect(execute).toHaveBeenCalledOnce();
  const retry = vi.fn<AssistantModel>().mockResolvedValueOnce(reply(call('another-id'), call('check', read.id)))
    .mockResolvedValueOnce({ text: '根据原回执和最新余额，已入账一次。' });
  const next = await runTask({ ...task(tools, retry), native, previousRun: failed });
  expect(execute).toHaveBeenCalledOnce();
  expect(query).toHaveBeenCalledOnce();
  expect(next.status).toBe('done');
  expect(next.receipts[0]).toEqual(failed.receipts[0]);
  expect(next.receipts.filter(item => item.evidence.operation?.status === 'applied')).toHaveLength(1);
  const first = retry.mock.calls[0][0];
  const offered = native ? JSON.stringify(first.tools) : first.messages[0].content;
  expect(offered).toContain(read.id);
  expect(offered).not.toContain(write.id);
  expect(JSON.stringify(first.messages)).toContain('已入账 0.25 元');
  const round = retry.mock.calls[1][0];
  const results: readonly ToolResult[] = native ? round.results : JSON.parse(round.messages.at(-1)!.content).results;
  expect(results.map(row => JSON.parse(row.content))).toMatchObject([
    { ref: 'K2', kind: 'missing' }, { ref: 'K3', data: change.after },
  ]);
});

it('迟到回执只修补相同实例中原来停下的那一轮，不覆盖后续提问、已完成回合或复活已清除的会话', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const scope = { saveId: 'slot', createdAt: '2026-01-01', instance: 'original' };
  const original = createThreads(scope), reopened = createThreads(scope);
  const imported = createThreads({ ...scope, instance: 'replaced' });
  const stopped: Turn = { id: 'A', question: '请增加现金', answer: '', status: 'stopped', requests: 1,
    receipts: [{ ref: 'K1', tool: write.id, evidence: operation('入账', 'pending', [], '正在保存').evidence }] };
  const later: Turn = { ...stopped, id: 'B', question: '现在余额是多少？', answer: '100.25 元', status: 'done', receipts: [] };
  const thread: Thread = { id: 'same-id', title: '新的标题', updatedAt: 42, turns: [stopped, later] };
  await Promise.all([reopened.save(thread), imported.save(thread)]);
  const final: Turn = { ...stopped, answer: '不能覆盖旧答复', receipts: [{ ref: 'K1', tool: write.id, evidence: applied.evidence }] };
  await original.finishStopped(thread.id, final);
  await original.finishStopped(thread.id, { ...final, id: later.id });
  expect(await reopened.list()).toEqual([{ ...thread, turns: [{ ...stopped, receipts: final.receipts }, later] }]);
  expect(await imported.list()).toEqual([thread]);
  await Promise.all([reopened.remove(thread.id), original.finishStopped(thread.id, final)]);
  expect(await reopened.list()).toEqual([]);
  expect(await imported.list()).toEqual([thread]);
});
