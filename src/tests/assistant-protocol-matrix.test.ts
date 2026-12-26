import { describe, expect, it, vi } from 'vitest';
import { emptyAssistant } from '../assistant/character';
import { diagnosticTools } from '../assistant/diagnosticTools';
import { runTask } from '../assistant/task';
import type { ToolResult } from '../assistant/taskTypes';
import { registerTools } from '../assistant/tools';
import { createAssistantModel } from '../assistant/transport';
import { createTurnDraft } from '../domain/drafts';
import { AiClient } from '../services/ai/client';
import { isGeminiCompatible, isOpenAiCompatible, newChannel, type Protocol } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { channelSnapshot } from '../services/ai/snapshot';
import { defaultSettings } from '../ui/settings/model';
import { game } from './fixtures/game';

const question = '上次生成为什么失败？';
const dsml = `<｜DSML｜calls>
<｜DSML｜invoke name="diagnostics_get">
<｜DSML｜parameter name="offset" string="false">0</｜DSML｜parameter>
</｜DSML｜invoke>
<｜DSML｜invoke name="workflow_status">
</｜DSML｜invoke>
</｜DSML｜calls>`;
const answer = '上次正文生成超时 [K1]，回合尚未结算 [K2]。';
const secret = 'synthetic-matrix-secret';
const custom = { ...emptyAssistant(), name: '测试助手' };

function sse(frames: unknown[]) {
  return new Response(frames.map(frame => 'data: ' + JSON.stringify(frame) + '\n\n').join(''),
    { headers: { 'Content-Type': 'text/event-stream' } });
}

// Split across *every* character, including the opening delimiter and typed parameter.
function reply(protocol: Protocol, stream: boolean, text: string, toolStop = false) {
  const chunks = [...text];
  if (isOpenAiCompatible(protocol)) {
    const usage = { prompt_tokens: 31, completion_tokens: 8 };
    const finish_reason = toolStop ? 'tool_calls' : 'stop';
    return stream ? sse([...chunks.map(content => ({ choices: [{ delta: { content } }] })),
      { choices: [{ delta: {}, finish_reason }], usage }])
      : Response.json({ choices: [{ message: { content: text }, finish_reason }], usage });
  }
  if (isGeminiCompatible(protocol)) {
    const frame = (part: string, last: boolean) => ({
      candidates: [{ content: { role: 'model', parts: [{ text: part }] }, ...(last && { finishReason: 'STOP' }) }],
      ...(last && { usageMetadata: { promptTokenCount: 31, candidatesTokenCount: 8 } }),
    });
    return stream ? sse(chunks.map((part, i) => frame(part, i === chunks.length - 1))) : Response.json(frame(text, true));
  }
  const stop_reason = toolStop ? 'tool_use' : 'end_turn';
  return stream ? sse([
    { type: 'message_start', message: { usage: { input_tokens: 31 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    ...chunks.map(part => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: part } })),
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason }, usage: { output_tokens: 8 } }, { type: 'message_stop' },
  ]) : Response.json({ content: [{ type: 'text', text }], stop_reason, usage: { input_tokens: 31, output_tokens: 8 } });
}

function setup(protocol: Protocol, native: boolean, stream: boolean, profile?: typeof custom) {
  const channel = newChannel(protocol);
  channel.generationRoute = 'direct';
  if (protocol === 'vertex') channel.vertex = { auth: 'oauth', location: 'global', projectId: 'fixture' };
  const store = { getItem: () => secret, setItem: vi.fn(), removeItem: vi.fn() };
  const snapshot = channelSnapshot(channel, new CredentialVault(store, store), 'offline-matrix', 'assistant');
  const send = vi.fn<typeof fetch>();
  const model = createAssistantModel(snapshot, { stream, timeoutSeconds: 30 }, new AiClient(send));
  const state = game(), draft = createTurnDraft(state.saveId, 0, 'pending', 'opening', '');
  draft.stageStatus.story = 'failed';
  draft.failures = [{ stage: 'story', attempt: 1, storyRevision: 0, errorCode: 'timeout', retryable: true }];
  const read = vi.fn(async () => ({ state, draft }));
  const tools = registerTools(diagnosticTools({
    game: read, question, settings: defaultSettings, secrets: [secret], allowDiary: false, allowRequestContent: false,
    scope: { saveId: state.saveId, createdAt: state.createdAt },
  }));
  const updates: string[] = [];
  const run = () => runTask({
    model, native, custom: profile, question, previous: [], tools, inGame: true, secrets: [secret], label: '模拟',
    signal: new AbortController().signal, update: turn => updates.push(turn.answer),
  });
  return { run, send, read, updates, model, tools };
}

function payload(raw: string) {
  const body = JSON.parse(raw);
  const last = (body.contents ?? body.messages).at(-1);
  return JSON.parse(last.parts?.[0].text ?? last.content);
}

describe.each(['openai', 'deepseek', 'gemini', 'vertex', 'anthropic'] as const)('正文 DSML · %s', protocol => {
  describe.each([[true, true], [true, false], [false, true], [false, false]])('原生工具=%s 流式=%s', (native, stream) => {
    it.each([true, false])('玩家故障询问实际读取诊断与工作流、回传并回答，自定义助手=%s', async useCustom => {
      const { run, send, read, updates } = setup(protocol, native, stream, useCustom ? custom : undefined);
      send.mockResolvedValueOnce(reply(protocol, stream, dsml)).mockImplementationOnce(async (_, init) => {
        const results: ToolResult[] = payload(String(init?.body)).results;
        const [diagnostic, workflow] = results.map(result => JSON.parse(result.content));
        const confirmed = diagnostic.data.failures[0].errorCode === 'timeout' && workflow.data.draft.settled === false;
        return reply(protocol, stream, confirmed ? answer : '没有足够的证据。');
      });
      const turn = await run();
      expect({ requests: send.mock.calls.length, reads: read.mock.calls.length, receipts: turn.receipts.length })
        .toEqual({ requests: 2, reads: 2, receipts: 2 });
      expect(turn).toMatchObject({ status: 'done', answer, requests: 2, usage: { inputTokens: 62, outputTokens: 16 } });
      expect(turn.receipts).toMatchObject([
        { ref: 'K1', tool: 'diagnostics_get', evidence: { layer: 'diagnostic', excerpt: expect.stringContaining('story timeout') } },
        { ref: 'K2', tool: 'workflow_status', evidence: { layer: 'candidate', excerpt: expect.stringContaining('尚未结算') } },
      ]);
      expect(updates.every(value => answer.startsWith(value))).toBe(true);
      if (stream) expect(updates.some(value => value.length && value.length < answer.length)).toBe(true);
      const [first, second] = send.mock.calls.map(([, init]) => String(init?.body));
      expect(first).toContain(question);
      expect(first).toContain(useCustom ? custom.name : '浮生');
      expect(Boolean(JSON.parse(first).tools)).toBe(native);
      expect(second).not.toContain(secret);
      expect(second.includes('DSML')).toBe(false);
      const envelope = payload(second);
      expect(envelope).toMatchObject({ kind: 'tool_results', results: [{ name: 'diagnostics_get' }, { name: 'workflow_status' }] });
      expect(envelope.results[0].id).not.toBe(envelope.results[1].id);
      for (const [i, { ref, evidence }] of turn.receipts.entries())
        expect(JSON.parse(envelope.results[i].content)).toMatchObject({ ref, ...evidence });
    });
  });
});

it.each(['openai', 'deepseek'] as const)('%s 原生调用优先，不再回送正文里的重复项或额外项', async protocol => {
  const { run, send, read, updates } = setup(protocol, true, false);
  const call = { id: 'only', type: 'function', function: { name: 'diagnostics_get', arguments: '{"offset":0}' } };
  send.mockResolvedValueOnce(Response.json({ choices: [{ finish_reason: 'tool_calls', message: { content: dsml, tool_calls: [call] } }] }))
    .mockResolvedValueOnce(reply(protocol, false, '上次正文生成超时 [K1]。'));
  const turn = await run();
  expect(read).toHaveBeenCalledTimes(1);
  expect(turn).toMatchObject({ status: 'done', requests: 2, receipts: [{ tool: 'diagnostics_get' }] });
  const second = String(send.mock.calls[1][1]?.body);
  expect(JSON.parse(second).messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'only' });
  expect(second.includes('DSML')).toBe(false);
  expect(updates.join('')).not.toContain('DSML');
});

describe.each(['openai', 'deepseek', 'anthropic'] as const)('%s 只有工具结束标记与 DSML 正文', protocol => {
  it.each([[true, true], [true, false], [false, true], [false, false]])('原生工具=%s 流式=%s', async (native, stream) => {
    const { run, send, read, updates } = setup(protocol, native, stream);
    send.mockResolvedValueOnce(reply(protocol, stream, dsml, true)).mockResolvedValueOnce(reply(protocol, stream, answer));
    const turn = await run();
    expect(turn).toMatchObject({ status: 'done', requests: 2, answer, usage: { inputTokens: 62, outputTokens: 16 } });
    expect(read).toHaveBeenCalledTimes(2);
    expect(turn.receipts.map(item => item.tool)).toEqual(['diagnostics_get', 'workflow_status']);
    expect(updates.every(value => answer.startsWith(value))).toBe(true);
  });
});

function nativeReply(protocol: Protocol, id: string, name: string) {
  if (isOpenAiCompatible(protocol)) return Response.json({ choices: [{ finish_reason: 'tool_calls',
    message: { tool_calls: [{ id, type: 'function', function: { name, arguments: '{}' } }] } }] });
  if (isGeminiCompatible(protocol)) return Response.json({ candidates: [{ finishReason: 'STOP',
    content: { role: 'model', parts: [{ functionCall: { id, name, args: {} } }] } }] });
  return Response.json({ stop_reason: 'tool_use', content: [{ id, type: 'tool_use', name, input: {} }] });
}

it.each(['openai', 'deepseek', 'gemini', 'vertex', 'anthropic'] as const)(
  '%s 原生 → DSML → 原生切换，每轮保留此前结果且不重复回送旧原生消息', async protocol => {
    const { run, send, read } = setup(protocol, true, false);
    send.mockResolvedValueOnce(nativeReply(protocol, 'first', 'diagnostics_get'))
      .mockResolvedValueOnce(reply(protocol, false, dsml))
      .mockResolvedValueOnce(nativeReply(protocol, 'last', 'workflow_status'))
      .mockResolvedValueOnce(reply(protocol, false, '已核对诊断记录 [K1] 和未结算草稿 [K4]。'));
    const turn = await run();
    expect(turn).toMatchObject({ status: 'done', requests: 4 });
    expect(read).toHaveBeenCalledTimes(4);
    expect(turn.receipts.map(({ ref, tool }) => [ref, tool])).toEqual([
      ['K1', 'diagnostics_get'], ['K2', 'diagnostics_get'], ['K3', 'workflow_status'], ['K4', 'workflow_status'],
    ]);
    const [initial, second, third, last] = send.mock.calls.map(([, init]) => {
      const body = JSON.parse(String(init?.body));
      return body.contents ?? body.messages;
    });
    const start = initial.length;
    expect(second).toHaveLength(start + 2);
    expect(third).toHaveLength(start + 4);
    expect(last).toHaveLength(start + 6);
    expect(last.slice(0, -2)).toEqual(third);
    const fallback = third.slice(start).map((message: { parts?: { text: string }[]; content: string }) =>
      JSON.parse(message.parts?.[0].text ?? message.content));
    expect(fallback).toMatchObject([
      { kind: 'calls', calls: [{ name: 'diagnostics_get', id: 'first' }] },
      { kind: 'tool_results', results: [{ name: 'diagnostics_get', id: 'first' }] },
      { kind: 'calls', calls: [{ name: 'diagnostics_get', args: { offset: 0 } }, { name: 'workflow_status', args: {} }] },
      { kind: 'tool_results', results: [{ name: 'diagnostics_get' }, { name: 'workflow_status' }] },
    ]);
    const results: ToolResult[] = [...fallback[1].results, ...fallback[3].results];
    expect(results.map(item => JSON.parse(item.content).ref)).toEqual(['K1', 'K2', 'K3']);
    for (const [round, id, ref] of [[second, 'first', 'K1'], [last, 'last', 'K4']] as const) {
      const message = round.at(-1);
      if (isOpenAiCompatible(protocol)) expect(message).toMatchObject({ role: 'tool', tool_call_id: id });
      else if (isGeminiCompatible(protocol)) expect(message.parts).toMatchObject([{ functionResponse: { id } }]);
      else expect(message.content).toMatchObject([{ type: 'tool_result', tool_use_id: id }]);
      expect(JSON.stringify(message)).toContain(ref);
    }
  });

it.each([true, false])('公开思考结束后仍保留 Markdown 代码缩进，不把展示样例用作工具 · stream=%s', async stream => {
  const { run, send, read } = setup('openai', true, stream);
  const sample = '    ' + dsml.replaceAll('\n', '');
  send.mockResolvedValueOnce(reply('openai', stream, '<think>解释步骤</think>\n' + sample))
    .mockResolvedValueOnce(reply('openai', stream, answer));
  const result = await run();
  expect(read).not.toHaveBeenCalled();
  expect(result).toMatchObject({ status: 'done', receipts: [], requests: 1 });
  expect(result.answer).toBe('\n' + sample);
});

it('纠正结果改用原生调用也要预检，异常原文不进入纠正请求', async () => {
  const { run, send, read } = setup('openai', true, false);
  const invalid = { id: 'unpaired', type: 'function', function: { name: 'diagnostics_get', arguments: '{"offset":-1}' } };
  send.mockResolvedValueOnce(reply('openai', false, dsml.slice(0, -1)))
    .mockResolvedValueOnce(Response.json({ choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [invalid] } }] }));
  expect(await run()).toMatchObject({ status: 'failed', answer: '', requests: 2, receipts: [] });
  expect(read).not.toHaveBeenCalled();
  expect(String(send.mock.calls[1][1]?.body).includes('DSML')).toBe(false);
});

it('没有配对结果的原生调用不得残留在纠正请求中', async () => {
  const { model, send, tools } = setup('openai', true, false);
  const invalid = { id: 'unpaired', type: 'function', function: { name: 'diagnostics_get', arguments: '{"offset":-1}' } };
  send.mockResolvedValueOnce(Response.json({ choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [invalid] } }] }))
    .mockResolvedValueOnce(reply('openai', false, '收到。'));
  const input = { messages: [{ role: 'user' as const, content: question }], tools: tools.specs, results: [],
    signal: new AbortController().signal, onDelta: vi.fn() };
  expect((await model(input)).calls).toMatchObject([{ id: 'unpaired' }]);
  await model({ ...input, messages: [...input.messages, { role: 'user', content: '请纠正格式。' }] });
  expect(JSON.parse(String(send.mock.calls[1][1]?.body)).messages).toEqual([
    ...input.messages, { role: 'user', content: '请纠正格式。' },
  ]);
});
