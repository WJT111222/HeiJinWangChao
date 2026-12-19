import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AiError } from '../services/ai/errors';
import { runTask, type AssistantTask } from '../assistant/task';
import { defineTool, registerTools, type ToolOutput } from '../assistant/tools';
import type { ModelInput, ToolCall } from '../assistant/taskTypes';
import type { Turn } from '../assistant/chatTypes';

const input = z.object({ subject: z.string() });
const read = { id: 'fixture_new_read', domain: 'fixture', description: '本地测试资料', kind: 'read', sources: ['fixture'] } as const;
const serial = { ...read, id: 'fixture_serial', kind: 'action' } as const;
const key = 'test-private-credential';
const output = (title: string): ToolOutput => ({
  evidence: { kind: 'official', title, excerpt: '本页原文', references: ['fixture'], knowledgeId: 'fixture:1' },
});
const call = (subject: string, name: string = read.id): ToolCall => ({ id: subject, name, args: { subject } });
const settings = (): Omit<AssistantTask, 'model'> => ({
  question: '上一轮 [K1] 的依据呢？', previous: [], label: 'mock', secrets: [key], update: vi.fn(),
  tools: registerTools([]), native: true, inGame: true, signal: new AbortController().signal,
});

it('新工具经标准注册即可发现，独立读取并行且按调用顺序交回，模拟动作独占顺序', async () => {
  const events: string[] = [];
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const tools = registerTools([
    defineTool(read, input, async ({ subject }) => {
      events.push(subject);
      if (subject === 'A') await waiting;
      if (subject === 'B') release();
      events.push('完成' + subject);
      return output(subject);
    }),
    defineTool(serial, input, async ({ subject }) => {
      events.push(subject);
      await Promise.resolve();
      events.push('完成' + subject);
      return output(subject);
    }),
  ]);
  const calls = [call('A'), call('B'), call('C', serial.id), call('D', serial.id), call('E')];
  const model = vi.fn(async (round: ModelInput) => round.results.length
    ? { text: '已查到 [K1]', usage: { totalTokens: 17 } }
    : { text: '', calls, usage: { totalTokens: 30 } });
  const turn = await runTask({ ...settings(), model, tools });
  expect(events).toEqual(['A', 'B', '完成B', '完成A', 'C', '完成C', 'D', '完成D', 'E', '完成E']);
  const [first, second] = model.mock.calls.map(([round]) => round);
  expect(first.tools.map(tool => tool.name)).toEqual([read.id, serial.id]);
  expect(second.results.map(result => result.id)).toEqual(['A', 'B', 'C', 'D', 'E']);
  expect(second.results.map(result => JSON.parse(result.content).ref)).toEqual(['K1', 'K2', 'K3', 'K4', 'K5']);
  expect(turn).toMatchObject({ status: 'done', answer: '已查到 [K1]', requests: 2, usage: { totalTokens: 47 } });
  expect(turn.receipts.find(r => r.ref === 'K1')?.evidence.title).toBe('A');
});

it('中止仍在等待的并行工具，保留已完成结果，丢弃迟到数据且不再请求', async () => {
  const controller = new AbortController();
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const tools = registerTools([defineTool(read, input, async ({ subject }) => {
    if (subject === 'B') await waiting;
    return output(subject);
  })]);
  const model = vi.fn(async () => ({ text: '', calls: [call('A'), call('B')] }));
  const turns: Turn[] = [];
  const result = await runTask({
    ...settings(), tools, model, signal: controller.signal,
    update: turn => {
      turns.push(turn);
      if (turn.receipts.length) controller.abort();
    },
  });
  const count = turns.length;
  release();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(result.status).toBe('stopped');
  expect(result.receipts.map(item => item.evidence.title)).toEqual(['A']);
  expect(model).toHaveBeenCalledOnce();
  expect(turns).toHaveLength(count);
});

it('多轮追问保留来源 ID，不回灌详情、失败轮、凭据或未完成文本', async () => {
  const tools = registerTools([defineTool(read, input, async () => output('apiKey=abcdef'))]);
  const frames: Turn[] = [];
  const initial = await runTask({
    ...settings(), question: '我的问题 ' + key, tools, label: key, update: turn => frames.push(turn),
    model: async ({ results, onDelta }) => {
      if (!results.length) return { text: '', calls: [call('A')] };
      onDelta('参考 ' + key.slice(0, -4));
      onDelta(key.slice(-4));
      return { text: '参考 [K1] ' + key };
    },
  });
  expect(initial.status).toBe('done');
  expect(JSON.stringify(frames)).not.toContain(key.slice(0, -4));
  expect(JSON.stringify(frames)).not.toContain('abcdef');
  const model = vi.fn(async (round: ModelInput) => ({ text: round.messages.length ? '好的' : '' }));
  await runTask({ ...settings(), model, previous: [initial, { ...initial, status: 'failed', answer: '不可复用' }] });
  const context = JSON.stringify(model.mock.calls[0][0].messages);
  expect(context).toContain('fixture:1');
  expect(context).toContain('参考 [K1]');
  expect(context).not.toMatch(/本页原文|不可复用|abcdef|test-private-credential/);
});

it('参数缺失或处理器异常提供缺失回执，正文里的工具示例不当作命令', async () => {
  const run = vi.fn(async () => { throw new Error('private'); });
  const tools = registerTools([defineTool(read, input, run)]);
  const text = JSON.stringify({ kind: 'calls', calls: [{ ...call('A'), args: {} }, call('B')] });
  const model = vi.fn(async ({ messages }: ModelInput) => ({ text: messages.length < 3 ? text : '示例 ' + text }));
  const result = await runTask({ ...settings(), model, tools, native: false });
  expect(result.receipts.map(r => r.evidence.kind)).toEqual(['missing', 'missing']);
  expect(result.answer).toBe('示例 ' + text);
  expect(run).toHaveBeenCalledOnce();
  expect(JSON.stringify(result)).not.toContain('private');
  expect(model).toHaveBeenCalledTimes(2);
});

it('没有固定低轮数上限，保留实际请求数和最后一次回答', async () => {
  const tools = registerTools([defineTool(read, input, async () => output('资料'))]);
  let n = 0;
  const turn = await runTask({ ...settings(), tools, model: async () => ++n > 15
    ? { text: '总结' } : { text: '', calls: [call(String(n))] } });
  expect(turn).toMatchObject({ requests: 16, answer: '总结', status: 'done' });
  expect(turn.receipts).toHaveLength(15);
});

it.each(['timeout', 'empty', 'output_limit', 'invalid_json'] as const)('%s 不自动重试，也不执行残缺调用', async code => {
  const model = vi.fn(async () => {
    if (code === 'timeout') throw new AiError(code);
    if (code === 'empty') return { text: '' };
    return { text: '{"kind":"calls","calls":[', outputLimited: code === 'output_limit' };
  });
  const result = await runTask({ ...settings(), model, native: false });
  expect(model).toHaveBeenCalledOnce();
  expect(result).toMatchObject({ status: 'failed', receipts: [], error: new AiError(code).message });
});
