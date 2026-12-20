import { expect, it } from 'vitest';
import { readLiteraryResponse } from '../presets/spreset/readLiteraryResponse';
import { newTrace, normalizeUpstream, UpstreamFrames } from '../presets/tavern/upstream';
import { failureDiagnosticSchema, safeFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { feedbackSchema } from '../services/feedback/contract';
import { prepareErrorPayload } from '../services/feedback/report';
import { runtimeLogEvent } from '../ui/game/runtimeLog';

const hidden = 'SYNTH_PRIVATE_MARKER';
const delta = (delta: object, finish_reason: string | null = null) => ({ choices: [{ index: 0, delta, finish_reason }] });
const tools = (...tool_calls: object[]) => delta({ tool_calls });
const stop = delta({}, 'stop');
const end = delta({}, 'tool_calls');
const sse = (frames: object[]) => new Response(': heartbeat\n\n' +
  frames.map(value => 'data: ' + JSON.stringify(value) + '\n\n').join('') + 'data: [DONE]\n\n');

async function receive(frames: object[], buffered = false) {
  const trace = newTrace();
  const response = await normalizeUpstream(sse(frames), 'openai', true, new AbortController().signal,
    trace, buffered ? 'actual_content' : undefined, buffered ? ['content'] : undefined);
  await response.text();
  return trace;
}

it.each([
  ['role', delta({ role: null })],
  ['legacy_call', delta({ function_call: { arguments: hidden } })],
  ['tools_container', delta({ tool_calls: { arguments: hidden } })],
  ['tool_type', tools({ type: hidden })],
  ['index_missing', tools({ function: { arguments: hidden } })],
  ['index_type', tools({ index: '0' })],
  ['index_range', tools({ index: 0.1 })],
  ['index_range', tools({ index: -1 })],
  ['duplicate_index', tools({ index: 0 }, { index: 0 })],
  ['id_shape', tools({ index: 0, id: 1 })],
  ['name_shape', tools({ index: 0, function: { name: [hidden] } })],
  ['arguments_shape', tools({ index: 0, function: { arguments: { hidden } } })],
] as const)('SSE 首个拒绝点 %s 保留原分类、不采样工具数据', async (issue, frame) => {
  const trace = await receive([delta({ reasoning_content: '甲'.repeat(69_276) }), frame, stop]);
  expect(trace.error).toMatchObject({ code: 'invalid_output', details: { fieldPath: 'tavern.upstream.tool' } });
  expect(trace.complete).toBe(false);
  expect(trace.finish).toBeUndefined();
  const diagnostic = safeFailureDiagnostic(trace.error);
  expect(diagnostic).toMatchObject({ phase: 'tool_parse',
    toolParse: { reason: 'wrapper_shape', issue, frame: { eventNumber: 2, choices: 1, afterFinish: false } } });
  expect(diagnostic?.toolParse?.argumentsSample).toBeUndefined();
  expect(JSON.stringify(diagnostic)).not.toContain(hidden);
});

it('仅记录失败项的类型、长度和固定角色分类，经日志和反馈保留，不能注入任意字段', async () => {
  const trace = await receive([delta({ role: 'assistant', content: hidden, reasoning_text: hidden,
    tool_calls: [{ index: 0 }, { index: hidden, id: hidden, function: { name: hidden, arguments: hidden } }] })]);
  const log = runtimeLogEvent(1, 'story', 'failed', trace.error);
  const report = feedbackSchema.parse(prepareErrorPayload([log], [], { content: true, reasoning: true, samples: true })(''));
  if (report.kind !== 'error') throw Error('缺少错误诊断');
  const diagnostic = report.errors[0]?.diagnostic;
  const text = { type: 'string', length: hidden.length };
  expect(diagnostic?.toolParse).toMatchObject({ reason: 'wrapper_shape', issue: 'index_type', frame: {
    eventNumber: 1, role: 'assistant', content: text, reasoning: text, toolCalls: { type: 'array', length: 2 },
    toolPosition: 1, indexType: 'string', hasId: true, hasName: true, arguments: text, hasFinish: false,
  } });
  expect(JSON.stringify([log, report])).not.toContain(hidden);
  const frame = diagnostic?.toolParse?.frame;
  for (const bad of [{ issue: hidden }, { frame: { ...frame, role: hidden } }, { frame: { ...frame, input: hidden } }])
    expect(failureDiagnosticSchema.safeParse({ ...diagnostic, toolParse: { ...diagnostic?.toolParse, ...bad } }).success).toBe(false);
  expect(failureDiagnosticSchema.safeParse({ ...diagnostic, toolParse: { reason: 'wrapper_shape' } }).success).toBe(true);
});

it('延迟拒绝关联首个异常参数帧，仍允许原有的纯文本恢复', async () => {
  const bad = tools({ index: 0, id: hidden, function: { name: 'actual_content', arguments: { hidden } } });
  const trace = await receive([bad, tools({ index: 0, function: { arguments: [hidden] } }), end], true);
  expect(safeFailureDiagnostic(trace.error)).toMatchObject({ finishReason: 'tool_calls', toolParse: {
    issue: 'deferred_shape', frame: { eventNumber: 1, arguments: { type: 'object' }, hasFinish: false },
  } });
  const recovered = await receive([bad, delta({ content: '正常正文' }), stop], true);
  expect(recovered.complete).toBe(true);
  expect(recovered.error).toBeUndefined();
  expect(recovered.matchesDelivery?.('正常正文')).toBe(true);
});

it('结束后追加推理和冲突结束原因可区分，合法跨帧工具分片不受影响', async () => {
  for (const [frame, issue] of [[delta({ reasoning: hidden }), 'post_finish'], [end, 'finish_conflict']] as const) {
    const trace = await receive([stop, frame]);
    expect(safeFailureDiagnostic(trace.error)).toMatchObject({ finishReason: 'stop',
      toolParse: { issue, frame: { eventNumber: 2, afterFinish: true } } });
  }
  const valid = await receive([tools({ index: 0, id: 'test', function: { name: 'actual_content', arguments: '{' } }),
    tools({ index: 0, function: { arguments: '"content":"成功"}' } }), end], true);
  expect(valid.error).toBeUndefined();
  expect(valid.matchesDelivery?.('成功')).toBe(true);
});

it.each([
  ['function', { type: 'function' }, {}],
  ['省略字段', {}, {}],
  ['type 为 null', { type: null }, {}],
  ['type、id、name 均为 null', { type: null, id: null }, { name: null }],
] as const)('OpenAI SSE 后续分片%s保留首帧身份并拼接参数', async (_label, metadata, functionMetadata) => {
  const id = 'call_story', name = 'actual_content';
  const content = '<正文>' + '街灯照着雨后的石阶。'.repeat(360) + '</正文>';
  const args = JSON.stringify({ content });
  const first = args.slice(0, 19), second = args.slice(19, 19 + 3349), last = args.slice(19 + 3349);
  expect(second).toHaveLength(3349);
  expect(last.length).toBeGreaterThan(0);
  const trace = newTrace();
  const response = await normalizeUpstream(sse([
    tools({ index: 0, id, type: 'function', function: { name, arguments: first } }),
    tools({ index: 0, ...metadata, function: { ...functionMetadata, arguments: second } }),
    tools({ index: 0, function: { arguments: last } }),
    end,
  ]), 'openai', true, new AbortController().signal, trace, name, ['content']);
  const wire = await response.text();
  expect(safeFailureDiagnostic(trace.error)).toBeUndefined();
  expect(trace).toMatchObject({ status: 200, complete: true, boundary: 'done', finish: 'tool_calls' });
  expect(trace.deliveryRecovery).toBeUndefined();
  expect(trace.matchesDelivery?.(content)).toBe(true);
  const delivered = wire.split('\n').filter(line => line.startsWith('data: {'))
    .flatMap(line => JSON.parse(line.slice(6)).choices[0].delta.tool_calls ?? []);
  expect(delivered).toEqual([{ index: 0, type: 'function', id, function: { name, arguments: args } }]);
});

it('整包与独立文学会话的角色错误不泄露未知值，整包没有 SSE 序号', async () => {
  for (const streaming of [true, false]) {
    const invalid = { role: hidden, content: 'https://example.invalid/' + hidden };
    const response = streaming ? sse([delta({ reasoning: hidden }), delta(invalid)])
      : Response.json({ choices: [{ message: invalid, finish_reason: 'stop' }] });
    const error = await readLiteraryResponse(response, 'openai', new AbortController().signal, undefined, 'content')
      .catch(error => error);
    const diagnostic = safeFailureDiagnostic(error);
    expect(diagnostic?.toolParse).toMatchObject({ reason: 'wrapper_shape', issue: 'role', frame: { role: 'other' } });
    expect(diagnostic?.toolParse?.frame?.eventNumber).toBe(streaming ? 2 : undefined);
    expect(JSON.stringify(diagnostic)).not.toContain(hidden);
  }
});

it('其他协议的重复工具身份和块顺序拒绝保留既有错误码', () => {
  const part = { functionCall: { id: hidden, name: hidden, args: {} } };
  for (const [protocol, frame, issue] of [
    ['gemini', { candidates: [{ content: { role: 'model', parts: [part, part] } }] }, 'duplicate_id'],
    ['anthropic', { type: 'content_block_stop', index: 0 }, 'block_state'],
  ] as const) {
    const frames = new UpstreamFrames(protocol, newTrace());
    const error = (() => { try { frames.project(frame, true); } catch (e) { return e; } })();
    expect(error).toMatchObject({ code: 'invalid_output', details: { fieldPath: 'tavern.upstream.tool' } });
    const diagnostic = safeFailureDiagnostic(error);
    expect(diagnostic?.toolParse).toMatchObject({ issue, frame: { eventNumber: 1 } });
    expect(JSON.stringify(diagnostic)).not.toContain(hidden);
  }
});
