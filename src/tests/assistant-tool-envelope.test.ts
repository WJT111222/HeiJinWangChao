import { expect, it, vi } from 'vitest';
import { streamingText, textCalls, ToolProtocolError } from '../assistant/toolEnvelope';
import { z } from 'zod';
import { runTask, type AssistantTask } from '../assistant/task';
import { defineTool, registerTools } from '../assistant/tools';
import type { Turn } from '../assistant/chatTypes';

const request = '<｜DSML｜calls>\n<｜DSML｜invoke name="diagnostics_get">\n<｜DSML｜parameter name="offset" string="false">0</｜DSML｜parameter>\n</｜DSML｜invoke>\n<｜DSML｜invoke name="workflow_status">\n</｜DSML｜invoke>\n</｜DSML｜calls>';
const answer = '上次生成未通过时间检查 [K1]，待恢复 [K2]。';
const read = { domain: 'fixture', description: '本地诊断', kind: 'read', sources: ['fixture'] } as const;
const diagnostic = vi.fn(async () => ({ evidence: { kind: 'live' as const, title: '原因', excerpt: 'time_data', references: [] } }));
const workflow = vi.fn(async () => ({ evidence: { kind: 'live' as const, title: '流程', excerpt: 'pending', references: [] } }));
const tools = registerTools([
  defineTool({ ...read, id: 'diagnostics_get' }, z.object({ offset: z.number() }), diagnostic),
  defineTool({ ...read, id: 'workflow_status' }, z.object({}), workflow),
]);
function setup(): Omit<AssistantTask, 'model'> {
  return { question: '上次生成为什么失败？', native: true, tools, secrets: [], label: 'mock',
    inGame: true, previous: [], signal: new AbortController().signal, update: vi.fn() };
}
it.each([[true, true], [true, false], [false, true], [false, false]])('原始双工具信封 · native=%s stream=%s', async (native, stream) => {
  diagnostic.mockClear();
  workflow.mockClear();
  const frames: Turn[] = [];
  let attempts = 0;
  const turn = await runTask({ ...setup(), native, update: frame => frames.push(frame), model: async input => {
    if (++attempts === 1) {
      if (stream) for (const c of request) input.onDelta(c);
      return { text: request, usage: { totalTokens: 35 } };
    }
    const payload = JSON.stringify(input.messages.at(-1));
    expect(payload).toContain('time_data');
    expect(payload).toContain('pending');
    expect(payload).not.toContain('DSML');
    return { text: answer, usage: { totalTokens: 18 } };
  } });
  expect(turn).toMatchObject({ status: 'done', answer, requests: 2, usage: { totalTokens: 53 } });
  expect(turn.receipts.map(r => r.tool)).toEqual(['diagnostics_get', 'workflow_status']);
  expect(diagnostic).toHaveBeenCalledExactlyOnceWith({ offset: 0 }, expect.any(AbortSignal));
  expect(workflow).toHaveBeenCalledOnce();
  expect(frames.some(frame => frame.answer.includes('<'))).toBe(false);
});

const wrap = (body: string) => '<|DSML|calls><|DSML|invoke name="query">' + body + '</|DSML|invoke></|DSML|calls>';
const param = (name: string, text: string, string = false) =>
  `<|DSML|parameter string='${string}' name='${name}'>${text}</|DSML|parameter>`;
const scoped = wrap(param('query', ' Ａ｜Ｂ &lt; &quot;&#x4E2D;&quot; &amp;lt; ', true) +
  param('bool', 'false') + param('count', '-1.2e2') + param('empty', 'null') + param('array', '[1,"x",true,null]') +
  param('object', '{"inner":{"text":"a\\nb\\""}}'));
const hermes = '<tool_call>{"name":"diagnostics_get","arguments":{"offset":0}}</tool_call>';
it('全半角只用于标记，支持 DSML 三种根、直接 JSON 参数、单引号、换序属性和自闭合无参调用', () => {
  for (const root of ['calls', 'function_calls', 'tool_calls']) for (const bar of ['|', '｜']) {
    const text = scoped.replaceAll('calls>', root + '>').replaceAll('|DSML|', bar + 'DSML' + bar);
    expect(textCalls(text)).toEqual([{ id: 'call_0', name: 'query', args: {
      query: ' Ａ｜Ｂ < "中" &lt; ', bool: false, count: -120, empty: null, array: [1, 'x', true, null],
      object: { inner: { text: 'a\nb"' } },
    } }]);
  }
  expect(textCalls(wrap(' {"query":"a\\tb"} '))?.[0].args).toEqual({ query: 'a\tb' });
  expect(textCalls('<｜DSML｜tool_calls> <｜DSML｜invoke name="workflow_status" /> </｜DSML｜tool_calls>'))
    .toMatchObject([{ name: 'workflow_status', args: {} }]);
  expect(textCalls(hermes + '\n' + hermes)?.map(call => call.id)).toEqual(['call_0', 'call_1']);
});

it('全部分片边界都不展示信封，普通括号和自然语言在排除工具前缀后恢复流式', () => {
  for (const text of [request, scoped, hermes, '  \n' + request, '我来查一下。\n' + request]) {
    for (let i = 1; i < text.length; i++) {
      const visible = streamingText();
      const first = text.slice(0, i);
      if (visible(first)) expect(first).not.toContain('<');
      expect(visible(text.slice(i))).toBe(false);
    }
  }
  const visible = streamingText();
  expect(visible('上次')).toBe(true);
  expect(visible('生成')).toBe(true);
  expect(visible('<')).toBe(false);
  expect(visible('br>')).toBe(true);
  expect(visible(' [K1]')).toBe(true);
});

it('Markdown、引用、普通 JSON 与代码示例永不产生调用或额外纠正请求', async () => {
  for (const text of ['```xml\n' + request + '\n```', '说明：`' + hermes + '`', '    ' + hermes,
    '“' + request + '”', '『' + hermes + '』', request.split('\n').map(s => '> ' + s).join('\n'),
    '{"name":"赵念","age":25}', '{"calls":3}', '这里的 <input> 按钮有问题', '示例：\n~~~xml\n' + request + '\n~~~']) {
    const result = await runTask({ ...setup(), model: vi.fn().mockResolvedValueOnce({ text }).mockResolvedValue({ text: answer }) });
    expect(result, text).toMatchObject({ status: 'done', requests: 1, answer: text, receipts: [] });
  }
});

it('非法结构不回收局部调用、不覆盖同名参数，拒绝外部实体和过深或过大的参数', () => {
  for (const text of [request.slice(0, -1), request + '备注', '先看一下。' + request, '检查\n' + request, request + request,
    '<|DSML|calls></|DSML|calls>', '<｜DSML｜invoke name="workflow_status"/>',
    '<｜tool▁calls▁begin｜>missing', '<tool_call><function=x></function></tool_call>',
    '<!DOCTYPE name SYSTEM "file:///private">\n' + request,
    wrap(param('q', '&secret;', true)), wrap(param('q', '<!ENTITY x "test">', true)),
    wrap(param('a', '1') + param('a', '2')), wrap(param('q', '{"x":true,"\\u0078":1}')),
    wrap(param('q', '1e999')), wrap(param('q', 'NaN')), wrap(param('q', '"true"')), wrap(param('q', 'undefined')),
    wrap(param('q', '['.repeat(33) + ']'.repeat(33))), wrap(param('q', '长'.repeat(131072), true)),
    wrap('{"__proto__":{"data":1}}'), hermes.repeat(129), hermes + '后续', hermes.replace('offset', 'a":1,"a'),
    '{"kind":"calls","calls":[{"id":"a","name":"a","args":{}},{"id":"a","name":"b","args":{}}]}',
    '说明<br>' + request, '{"kind":"calls', '{"arguments":{},"name":"workflow_status"}',
    '[{"name":"workflow_status","arguments":{}}]', '{"type":"tool_use","name":"workflow_status","input":{}}',
    '{"tool_calls":[{"function":{"name":"workflow_status"}}]}'])
    expect(() => textCalls(text), text.slice(0, 40)).toThrow(ToolProtocolError);
});

it.each([true, false])('每任务一次纠正，用量按次累加，不携带上轮异常内容，native=%s', async native => {
  const failures = vi.fn();
  const bad = wrap(param('q', '私人参数', true));
  let count = 0;
  const turn = await runTask({ ...setup(), native, onFailure: failures, model: async input => {
    expect(JSON.stringify(input.messages)).not.toMatch(/私人参数|DSML/);
    expect(Boolean(input.tools.length)).toBe(native);
    const text = ++count === 2 ? request : bad;
    input.onDelta(text);
    return { text, usage: { totalTokens: 10, outputTokens: 4 } };
  } });
  expect(turn).toMatchObject({ status: 'failed', answer: '', requests: 3, usage: { totalTokens: 30, outputTokens: 12 } });
  expect(turn.receipts).toHaveLength(2);
  expect(turn.error).toContain('工具');
  expect(JSON.stringify(turn)).not.toContain('私人参数');
  expect(failures).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'tool_protocol' }));
});

it('明确截断或断流不能拿局部调用执行，混合正文不诱导下一次纠正执行', async () => {
  for (const reply of [{ text: request, outputLimited: true }, { text: '先查一下\n' + request }]) {
    const frames: Turn[] = [];
    const turn = await runTask({ ...setup(), update: t => frames.push(t), model: async ({ onDelta }) => {
      onDelta(reply.text);
      return reply;
    } });
    expect(turn).toMatchObject({ status: 'failed', requests: 1, receipts: [], answer: '' });
    expect(JSON.stringify(frames)).not.toContain('DSML');
  }
});
