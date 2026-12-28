import { expect, it, vi } from 'vitest';
import type { Protocol } from '../../../services/ai/configuration';
import type { ProtocolContext } from '../../../services/ai/protocolParser';
import { observeMemorySse, openResponseStream, type StreamProgress } from '../../../services/ai/streamHandler';

const event = (data: unknown) => 'data: ' + JSON.stringify(data) + '\r\n\r\n';
const delta = (content: string, finish_reason?: string) => event({ choices: [{ delta: { content }, finish_reason }] });

function fixture(protocol: Protocol, input: string) {
  const bytes = new TextEncoder().encode(input);
  const body = new ReadableStream<Uint8Array>({
    start(writer) {
      for (const byte of bytes) writer.enqueue(Uint8Array.of(byte));
      writer.close();
    },
  });
  const response = new Response(body);
  const abort = new AbortController();
  const progress: StreamProgress = { readerEof: false, readError: false };
  const deltas: string[] = [];
  const ctx: ProtocolContext = {
    stage: 'story', protocol, sourceProtocol: protocol, wrapped: false, theater: false, allowOutputLimit: false,
    signal: abort.signal, status: 200, observe: vi.fn(), secrets: [],
    options: { onDelta: text => deltas.push(text), onReasoningDelta: text => deltas.push('思考/' + text) },
  };
  let received = 0;
  async function consume() {
    const stream = openResponseStream(response, ctx, progress, size => { received += size; }, true);
    for await (const frame of stream.events) {
      if (!stream.accept(frame)) break;
    }
    expect(body.locked).toBe(false);
    return stream.finish();
  }
  return { consume, progress, deltas, ctx, abort, response, received: () => received, size: bytes.length };
}

it.each(['openai', 'deepseek'] as const)('%s 跨字节和跨帧思考，结束后保留用量，DONE 后不再交付', async protocol => {
  const input = delta('<thi') + delta('nk>想</think>雨🌧') + delta('停', 'stop')
    + event({ usage: { completion_tokens: 7 } }) + 'data: [DONE]\n\n';
  const f = fixture(protocol, input + delta('迟到'));
  await expect(f.consume()).resolves.toEqual({ text: '雨🌧停', reasoning: '想', usage: { outputTokens: 7 } });
  expect(f.deltas).toEqual(['思考/想', '雨🌧', '停']);
  expect(f.progress).toMatchObject({ terminalEvidence: 'done', readerEof: false, readError: false });
  expect(f.received()).toBe(new TextEncoder().encode(input).length);
  expect(f.ctx.observe).toHaveBeenLastCalledWith({ transport: 'sse', complete: true });
});

it.each(['gemini', 'vertex'] as const)('%s 公开思考分开交付，STOP 后自然 EOF', async protocol => {
  const f = fixture(protocol, event({
    candidates: [{ content: { parts: [{ text: '想', thought: true }, { text: '答' }] }, finishReason: 'STOP' }],
    usageMetadata: { thoughtsTokenCount: 2 },
  }));
  await expect(f.consume()).resolves.toEqual({ text: '答', reasoning: '想', usage: { reasoningTokens: 2 } });
  expect(f.deltas).toEqual(['思考/想', '答']);
  expect(f.progress).toMatchObject({ readerEof: true, terminalEvidence: 'eof' });
  expect(f.received()).toBe(f.size);
});

it('Claude 合并首尾用量，在 message_stop 截止，不交付迟到事件', async () => {
  const f = fixture('anthropic', event({ type: 'message_start', message: { usage: { input_tokens: 4 } } })
    + event({ type: 'content_block_start', content_block: { type: 'text', text: '甲' } })
    + event({ type: 'content_block_delta', delta: { type: 'text_delta', text: '乙' } })
    + event({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } })
    + event({ type: 'message_stop' }) + 'event: error\n\n');
  await expect(f.consume()).resolves.toEqual({ text: '甲乙', reasoning: '', usage: { inputTokens: 4, outputTokens: 2 } });
  expect(f.progress.terminalEvidence).toBe('message_stop');
  expect(f.deltas).toEqual(['甲', '乙']);
});

it.each([
  [delta('未完'), 'stream_interrupted'],
  [delta('未完') + 'data: {', 'invalid_json'],
  [delta('未完', 'stop') + 'event: error\ndata: [DONE]\n\n', 'rejected'],
  [delta('未完') + delta('', 'length'), 'output_limit'],
  [delta('未完') + delta('', 'content_filter'), 'content_filter'],
])('异常终止仍释放读取器并保留中断前片段 %s → %s', async (raw, code) => {
  const f = fixture('openai', raw);
  await expect(f.consume()).rejects.toMatchObject({ code });
  expect(f.deltas).toEqual(['未完']);
  expect(f.progress.directStoryText).toBe('未完');
  expect(f.response.body?.locked).toBe(false);
  expect(f.ctx.observe).not.toHaveBeenCalledWith({ transport: 'sse', complete: true });
});

it('回调内取消后不再交付，释放读取锁', async () => {
  const f = fixture('openai', delta('先') + delta('后', 'stop'));
  f.ctx.options.onDelta = text => { f.deltas.push(text); f.abort.abort(); };
  await expect(f.consume()).rejects.toMatchObject({ code: 'cancelled' });
  expect(f.deltas).toEqual(['先']);
  expect(f.response.body?.locked).toBe(false);
});

it('记忆误收事件流只观察克隆，原响应留给原非流式路径', async () => {
  const raw = delta('内容', 'stop');
  const f = fixture('openai', raw);
  const onRawTextDelta = vi.fn();
  const result = await observeMemorySse(f.response, 'openai', f.ctx.signal, { ...f.ctx.options, onRawTextDelta });
  expect(result).toEqual({ transport: 'sse', complete: true, memorySseFailure: 'unexpected_transport' });
  expect(onRawTextDelta).toHaveBeenCalledWith('内容');
  expect(f.deltas).toEqual([]);
  expect(await f.response.text()).toBe(raw);
});
