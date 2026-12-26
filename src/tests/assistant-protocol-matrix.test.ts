import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { assistantApiKey } from '../assistant/api';
import { analyzeFault } from '../assistant/faultAnalysis';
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
const cases = ['｜DSML｜', '|DSML|', '｜｜DSML｜｜', '||DSML||'].flatMap(separator =>
  [true, false].map(useCustom => ({ useCustom, separator })));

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
  const onFailure = vi.fn();
  const run = () => runTask({
    model, native, custom: profile, question, previous: [], tools, inGame: true, secrets: [secret], label: '模拟',
    signal: new AbortController().signal, update: turn => updates.push(turn.answer), onFailure,
  });
  return { run, send, read, updates, model, tools, onFailure };
}

function payload(raw: string) {
  const body = JSON.parse(raw);
  const last = (body.contents ?? body.messages).at(-1);
  return JSON.parse(last.parts?.[0].text ?? last.content);
}

describe.each(['openai', 'deepseek', 'gemini', 'vertex', 'anthropic'] as const)('正文 DSML · %s', protocol => {
  describe.each([[true, true], [true, false], [false, true], [false, false]])('原生工具=%s 流式=%s', (native, stream) => {
    it.each(cases)('玩家故障询问 $separator · 自定义助手=$useCustom', async ({ useCustom, separator }) => {
      const { run, send, read, updates } = setup(protocol, native, stream, useCustom ? custom : undefined);
      send.mockResolvedValueOnce(reply(protocol, stream, dsml.replaceAll('｜DSML｜', separator))).mockImplementationOnce(async (_, init) => {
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

const doubleShadow = dsml.replaceAll('｜DSML｜', '｜｜DSML｜｜');
const jsonShadow = JSON.stringify({ kind: 'calls', calls: [{ id: 'echo', name: 'workflow_status', args: {} }] });

function withShadow(protocol: Protocol, stream: boolean, text: string) {
  const id = 'native-only', name = 'diagnostics_get', args = { offset: 0 };
  if (isOpenAiCompatible(protocol)) {
    const call = { id, type: 'function', function: { name, arguments: JSON.stringify(args) } };
    return stream ? sse([...Array.from(text, content => ({ choices: [{ delta: { content } }] })),
      { choices: [{ delta: { tool_calls: [{ ...call, index: 0 }] }, finish_reason: 'tool_calls' }] }])
      : Response.json({ choices: [{ message: { content: text, tool_calls: [call] }, finish_reason: 'tool_calls' }] });
  }
  if (isGeminiCompatible(protocol)) {
    const signed = { text, thoughtSignature: 'shadow-sig' };
    const call = { functionCall: { id, name, args }, thoughtSignature: 'native-sig' };
    const frame = (parts: unknown[], final = true) => ({
      candidates: [{ content: { role: 'model', parts }, ...(final && { finishReason: 'STOP' }) }],
    });
    return stream ? sse([frame([signed], false), frame([call])]) : Response.json(frame([signed, call]));
  }
  const block = { type: 'tool_use', id, name, input: args };
  return stream ? sse([
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    ...Array.from(text, part => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: part } })),
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: block },
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' } }, { type: 'message_stop' },
  ]) : Response.json({ content: [{ type: 'text', text }, block], stop_reason: 'tool_use' });
}

describe.each(['openai', 'deepseek', 'gemini', 'vertex', 'anthropic'] as const)('%s 原生夹带正文工具副本', protocol => {
  it.each([[true, true], [true, false], [false, true], [false, false]])(
    '原生调用混有可见自然语言时拒绝执行且不纠正 · 原生工具=%s 流式=%s', async (native, stream) => {
      for (const text of ['我先说明一下，稍后再执行。', '准备查询。' + dsml + '\n' + jsonShadow]) {
        const { run, send, read, onFailure, updates } = setup(protocol, native, stream);
        send.mockResolvedValueOnce(withShadow(protocol, stream, text)).mockResolvedValueOnce(reply(protocol, stream, answer));
        const turn = await run();
        expect({ requests: send.mock.calls.length, reads: read.mock.calls.length, receipts: turn.receipts.length })
          .toEqual({ requests: 1, reads: 0, receipts: 0 });
        expect(turn).toMatchObject({ status: 'failed', answer: '', requests: 1, receipts: [] });
        expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'tool_protocol', correctable: false }));
        expect(updates.join('')).not.toMatch(/DSML|echo/);
      }
    });

  it.each([[true, true], [true, false], [false, true], [false, false]])(
    '仅执行原生调用 · 流式=%s 双分隔符正文=%s', async (stream, standalone) => {
      const { run, send, read, updates } = setup(protocol, true, stream);
      const shadow = standalone ? doubleShadow : jsonShadow;
      const final = '上轮正文生成超时 [K1]。';
      send.mockResolvedValueOnce(withShadow(protocol, stream, shadow)).mockResolvedValueOnce(reply(protocol, stream, final));
      const turn = await run();
      expect(turn).toMatchObject({ status: 'done', answer: final, requests: 2, receipts: [{ tool: 'diagnostics_get' }] });
      expect(read).toHaveBeenCalledTimes(1);
      const second = String(send.mock.calls[1][1]?.body);
      expect(second.includes('DSML') || second.includes('echo')).toBe(false);
      expect(second).toContain('native-only');
      if (isGeminiCompatible(protocol)) expect(second).toContain('native-sig');
      expect(updates.join('')).not.toMatch(/DSML|echo/);
    });

  it.each([true, false])('正文中混入 JSON 调用不执行、不展示，流式=%s', async stream => {
    const { run, send, read, updates } = setup(protocol, true, stream);
    send.mockResolvedValueOnce(reply(protocol, stream, '正在查询。' + jsonShadow));
    const turn = await run();
    expect(turn).toMatchObject({ status: 'failed', answer: '', receipts: [] });
    expect(read).not.toHaveBeenCalled();
    expect(updates.join('')).not.toMatch(/kind|echo/);
  });
});

it.each(['openai', 'deepseek'] as const)('%s 原生调用之后的流式文本块也参与混合判断', async protocol => {
  const { run, send, read, onFailure } = setup(protocol, true, true);
  const call = { index: 0, id: 'native', type: 'function', function: { name: 'workflow_status', arguments: '{}' } };
  send.mockResolvedValueOnce(sse([
    { choices: [{ delta: { tool_calls: [call] } }] },
    { choices: [{ delta: { content: [{ type: 'text', text: '仅是说明。' }] }, finish_reason: 'tool_calls' }] },
  ])).mockResolvedValueOnce(reply(protocol, true, answer));
  const turn = await run();
  expect(send).toHaveBeenCalledOnce();
  expect(read).not.toHaveBeenCalled();
  expect(turn).toMatchObject({ status: 'failed', answer: '', receipts: [], requests: 1 });
  expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'tool_protocol', correctable: false }));
});

it.each([
  ['Gemini 调用正文', JSON.stringify({ functionCall: { name: 'diagnostics_get', args: { offset: 0 } } })],
  ['Vertex 包装正文', JSON.stringify({ parts: [{ functionCall: { name: 'diagnostics_get', args: { offset: 0 } } }] })],
  ['双全角', doubleShadow], ['双半角', doubleShadow.replaceAll('｜', '|')],
  ['混合 DSML', '正在检查。' + dsml], ['混合 JSON', '正在检查。' + jsonShadow],
])('深度故障分析拒绝模型正文中的工具指令且不调用后续接口 · %s', async (_, text) => {
  const channel = newChannel('openai');
  channel.defaultModel = 'offline-analysis';
  channel.generationRoute = 'direct';
  const local = { getItem: (key: string) => key === assistantApiKey ? JSON.stringify({ mode: 'dedicated', channel }) : null };
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(reply('openai', false, text));
  onTestFinished(() => { vi.unstubAllGlobals(); });
  vi.stubGlobal('sessionStorage', { getItem: () => secret }).stubGlobal('localStorage', local).stubGlobal('fetch', send);
  const incident = { classification: 'channel', stage: 'story', code: 'timeout', time: new Date().toISOString() } as const;
  const result = await analyzeFault(incident, defaultSettings().runtime, new AbortController().signal)
    .then(() => 'accepted', () => 'rejected');
  expect(send).toHaveBeenCalledTimes(1);
  const request = String(send.mock.calls[0][1]?.body);
  expect(JSON.parse(request).tools).toBeUndefined();
  expect(request).toContain('timeout');
  expect(request.includes(secret) || request.includes('DSML') || request.includes('workflow_status')).toBe(false);
  expect(result).toBe('rejected');
});
