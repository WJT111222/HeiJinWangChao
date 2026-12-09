import { expect, it, vi } from 'vitest';
import { AiClient } from '../services/ai/client';
import { newChannel, type Protocol } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { failureDiagnosticSummary, readFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { channelSnapshot } from '../services/ai/snapshot';
import { memoryClaudePrivateFrames, memoryClaudeStop, memoryClaudeText, memoryClaudeThinking,
  memorySseFrame, memorySseMarkers as markers, memorySseText as text, memorySseThought as thought } from './fixtures/memorySse';

async function request(protocol: Protocol, response: Response, observeDiagnostics = true) {
  const storage = { getItem: () => markers.key, setItem() {}, removeItem() {} };
  const channel = { ...newChannel(protocol), baseUrl: 'https://memory.mock.invalid/v1', defaultModel: 'fixture' };
  const snapshot = channelSnapshot(channel, new CredentialVault(storage, storage), undefined, 'memory');
  const send = vi.fn<typeof fetch>().mockResolvedValue(response);
  const onRawTextDelta = vi.fn(), onNativeReasoningDelta = vi.fn(), onResponseDiagnostics = vi.fn();
  const onRawResponse = vi.fn(), onDelta = vi.fn();
  const clone = vi.spyOn(response, 'clone');
  const outcome = await new AiClient(send).generate(snapshot, [{ role: 'user', content: '合成输入' }], {
    singleTransport: true, recordInspection: false, onRawTextDelta, onNativeReasoningDelta, onRawResponse, onDelta,
    ...(observeDiagnostics ? { onResponseDiagnostics } : {}),
  }).then(value => ({ value }), (error: unknown) => ({ error }));
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][1]?.method).toBe('POST');
  expect(clone).toHaveBeenCalledTimes(observeDiagnostics && response.headers.get('content-type') === 'text/event-stream' ? 1 : 0);
  return { outcome, onRawTextDelta, onNativeReasoningDelta, onResponseDiagnostics, onRawResponse, onDelta };
}

const sse = (body: string, mime = 'text/event-stream') => new Response(body, { headers: { 'content-type': mime } });
const gemini = memorySseFrame({ candidates: [{ content: { parts: [
  { thought: true, text: thought, thoughtSignature: markers.gemini },
  { text, thoughtSignature: markers.gemini },
] }, finishReason: 'STOP' }], nested: { cookie: markers.cookie } });
const openai = memorySseFrame({ choices: [{ delta: {
  content: text, reasoning_content: thought, encrypted_reasoning: markers.other,
  nested: [{ api_key: markers.key, authorization: markers.authorization, cookie: markers.cookie, privateContext: markers.context }],
}, finish_reason: 'stop' }] });
const truncated = 'data: {"type":"content_block_delta","delta":{"type":"signature_delta","signature":"' + markers.signatureDelta;
const cases = [
  { name: 'Claude 开头签名和完整结束', protocol: 'anthropic', body: memoryClaudeThinking + memoryClaudeText + memoryClaudeStop },
  { name: 'Claude 中间签名和多帧嵌套字段', protocol: 'anthropic', body: memoryClaudeText + memoryClaudeThinking + memoryClaudePrivateFrames + memoryClaudeStop },
  { name: 'Claude 尾部的签名增量和加密数据', protocol: 'anthropic', body: memoryClaudeText + memoryClaudePrivateFrames + memoryClaudeThinking + memoryClaudeStop },
  { name: 'Claude 缺失结束事件', protocol: 'anthropic', body: memoryClaudeThinking + memoryClaudeText + memoryClaudePrivateFrames, reason: 'stream_interrupted' },
  { name: 'Claude 截断签名字段', protocol: 'anthropic', body: memoryClaudeThinking + memoryClaudeText + truncated, reason: 'invalid_json' },
  { name: 'Claude 单独的签名增量和隐藏块', protocol: 'anthropic', body: memoryClaudePrivateFrames + memoryClaudeStop, publicText: false },
  { name: 'Gemini 的两种 thoughtSignature', protocol: 'gemini', body: gemini },
  { name: 'OpenAI 的隐藏推理、嵌套凭证与上下文', protocol: 'openai', body: openai },
  { name: 'DeepSeek 的隐藏推理', protocol: 'deepseek', body: openai },
] as const;

it.each(cases)('$name 只保留安全元数据及公开观察', async fixture => {
  const { body, protocol } = fixture;
  const reason = 'reason' in fixture ? fixture.reason : 'unexpected_transport';
  const publicText = !('publicText' in fixture);
  const { outcome, onRawTextDelta, onNativeReasoningDelta, onResponseDiagnostics, onRawResponse, onDelta } =
    await request(protocol, sse(body));
  expect(outcome).toMatchObject({ error: { code: 'invalid_json' } });
  expect(onRawTextDelta.mock.calls).toEqual(publicText ? [[text]] : []);
  expect(onNativeReasoningDelta.mock.calls).toEqual(publicText ? [[thought]] : []);
  expect(onRawResponse).not.toHaveBeenCalled();
  expect(onDelta).not.toHaveBeenCalled();
  expect(onResponseDiagnostics.mock.calls.at(-1)).toEqual([{
    transport: 'sse', complete: reason === 'unexpected_transport', memorySseFailure: reason,
  }]);
  const diagnostic = 'error' in outcome ? readFailureDiagnostic(outcome.error)! : undefined;
  expect(diagnostic).toMatchObject({ httpStatus: 200, bytes: new TextEncoder().encode(body).byteLength, complete: reason === 'unexpected_transport' });
  expect(diagnostic?.upstreamError?.sample).toBeUndefined();
  expect(failureDiagnosticSummary(diagnostic!)).not.toContain('错误正文片段');
  const published = JSON.stringify([onRawTextDelta.mock.calls, onNativeReasoningDelta.mock.calls, diagnostic]);
  for (const value of Object.values(markers)) expect(published).not.toContain(value);
});

it.each([
  ['误标 text/plain', 'text/plain', true, memoryClaudeThinking + memoryClaudeStop],
  ['未注册 SSE 诊断回调', 'text/event-stream', false, memoryClaudeThinking + memoryClaudeStop],
  ['不完整 JSON', 'application/json', true, '{"signature":"' + markers.signature],
  ['不明正文', 'text/plain', true, markers.context],
] as const)('%s 时忽略无法确认的样本', async (_name, mime, observe, body) => {
  const { outcome, onRawTextDelta, onNativeReasoningDelta } = await request('anthropic', sse(body, mime), observe);
  expect(outcome).toMatchObject({ error: { code: 'invalid_json' } });
  expect(onRawTextDelta).not.toHaveBeenCalled();
  expect(onNativeReasoningDelta).not.toHaveBeenCalled();
  const diagnostic = 'error' in outcome ? readFailureDiagnostic(outcome.error) : undefined;
  expect(diagnostic?.upstreamError).toBeUndefined();
});

it.each([
  { label: '非 JSON 错误事件', frame: 'event: error\ndata: ' + markers.context + '\n\n', upstreamClass: 'unknown' },
  { label: '结构化错误事件', frame: 'event: error\n' + memorySseFrame({ error: {
    type: 'rate_limit_error', code: markers.authorization, message: markers.context, cookie: markers.cookie,
  } }), upstreamClass: 'rate_limit', upstreamCode: 'rate_limit_error' },
  { label: 'HTTP 200 SSE 错误对象', frame: memorySseFrame({ error: { message: 'context length ' + markers.context } }),
    upstreamClass: 'invalid_parameter' },
])('$label 保留分类与状态', async ({ frame, upstreamClass, upstreamCode }) => {
  const { outcome, onResponseDiagnostics } = await request('anthropic', sse(memoryClaudeText + frame));
  expect(outcome).toMatchObject({ error: { code: 'invalid_json' } });
  expect(onResponseDiagnostics.mock.calls.at(-1)).toEqual([{ transport: 'sse', complete: false, memorySseFailure: 'rejected' }]);
  const diagnostic = 'error' in outcome ? readFailureDiagnostic(outcome.error) : undefined;
  expect(diagnostic).toMatchObject({ httpStatus: 200, httpError: false, errorInBody: true, upstreamClass, complete: false });
  expect(diagnostic?.upstreamCode).toBe(upstreamCode);
  expect(diagnostic?.upstreamError).toBeUndefined();
  expect(failureDiagnosticSummary(diagnostic!)).toContain('HTTP 成功响应里带有错误对象');
});

it.each(['application/json', 'text/event-stream'])('合法 JSON 错误信息保持原样，声明 %s', async mime => {
  const error = { type: 'rate_limit_error', code: 'rate_limit_exceeded', message: '公开的限流说明' };
  const { outcome } = await request('anthropic', sse(JSON.stringify({ error }), mime));
  expect(outcome).toMatchObject({ error: { code: 'rejected' } });
  const diagnostic = 'error' in outcome ? readFailureDiagnostic(outcome.error) : undefined;
  expect(diagnostic).toMatchObject({ upstreamClass: 'rate_limit', httpStatus: 200, httpError: false, errorInBody: true, upstreamError: error });
});
