import { createHash } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { z } from 'zod';
import { operation } from '../assistant/actions';
import { readSession } from '../assistant/session';
import { runTask } from '../assistant/task';
import type { ToolCall } from '../assistant/taskTypes';
import { defineTool, registerTools } from '../assistant/tools';
import { createAssistantModel } from '../assistant/transport';
import { AiClient } from '../services/ai/client';
import { isGeminiCompatible, isOpenAiCompatible, newChannel, type Protocol } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { channelSnapshot } from '../services/ai/snapshot';
import { SaveRepository } from '../services/storage/saveRepository';
import { defaultSettings } from '../ui/settings/model';
import { worldState } from './fixtures/world';

const credential = 'synthetic-action-credential';
const action = { id: 'action-1', name: 'adjust_counter', args: { delta: 3 } };
const answer = '计数器已经改为 23。';
const { name, id } = action;

// V1 提示词定稿原文从 <Identity> 到 </Language>（含标签及全部段间空行）。
// 直接核对 fetch 收到的系统字段，不用运行时资源重新生成基准。
function expectFusheng(protocol: Protocol, raw: string, inGame: boolean) {
  const body = JSON.parse(raw);
  if (isOpenAiCompatible(protocol)) expect(body.messages[0].role).toBe('system');
  const system: string = isOpenAiCompatible(protocol) ? body.messages[0].content
    : isGeminiCompatible(protocol) ? body.systemInstruction.parts[0].text
      : typeof body.system === 'string' ? body.system : body.system[0].text;
  const closing = '</Language>';
  const prefix = system.slice(0, system.indexOf(closing) + closing.length);
  expect(createHash('sha256').update(prefix).digest('hex')).toBe(
    'ce42283d4760384a9ec83fceac4547c5af4241d6966ea9a12911c709ab8e9fac');
  for (const tag of ['Identity', 'Persona', 'Language']) expect(raw.split('<' + tag + '>').length).toBe(2);
  expect(system.includes(inGame ? '当前位于存档内' : '当前位于首页，未选择存档')).toBe(true);
  return body;
}

function sse(...frames: unknown[]) {
  return new Response(frames.map(frame => 'data: ' + JSON.stringify(frame) + '\n\n').join(''),
    { headers: { 'Content-Type': 'text/event-stream' } });
}

// Simulate the provider only. Both tool modes go through the game client.
function response(protocol: Protocol, native: boolean, stream: boolean, call: ToolCall | string, truncated = false) {
  const tool = native && typeof call !== 'string';
  const text = typeof call === 'string' ? call : JSON.stringify({ kind: 'calls', calls: [call] });
  if (isOpenAiCompatible(protocol)) {
    const stop = truncated ? 'length' : tool ? 'tool_calls' : 'stop';
    const message = tool ? { tool_calls: [{ index: 0, type: 'function', id: call.id,
      function: { name: call.name, arguments: JSON.stringify(call.args) } }] }
      : { content: text };
    return stream ? sse({ choices: [{ delta: message }] }, { choices: [{ delta: {}, finish_reason: stop }] })
      : Response.json({ choices: [{ message, finish_reason: stop }] });
  }
  if (isGeminiCompatible(protocol)) {
    const parts = [tool ? { functionCall: call } : { text }];
    const frame = { candidates: [{ content: { role: 'model', parts }, finishReason: truncated ? 'MAX_TOKENS' : 'STOP' }] };
    return stream ? sse(frame) : Response.json(frame);
  }
  const stop = truncated ? 'max_tokens' : tool ? 'tool_use' : 'end_turn';
  const block = tool ? { type: 'tool_use', id: call.id, name: call.name, input: call.args } : { type: 'text', text };
  return stream ? sse({ type: 'content_block_start', index: 0, content_block: block },
    { type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: stop } }, { type: 'message_stop' })
    : Response.json({ content: [block], stop_reason: stop });
}

function client(protocol: Protocol, stream: boolean) {
  const channel = newChannel(protocol);
  channel.generationRoute = 'direct';
  if (protocol === 'vertex') channel.vertex = { auth: 'oauth', location: 'global', projectId: 'fixture' };
  const storage = { getItem: () => credential, setItem: vi.fn(), removeItem: vi.fn() };
  const snapshot = channelSnapshot(channel, new CredentialVault(storage, storage), 'offline-action', 'assistant');
  const send = vi.fn<typeof fetch>();
  const model = createAssistantModel(snapshot, { stream, timeoutSeconds: 30 }, new AiClient(send));
  return { send, model };
}

function setup(protocol: Protocol, native: boolean, stream: boolean) {
  const { send, model } = client(protocol, stream);
  let count = 20;
  const adjust = vi.fn((delta: number) => count += delta);
  const tool = defineTool({ id: name, domain: 'fixture', description: '调整测试计数器', kind: 'action', sources: ['fixture'] },
    z.object({ delta: z.int() }), async ({ delta }) => {
      const after = adjust(delta);
      return {
        ...operation('调整已执行', 'applied', [{ path: '/counter', before: after - delta, after }], '本地回执 ' + after, ['/counter']),
        data: { after, note: credential } };
    });
  const run = () => runTask({
    model, tools: registerTools([tool]), native, inGame: true, previous: [], question: '把测试计数器加三', label: '离线测试',
    signal: new AbortController().signal, secrets: [credential], update: vi.fn(),
  });
  return { send, adjust, run };
}

describe.each(['openai', 'deepseek', 'gemini', 'vertex', 'anthropic'] as const)('助手操作 · %s', protocol => {
  it('首页无存档时，浮生三层定稿原样出站', async () => {
    const { send, model } = client(protocol, false);
    const reply = '我是浮生。';
    send.mockResolvedValueOnce(response(protocol, false, false, reply));
    const turn = await runTask({
      model, tools: registerTools([]), native: false, inGame: false, previous: [], question: '你是谁？',
      label: '离线测试', signal: new AbortController().signal, secrets: [credential], update: vi.fn(),
    });
    expect(turn).toMatchObject({ status: 'done', answer: reply, requests: 1 });
    expect(send).toHaveBeenCalledTimes(1);
    expectFusheng(protocol, String(send.mock.calls[0][1]?.body), false);
  });

  describe.each([true, false])('native=%s', native => {
    it.each([true, false])('从出站工具定义到执行一次和回执续轮，stream=%s', async stream => {
      const { send, adjust, run } = setup(protocol, native, stream);
      send.mockResolvedValueOnce(response(protocol, native, stream, action))
        .mockResolvedValueOnce(response(protocol, native, stream, answer));
      const turn = await run();
      expect(turn).toMatchObject({ status: 'done', answer, requests: 2,
        receipts: [{ tool: name, evidence: { excerpt: '本地回执 23', references: ['/counter'] } }] });
      expect(adjust).toHaveBeenCalledExactlyOnceWith(3);
      expect(send).toHaveBeenCalledTimes(2);
      const [initial, next] = send.mock.calls.map(([, init]) => {
        expect(init?.method).toBe('POST');
        expect(init?.body).not.toContain(credential);
        return expectFusheng(protocol, String(init?.body), true);
      });
      expect(JSON.stringify(initial)).toContain(name);
      const last = (next.contents ?? next.messages).at(-1);
      let result: string;
      if (!native) {
        expect(initial.tools).toBeUndefined();
        const message = JSON.parse(last.parts?.[0].text ?? last.content);
        expect(message).toMatchObject({ kind: 'tool_results', results: [{ id, name }] });
        result = message.results[0].content;
      } else if (isOpenAiCompatible(protocol)) {
        expect(initial.tools[0].function.name).toBe(name);
        expect(last).toMatchObject({ role: 'tool', tool_call_id: id });
        result = last.content;
      } else if (isGeminiCompatible(protocol)) {
        expect(initial.tools[0].functionDeclarations[0].name).toBe(name);
        expect(last.parts[0].functionResponse).toMatchObject({ id, name });
        result = last.parts[0].functionResponse.response.output;
      } else {
        expect(initial.tools[0].name).toBe(name);
        expect(last.content[0]).toMatchObject({ type: 'tool_result', tool_use_id: id });
        result = last.content[0].content;
      }
      const recorded = turn.receipts[0].evidence.operation;
      expect(recorded).toMatchObject({ status: 'applied', changes: [{ path: '/counter', before: 20, after: 23 }] });
      expect(JSON.parse(result)).toMatchObject({
        ref: turn.receipts[0].ref, layer: 'operation', operation: recorded, excerpt: '本地回执 23', data: { after: 23 },
      });
      expect(JSON.stringify(turn)).not.toContain(credential);
    });

    it('按玩家委托修改正式存档，供应商更换工具调用 ID 后仍只增加一次人民币现金', async () => {
      const { send, model } = client(protocol, false);
      const repository = await SaveRepository.open('assistant-protocol', new IDBFactory());
      onTestFinished(() => repository.close());
      const state = worldState();
      await repository.create(state);
      const { instance } = await repository.loadGame(state.saveId);
      const scope = { saveId: state.saveId, createdAt: state.createdAt, instance };
      const question = '请给我增加 500.25 元人民币现金';
      const actions = { onVariablesSaved: vi.fn(), saveSettings: vi.fn() };
      const session = readSession({ scope, repository, settings: defaultSettings, actions }, [], question, [credential]);
      const path = '/economy/balances/CNY/cash';
      const call = { id, name: 'variables_edit', args: { changes: [{ path, op: 'add', unit: 'major', value: '500.25' }] } };
      const reply = '人民币现金已变更为 600.25 元。';
      send.mockResolvedValueOnce(response(protocol, native, false, call))
        .mockResolvedValueOnce(response(protocol, native, false, { ...call, id: 'action-2' }))
        .mockResolvedValueOnce(response(protocol, native, false, reply));
      const turn = await runTask({
        ...session, model, native, inGame: true, previous: [], question, label: '离线测试',
        signal: new AbortController().signal, secrets: [credential], update: vi.fn(),
      });
      expect(turn).toMatchObject({ status: 'done', answer: reply, requests: 3 });
      const change = { status: 'applied', changes: [{ path, before: 10000, after: 60025 }] };
      expect(turn.receipts.map(receipt => receipt.evidence.operation)).toMatchObject([change, { ...change, replayed: true }]);
      expect(actions.onVariablesSaved).toHaveBeenCalledTimes(1);
      expect((await repository.load(state.saveId)).economy.balances).toMatchObject({
        CNY: { cash: 60025, onlineBalance: 20000 },
      });
      expect(send).toHaveBeenCalledTimes(3);
      for (const [, init] of send.mock.calls) {
        expect(init?.body).toContain('variables_edit');
        expect(init?.body).not.toContain(credential);
      }
    });

    it.each([true, false])('供应商报告截断时，即便参数外观合法也不执行操作或重发请求，stream=%s', async stream => {
      const { send, adjust, run } = setup(protocol, native, stream);
      send.mockResolvedValueOnce(response(protocol, native, stream, action, true));
      expect(await run()).toMatchObject({ status: 'failed', receipts: [] });
      expect(adjust).not.toHaveBeenCalled();
      expect(send).toHaveBeenCalledTimes(1);
    });
  });
});
