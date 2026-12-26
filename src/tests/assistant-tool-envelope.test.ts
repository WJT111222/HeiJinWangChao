import { IDBFactory } from 'fake-indexeddb';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createThreads } from '../assistant/threads';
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

const delimiters = ['｜', '|', '｜｜', '||'];
const fullSample = `<｜｜DSML｜｜calls>
<｜｜DSML｜｜invoke name="diagnostics_get">
<｜｜DSML｜｜parameter name="offset" string="false">0</｜｜DSML｜｜parameter>
</｜｜DSML｜｜invoke>
<｜｜DSML｜｜invoke name="workflow_status">
</｜｜DSML｜｜invoke>
</｜｜DSML｜｜calls>`;
const jsonSample = '{"kind":"calls","calls":[{"id":"c1","name":"diagnostics_get","args":{"offset":0}},{"id":"c2","name":"workflow_status","args":{}}]}';
const before = '我来查一下。';
const mixed = before + '\n' + jsonSample;
const rawCalls = [
  jsonSample, jsonSample.replace('kind', '\\u006bind'), '{"tool_calls":[{"id":"c","type":"function","function":{"name":"workflow_status","arguments":"{}"}}]}',
  '{"function_call":{"name":"workflow_status","arguments":"{}"}}',
  '{"type":"tool_use","id":"a","name":"diagnostics_get","input":{"offset":0}}',
  '{"tool_use":{"name":"workflow_status","input":{}}}',
  '{"id":"c","type":"function","function":{"name":"workflow_status","arguments":"{}"}}',
  '{"arguments":{"offset":0},"name":"diagnostics_get"}',
  '[{"name":"diagnostics_get","arguments":{"offset":0}},{"name":"workflow_status","arguments":{}}]',
];

it.each(delimiters)('三种根、自闭合调用、复杂值、双查询均保持同一分隔符 %s', bar => {
  const expected = textCalls(request);
  const player = '  甲｜｜乙 || Ｃ Ａ |DSML| ＜｜｜DSML｜｜＞  ';
  for (const root of ['calls', 'function_calls', 'tool_calls']) {
    const syntax = (s: string) => s.replaceAll('calls>', root + '>').replaceAll('｜｜DSML｜｜', bar + 'DSML' + bar);
    const sample = syntax(fullSample);
    expect(textCalls(sample)).toEqual(expected);
    expect(textCalls(sample.replace(/name="workflow_status">[\s\S]*?invoke>/, 'name="workflow_status" />'))).toEqual(expected);
    const complex = scoped.replaceAll('calls>', root + '>').replaceAll('|DSML|', bar + 'DSML' + bar);
    expect(textCalls(complex)).toEqual(textCalls(scoped));
    expect(textCalls(complex.replace(' Ａ｜Ｂ &lt; &quot;&#x4E2D;&quot; &amp;lt; ', player))?.[0].args).toMatchObject({ query: player });
  }
});

it('双竖线最初样本、混合 JSON 和工具变体在每个分片边界都不泄漏指令', () => {
  for (const text of [fullSample, ...rawCalls.map(s => before + s), mixed, before + fullSample, before + '< ｜ ｜DSML｜｜calls>']) {
    const start = text.search(/[<{[]/u);
    for (let cut = 1; cut < text.length; cut++) {
      const stream = streamingText();
      if (stream(text.slice(0, cut))) expect(cut).toBeLessThanOrEqual(start);
      expect(stream(text.slice(cut))).toBe(false);
    }
  }
});

it('混合与连续信封不可执行，也不允许通过纠正变成调用', () => {
  for (const token of [...rawCalls, fullSample, hermes]) {
    for (const text of [before + token, before + '\n' + token, token + '查询完成', token + '\n完成', token + jsonSample]) {
      expect(() => textCalls(text), text.slice(0, 55)).toThrow(expect.objectContaining({ code: 'tool_protocol', correctable: false }));
    }
  }
});

it('嵌套信封和同时声明正文的工具对象不允许发起纠正', () => {
  for (const text of ['{"payload":' + jsonSample + '}', jsonSample.replace('{', '{"content":"仅供讨论",')]) {
    expect(() => textCalls(text)).toThrow(expect.objectContaining({ code: 'tool_protocol', correctable: false }));
  }
});

it('竖线数量、宽度、内部空格和根必须完全一致，明显残缺或未知标记也不能当作回答', () => {
  for (const text of ['<||DS', '＜｜｜DSML｜｜calls＞', '<|||DSML|||calls>', '<DSML|invoke>', '< ｜｜ DSML ｜｜ calls >',
    fullSample.replace('parameter>', 'invoke>'), fullSample.replace('｜｜invoke', '||invoke'),
    fullSample.replace('｜｜parameter', '｜parameter'), fullSample.replace('｜｜parameter>', '||parameter>'),
    fullSample.replace('｜｜calls>\n', '｜｜tool_calls>\n'), fullSample.replaceAll('｜｜DSML｜｜', '|DSML｜'),
    fullSample.replaceAll('｜｜DSML｜｜', '|｜DSML|｜'), fullSample.replaceAll('｜｜DSML｜｜', '||DSML|'),
    fullSample.replaceAll('｜｜DSML｜｜', '｜ ｜DSML｜ ｜'), fullSample.replaceAll('｜｜DSML｜｜', '｜｜dsml｜｜'),
    fullSample.slice(0, -1), fullSample + fullSample, fullSample.replace('0</', '0' + fullSample + '</')])
    expect(() => textCalls(text), text.slice(0, 45)).toThrow(ToolProtocolError);
});

it('不阻断业务数据和教学引用，也不因前面的引用漏掉其后的真实混合信封', () => {
  for (const text of ['{"calls":[]}', '{"calls":[{"caller":"某人"}]}', '当前记录 {"name":"玩家","arguments":["争论"]}',
    '{"function_call":false}', '{"type":"function","id":12,"name":"f"}', '{"title":"示例","value":"{\\"kind\\":\\"calls\\"}"}',
    '引用 “' + jsonSample + '”', '示例 ' + jsonSample, '工具调用格式示例：\n' + jsonSample,
    '格式如下：\n```json\n' + jsonSample + '\n```', '> ' + jsonSample, '你可写 `' + jsonSample + '`。',
    '例如\n    ' + jsonSample, '解释 `' + fullSample + '` 这段语法', '他说：「' + fullSample + '」',
    '这个写法的含义是 ' + JSON.stringify({ message: jsonSample })]) {
    expect(textCalls(text), text.slice(0, 35)).toBeUndefined();
  }
  for (const prefix of ['“示例”', '`示例`', '```js\n{}\n```\n', '{"name":"甲"}\n'])
    expect(() => textCalls(prefix + mixed)).toThrow(ToolProtocolError);
});

it('顶层之外的调用、单引号伪 JSON和残缺调用只提示协议异常，明确的工具教学仍可正常展示', () => {
  for (const text of ['请查阅\n' + jsonSample.replaceAll('"', "'"), '{"tool_calls":[', '<||D', '<||DSML',
    '{"payload":' + jsonSample + '}', '{"tool_calls": [{"type":"function","function":{"name":"q"}}]}',
    '{"kind":"calls","calls":[],"kind":"other"}', '{"kind":"calls","calls":[', '<|｜DSML|｜calls>']) {
    expect(() => textCalls(text), text.slice(0, 45)).toThrow(ToolProtocolError);
  }
  for (const text of ['工具调用示例：\n' + fullSample, '这个原样示例：' + hermes, '余额 5 < 10，另有 [K1]。',
    '这是代码 ``' + jsonSample + '``。', '{"id":3,"name":"NPC","args":{"age":25}}',
    '{"status":"ok","arguments":{},"nested":{"name":"diagnostics_get"}}']) {
    expect(textCalls(text), text.slice(0, 45)).toBeUndefined();
  }
});

it('旧会话中曾误存为正常回答的协议泄漏不进入历史提示或按 ID 召回，保留玩家原话与正常引用', async () => {
  const old = [fullSample, mixed, '示例 `' + fullSample + '`'].map((answer, i): Turn => ({
    id: String(i), question: '之前的提问' + i, answer, status: 'done', model: 'mock', requests: 1, receipts: [],
  }));
  const { conversationHistory, conversationTool } = await import('../assistant/conversation');
  expect(conversationHistory(old, '继续', [])).toEqual([
    { role: 'user', content: old[2].question }, { role: 'assistant', content: old[2].answer },
  ]);
  const recall = conversationTool(old, []);
  for (const id of ['0', '1']) {
    const result = await recall.run({ id }, new AbortController().signal);
    expect(result.evidence.kind).toBe('missing');
  }
});

it.each([true, false])('复审原句的同一批诊断只有独立 JSON 可以执行，混合时零纠正 · native=%s', async native => {
  for (const text of [mixed, jsonSample + '我已经查完。', jsonSample]) {
    diagnostic.mockClear();
    workflow.mockClear();
    const faults = vi.fn(), frames: string[] = [];
    const model = vi.fn<AssistantTask['model']>().mockImplementationOnce(async input => {
      for (const char of text) input.onDelta(char);
      return { text };
    }).mockResolvedValue({ text: answer });
    const turn = await runTask({ ...setup(), native, model, onFailure: faults, update: t => frames.push(t.answer) });
    const valid = text === jsonSample;
    expect(model).toHaveBeenCalledTimes(valid ? 2 : 1);
    expect(diagnostic).toHaveBeenCalledTimes(valid ? 1 : 0);
    expect(workflow).toHaveBeenCalledTimes(valid ? 1 : 0);
    expect(turn.receipts).toHaveLength(valid ? 2 : 0);
    expect(turn).toMatchObject(valid ? { status: 'done', answer } : { status: 'failed', answer: '' });
    expect(frames.join('')).not.toMatch(/[{}]|diagnostics_get|workflow_status/);
    if (!valid) expect(faults).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'tool_protocol' }));
  }
});

const previewCall = '<｜｜DSML｜｜invoke name="save_test"/>';
const statusCall = '<｜｜DSML｜｜invoke name="workflow_status"/>';
const sample = (body: string) => '<｜｜DSML｜｜calls>\n' + body + '\n</｜｜DSML｜｜calls>';

it.each([
  '这里只是示例，不要执行。\n' + previewCall,
  previewCall + '\n以上内容仅供预览，请勿执行。',
  previewCall + '\n以下是第二种示例。\n' + statusCall,
])('根标签内的说明不得诱发纠正后的合法写入 · %s', async body => {
  const save = vi.fn(async () => ({ evidence: { kind: 'live' as const, title: '写入', excerpt: '', references: [] } }));
  const action = defineTool({ ...read, id: 'save_test', kind: 'action' }, z.object({}), save);
  const model = vi.fn<AssistantTask['model']>().mockResolvedValueOnce({ text: sample(body) })
    .mockResolvedValueOnce({ text: sample(previewCall) }).mockResolvedValue({ text: answer });
  const failure = vi.fn();
  const turn = await runTask({ ...setup(), model, tools: registerTools([action, tools.find('workflow_status')!]), onFailure: failure });
  expect({ requests: model.mock.calls.length, writes: save.mock.calls.length }).toEqual({ requests: 1, writes: 0 });
  expect(turn).toMatchObject({ status: 'failed', receipts: [], answer: '' });
  expect(failure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'tool_protocol', correctable: false }));
});

it.each([
  '你可以使用 <parameter> 标签记录参数。', '在 XML 中，<parameter> 表示传入参数。',
  'XML 文档中的 <parameter name="x">文字</parameter> 是元素。',
  '**示例**：\n\n' + sample(statusCall), '*示例：*\n' + hermes, '### __工具调用示例__\n\n' + jsonSample,
  '## 示例\n' + sample(statusCall), '> **示例**\n> ' + hermes, '```xml\n' + sample(statusCall) + '\n```',
  '{"name":"Alice","level":8,"arguments":{"topic":"天气"}}', '{"type":"tool_use","count":12}',
  '{"tool_calls":[],"function_call":{"today":3}}', '{"id":1,"type":"function","function":{"score":5}}',
])('展示内容按原文回答，不调用或纠正 · %s', async text => {
  const model = vi.fn<AssistantTask['model']>().mockResolvedValueOnce({ text }).mockResolvedValue({ text: answer });
  const result = await runTask({ ...setup(), model });
  expect(result).toMatchObject({ status: 'done', answer: text, requests: 1, receipts: [] });
  expect(model).toHaveBeenCalledOnce();
});

it('展示标记只管紧接的例子，后续混合调用不能借用', () => {
  for (const text of ['**示例**：\n' + sample(statusCall) + mixed, '### 示例\n' + hermes + fullSample,
    '普通 <parameter> 说明。' + jsonSample, '我来查一下。<invoke name="workflow_status"/>',
    '我来查一下。\n' + sample(statusCall)])
    expect(() => textCalls(text)).toThrow(expect.objectContaining({ code: 'tool_protocol', correctable: false }));
});

it('合法参数内允许说明和换行，纯结构残缺仍可纠正', async () => {
  const query = '  这里只是示例，不要执行。\n ｜｜ & <parameter> "预览"  ';
  const body = JSON.stringify({ query });
  for (const text of [wrap(param('query', query.replace('&', '&amp;').replace('<', '&lt;'), true)),
    wrap(body), '<tool_call>{"name":"query","arguments":' + body + '}</tool_call>',
    '{"kind":"calls","calls":[{"id":"a","name":"query","args":' + body + '}]}'])
    expect(textCalls(text)?.[0].args).toEqual({ query });
  for (const text of [sample(statusCall).slice(0, -1), jsonSample.slice(0, -1), hermes.slice(0, -1)]) {
    const model = vi.fn<AssistantTask['model']>().mockResolvedValueOnce({ text })
      .mockResolvedValueOnce({ text: sample(statusCall) }).mockResolvedValue({ text: answer });
    expect(await runTask({ ...setup(), model })).toMatchObject({
      status: 'done', answer, requests: 3, receipts: [{ tool: 'workflow_status' }],
    });
  }
});

it('JSON 包装内的说明和未闭合的原始调用也不能变成普通答案或重发', () => {
  for (const text of ['<tool_call>"仅供预览"</tool_call>', '<tool_call>["示例",{}]</tool_call>',
    hermes.replace('{', '"仅供预览"{'), jsonSample.replace('[{', '["示例"{'),
    '{"kind":"calls","calls":"只供讨论"}', '{"name":"workflow_status","arguments":{',
    '我来查一下。{"tool_calls":[{"function":{"name":"workflow_status"'])
    expect(() => textCalls(text), text).toThrow(expect.objectContaining({ code: 'tool_protocol', correctable: false }));
  expect(textCalls('{"function_call":false,"profile":{"name":"NPC"}}')).toBeUndefined();
});

it('展示文本与供应商工具结束标记冲突时不请求下一条写入', async () => {
  const text = '**示例**：\n' + sample(statusCall);
  const model = vi.fn<AssistantTask['model']>().mockResolvedValueOnce({ text, toolFinish: true })
    .mockResolvedValueOnce({ text: sample(statusCall) }).mockResolvedValue({ text: answer });
  const turn = await runTask({ ...setup(), model });
  expect(model).toHaveBeenCalledOnce();
  expect(turn.receipts).toEqual([]);
});

const quotedWrite = sample(previewCall).split('\n').map(line => '> ' + line).join('\n');
const saveCall = { id: 'save', name: 'save_test', args: {} };
it.each([
  '我先说明一下，稍后再执行。', quotedWrite, '> ' + sample(previewCall),
  '**' + sample(previewCall) + '**', '*' + sample(previewCall) + '*', '### ' + sample(previewCall),
  '```xml\n' + sample(previewCall) + '\n```', '**示例**：\n' + sample(previewCall),
  sample(previewCall) + '稍后再执行。', sample('请勿执行。\n' + previewCall),
])('已授权的原生调用与展示内容并存时不执行或纠正 · %s', async text => {
  const save = vi.fn(async () => ({ evidence: { kind: 'live' as const, title: '写入', excerpt: '', references: [] } }));
  const action = defineTool({ ...read, id: 'save_test', kind: 'action' }, z.object({}), save);
  const model = vi.fn<AssistantTask['model']>().mockResolvedValueOnce({ text, calls: [saveCall], usage: { totalTokens: 13 } })
    .mockResolvedValueOnce({ text: '', calls: [saveCall] }).mockResolvedValue({ text: answer });
  const onFailure = vi.fn();
  const turn = await runTask({ ...setup(), model, tools: registerTools([action]), onFailure });
  expect({ requests: model.mock.calls.length, writes: save.mock.calls.length }).toEqual({ requests: 1, writes: 0 });
  expect(turn).toMatchObject({ status: 'failed', answer: '', receipts: [], requests: 1, usage: { totalTokens: 13 } });
  expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'tool_protocol', correctable: false }));
});

it('纯原生调用保留参数中的自然语言和 Markdown 引用', async () => {
  const query = '我先说明一下，稍后再执行。\n' + quotedWrite;
  const search = vi.fn(async () => ({ evidence: { kind: 'live' as const, title: '查询', excerpt: '', references: [] } }));
  const tool = defineTool({ ...read, id: 'query' }, z.object({ query: z.string() }), search);
  const model = vi.fn<AssistantTask['model']>().mockResolvedValueOnce({
    text: ' \n ', calls: [{ id: 'id', name: 'query', args: { query } }],
  }).mockResolvedValue({ text: answer });
  const turn = await runTask({ ...setup(), model, tools: registerTools([tool]) });
  expect(turn).toMatchObject({ status: 'done', answer, requests: 2, receipts: [{ tool: 'query' }] });
  expect(search).toHaveBeenCalledExactlyOnceWith({ query }, expect.any(AbortSignal));
});

it('结束帧省略流式正文时仍不能执行同轮的原生调用', async () => {
  workflow.mockClear();
  const onFailure = vi.fn();
  const model = vi.fn<AssistantTask['model']>().mockImplementationOnce(async ({ onDelta }) => {
    onDelta('先说明。');
    return { text: '', calls: [{ id: 'read', name: 'workflow_status', args: {} }] };
  }).mockResolvedValue({ text: answer });
  const turn = await runTask({ ...setup(), model, onFailure });
  expect(model).toHaveBeenCalledOnce();
  expect(workflow).not.toHaveBeenCalled();
  expect(turn).toMatchObject({ status: 'failed', requests: 1, answer: '', receipts: [] });
  expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'tool_protocol', correctable: false }));
});

it('协议故障仅向自动反馈传递技术字段，保留本页独立的玩家委托入口', async () => {
  const automatic = await import('../services/feedback/automatic');
  const { createInbox } = await import('../ui/assistant/faultInbox');
  const inbox = createInbox();
  const queue = vi.spyOn(automatic, 'queueAutomaticReport').mockImplementation(() => {});
  vi.spyOn(automatic, 'readDiagnosticSettings').mockReturnValue({ automatic: true, reminders: true, deepAnalysis: false });
  const detach = inbox.attach(() => { throw new Error('助手自身故障不可触发分析'); });
  onTestFinished(() => { detach(); vi.restoreAllMocks(); });
  const error = new ToolProtocolError(false);
  const onFailure = vi.fn((failure: unknown) => inbox.failure('assistant', failure));
  const model = vi.fn<AssistantTask['model']>().mockRejectedValueOnce(error);
  const turn = await runTask({ ...setup(), model, onFailure });
  expect(turn).toMatchObject({ status: 'failed', requests: 1, error: error.message, answer: '' });
  expect(onFailure).toHaveBeenCalledOnce();
  expect(onFailure.mock.calls[0][0]).toBe(error);
  expect(onFailure.mock.calls[0][0]).toMatchObject({ code: 'tool_protocol', correctable: false });
  const [local] = inbox.incidents();
  expect(inbox.snapshot().visible?.incident).toBe(local);
  expect(queue).toHaveBeenCalledOnce();
  const [automaticReport] = queue.mock.calls[0];
  expect(automaticReport).not.toBe(error);
  expect(automaticReport).not.toBe(local);
  expect(automaticReport).toStrictEqual({ stage: 'assistant', time: local.time, code: 'tool_protocol', classification: 'model' });
});

it.each([true, false])('旧会话重开后只解析当前回复，后续问答保留本地历史 · native=%s', async native => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const turns = [fullSample, mixed, hermes, quotedWrite, '之前正常的答复。'].map((answer, i): Turn => ({
    id: String(i), question: '旧问题' + i, answer, status: 'done', requests: 1, receipts: [],
  }));
  const old = { id: 'legacy', title: '旧会话', updatedAt: 1, turns };
  await createThreads(null).save(old);
  const store = createThreads(null);
  const [restored] = await store.list();
  const model = vi.fn<AssistantTask['model']>().mockResolvedValue({ text: '我们继续。' });
  const onFailure = vi.fn();
  const turn = await runTask({ ...setup(), native, previous: restored.turns, model, onFailure });
  expect(turn).toMatchObject({ status: 'done', requests: 1, answer: '我们继续。', receipts: [] });
  expect(onFailure).not.toHaveBeenCalled();
  expect(model).toHaveBeenCalledOnce();
  const { messages, results } = model.mock.calls[0][0];
  expect(results).toEqual([]);
  expect(messages.filter(row => row.role === 'assistant').map(row => row.content)).toEqual([quotedWrite, turns[4].answer]);
  await store.save({ ...restored, turns: [...restored.turns, turn] });
  expect(await createThreads(null).list()).toEqual([{ ...old, turns: [...turns, turn] }]);
});
