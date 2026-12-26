import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { conversationHistory } from '../assistant/conversation';
import { runTask, type AssistantTask } from '../assistant/task';
import { streamingText, textCalls } from '../assistant/toolEnvelope';
import { defineTool, registerTools } from '../assistant/tools';

const args = '{"offset":0}';
const google = { functionCall: { name: 'diagnostics_get', args: { offset: 0 } } };
const bare = '[{"name":"search_entities","args":{}}]';
const fragments = [
  JSON.stringify({ name: 'diagnostics_get', arguments: args, call_id: 'call_123' }),
  JSON.stringify({ index: 0, arguments: args, name: 'diagnostics_get' }),
  JSON.stringify({ tool_calls: [{ index: 0, function: { arguments: args } }] }),
  JSON.stringify({ tool_calls: [{ function: { arguments: '0}' }, index: 1 }] }),
  '{"name":"diagnostics_get","call_id":"c","arguments":',
  JSON.stringify(google),
  JSON.stringify({ parts: [google] }),
  bare,
  '[{"functionCall":{"name":"search_entities","args":{}}}]',
  '[{"args":{"offset":0},"name":"diagnostics_get"}]',
];

it.each(fragments)('原生 JSON 调用片段禁止展示、执行、纠正及历史回放 · %s', async raw => {
  const write = vi.fn(async () => { throw new Error('不应执行'); });
  const tool = defineTool({ id: 'save_test', kind: 'action', description: '测试', domain: 'test', sources: [] },
    z.object({}), write);
  for (const text of [raw, '我来检查。' + raw]) {
    const model = vi.fn<AssistantTask['model']>().mockImplementationOnce(async ({ onDelta }) => {
      for (const c of text) onDelta(c);
      return { text };
    }).mockResolvedValueOnce({ text: '', calls: [{ id: 'w', name: 'save_test', args: {} }] });
    const onFailure = vi.fn();
    const frames: string[] = [];
    const result = await runTask({ question: '测试', native: false, inGame: true, label: 'mock', secrets: [], previous: [],
      signal: new AbortController().signal, tools: registerTools([tool]), update: t => frames.push(t.answer), model, onFailure });
    expect(model).toHaveBeenCalledOnce();
    expect(write).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: 'failed', answer: '', requests: 1, receipts: [] });
    expect(frames.join('')).not.toContain('{');
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'tool_protocol', correctable: false }));
    expect(conversationHistory([{ ...result, status: 'done', answer: text }], '继续', [])).toEqual([]);
  }
});

it('普通 XML 元素的名称即使以工具标签名开头，仍按正文逐字展示', () => {
  for (const tag of ['invoker', 'tool_callback', 'invoke-item', 'tool_call.detail']) {
    const xml = '<' + tag + '>仅作说明</' + tag + '>';
    const visible = streamingText();
    expect(textCalls(xml)).toBeUndefined();
    for (const c of '<' + tag) visible(c);
    expect(visible('>')).toBe(true);
    expect(visible('仅作说明')).toBe(true);
    expect(() => textCalls(xml + '<invoke name="save_test"/>')).toThrow(expect.objectContaining({ correctable: false }));
  }
});

it('JSON 示例、引用、无关业务字段和非工具函数描述仍可展示', () => {
  for (const text of ['示例：' + fragments[0], '> ' + fragments[1], '`' + fragments[2] + '`',
    '示例：' + JSON.stringify(google), '> ' + JSON.stringify({ parts: [google] }),
    '示例：' + bare, '> ' + bare, '[{"name":"NPC","args":{"age":25}}]',
    '[{"name":"city_guide","args":{},"price":25}]', '[{"data":{"name":"city_guide","args":{}}}]',
    '{"functionCall":false}', '{"functionCall":{"score":2}}', '{"name":"NPC","args":{"age":25}}',
    '{"index":1,"name":"Alice","arguments":{},"age":25}', '{"call_id":"a","arguments":{}}',
    '{"tool_calls":[{"index":1,"function":{"score":2}}]}', '{"function":{"arguments":{"age":1}}}'])
    expect(textCalls(text), text).toBeUndefined();
});
