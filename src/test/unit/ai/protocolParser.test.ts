import { expect, it, vi } from 'vitest';
import { ToolProtocolError } from '../../../assistant/toolEnvelope';
import { AiClient } from '../../../services/ai/client';
import { newChannel, type Protocol } from '../../../services/ai/configuration';
import { CredentialVault } from '../../../services/ai/credentials';
import { checkAssistantReply, createStreamParser, parseAssistantCalls, parseJsonResponse,
  type ProtocolContext, type ProtocolProgress } from '../../../services/ai/protocolParser';
import { channelSnapshot } from '../../../services/ai/snapshot';

function context(protocol: Protocol): ProtocolContext {
  return {
    protocol, sourceProtocol: protocol, stage: 'story', wrapped: false, theater: false, allowOutputLimit: false,
    options: {}, signal: new AbortController().signal, secrets: [], status: 200, observe: vi.fn(),
  };
}

const openai = {
  choices: [{ message: { content: '回答', reasoning_content: '思考' }, finish_reason: 'stop' }],
  usage: { completion_tokens: 5 },
};
const gemini = {
  candidates: [{ content: { parts: [{ thought: true, text: '思考' }, { text: '回答' }] }, finishReason: 'STOP' }],
  usageMetadata: { candidatesTokenCount: 5 },
};
const claude = {
  content: [{ type: 'thinking', thinking: '思考' }, { type: 'text', text: '回答' }],
  stop_reason: 'end_turn', usage: { output_tokens: 5 },
};

it.each([
  ['openai', openai], ['deepseek', openai], ['gemini', gemini], ['vertex', gemini], ['anthropic', claude],
] as const)('%s 整包回退先观察原文，再按公开思考、正文顺序交付一次', (protocol, data) => {
  const ctx = context(protocol);
  const order: string[] = [];
  ctx.options = {
    onRawTextDelta: text => order.push('raw:' + text),
    onNativeReasoningDelta: text => order.push('native:' + text),
    onActivity: kind => order.push(kind),
    onReasoningDelta: text => order.push(text),
    onDelta: text => order.push(text),
  };
  const progress: ProtocolProgress = {};
  expect(parseJsonResponse(data, ctx, progress, true)).toEqual({
    text: '回答', reasoning: '思考', usage: { outputTokens: 5 },
  });
  expect(progress.usage).toEqual({ outputTokens: 5 });
  expect(ctx.observe).toHaveBeenCalledWith(expect.objectContaining({ complete: true, httpStatus: 200 }));
  expect(order).toEqual(['raw:回答', 'native:思考', 'reasoning', '思考', 'content', '回答']);
});

it.each([false, true])('Qwen 使用 OpenAI 兼容地址和模型名，保持 think 分离，stream=%s', async stream => {
  const store = { getItem: () => 'fixture', setItem() {}, removeItem() {} };
  const channel = newChannel('openai');
  channel.baseUrl = 'https://qwen.invalid/v1';
  channel.generationRoute = 'direct';
  const snapshot = channelSnapshot(channel, new CredentialVault(store, store), 'qwen3-test');
  const content = '<think>思考</think>回答';
  const send = vi.fn<typeof fetch>().mockResolvedValue(stream
    ? new Response('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\ndata: [DONE]')
    : Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
  const client = new AiClient(send);
  const result = await client.generate(snapshot, [{ role: 'user', content: '你好' }], { stream });
  expect(result).toMatchObject({ text: '回答', nativeReasoning: '思考', protocol: 'openai', model: 'qwen3-test' });
  expect(send).toHaveBeenCalledOnce();
  const [url, init] = send.mock.calls[0];
  expect(url).toBe('https://qwen.invalid/v1/chat/completions');
  expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'qwen3-test', stream });
});

it('原生工具在终止判断前捕获，文本和 DSML 信封独立解析，原生回显不重复生成调用', () => {
  const ctx = context('openai');
  ctx.stage = 'assistant';
  let captured = false;
  ctx.assistantTools = {
    prepare: vi.fn(), capture: (_, streaming) => (captured = streaming), get hasCalls() { return captured; },
  };
  const frame = { choices: [{ delta: { tool_calls: [{ index: 0 }] }, finish_reason: 'tool_calls' }] };
  const tail = vi.fn();
  const parser = createStreamParser(ctx, {}, tail);
  expect(parser.parse({ event: '', data: JSON.stringify(frame) })).toMatchObject({ terminal: true, delta: '' });
  expect(tail).toHaveBeenCalledOnce();
  const calls = [{ id: 'a', name: 'query', args: {} }];
  const text = JSON.stringify({ kind: 'calls', calls });
  checkAssistantReply({ calls, text }, text, () => false);
  expect(parseAssistantCalls({ calls, text }, true)).toEqual({ calls, structured: true, recovered: false });
  expect(parseAssistantCalls({ text }, false)).toEqual({ calls, structured: false, recovered: false });
  const dsml = '<｜DSML｜calls><｜DSML｜invoke name="query"/></｜DSML｜calls>';
  expect(parseAssistantCalls({ text: dsml }, false)).toMatchObject({
    calls: [{ name: 'query', args: {} }], structured: false, recovered: true,
  });
  expect(() => parseAssistantCalls({ text: dsml.slice(0, -12) }, false)).toThrow(ToolProtocolError);
  expect(() => parseAssistantCalls({ text: '说明', toolFinish: true }, true)).toThrow(
    expect.objectContaining({ correctable: false }));
  expect(() => checkAssistantReply({ text: '', calls: [...calls, ...calls] }, '', () => true)).toThrow(ToolProtocolError);
  expect(() => checkAssistantReply({ text: '', calls, outputLimited: true }, '', () => true))
    .toThrow(expect.objectContaining({ code: 'output_limit' }));
});

it('创角仅有思考耗尽预算和普通限长分别保留诊断，拒绝内容不进入正文', () => {
  const ctx = context('openai');
  const data = { choices: [{ message: { reasoning_content: '思考' }, finish_reason: 'length' }] };
  expect(() => parseJsonResponse(data, ctx, {}, false)).toThrow(expect.objectContaining({ code: 'output_limit' }));
  ctx.options.creationCompletion = true;
  expect(() => parseJsonResponse(data, ctx, {}, false)).toThrow(expect.objectContaining({
    code: 'output_limit', details: { fieldPath: 'creation.reasoning_output_limit' },
  }));
  expect(() => parseJsonResponse({ promptFeedback: { blockReason: 'SAFETY' } }, context('gemini'), {}, false))
    .toThrow(expect.objectContaining({ code: 'content_filter' }));
});

it('原版正文拒绝结束后的追加和残留工具，包装层保留未处理工具诊断', () => {
  const ctx = context('openai');
  const parser = createStreamParser(ctx, {}, vi.fn());
  parser.parse({ event: '', data: '{"choices":[{"finish_reason":"stop"}]}' });
  const tool = { event: '', data: '{"choices":[{"delta":{"tool_calls":[{}]}}]}' };
  expect(() => parser.parse(tool)).toThrow(expect.objectContaining({ code: 'invalid_output' }));
  expect(() => createStreamParser(ctx, {}, vi.fn()).parse(tool)).toThrow(expect.objectContaining({ code: 'unsupported' }));
  const progress: ProtocolProgress = {};
  createStreamParser({ ...ctx, wrapped: true }, progress, vi.fn()).parse(tool);
  expect(progress.unhandledTool).toBe(true);
});
