import { describe, expect, it } from 'vitest';
import { newTrace, normalizeUpstream } from '../presets/tavern/upstream';
import { readLiteraryResponse } from '../presets/spreset/readLiteraryResponse';
import { parseStoryEnvelope } from '../services/validation/aiOutputs';
import { defaultSettings } from '../ui/settings/model';
import type { Protocol } from '../services/ai/configuration';

const delivery = { id: 'provider-id-21', name: 'actual_content', args: { content: '港口交班。' } };
type Call = { id?: string; name?: string; args: unknown; rawArgs?: string };
function frames(protocol: Protocol, stream: boolean, reason: string | null, calls: Call[] = [delivery], text = '') {
  if (protocol === 'gemini') return [{ candidates: [{ content: { role: 'model', parts: [
    ...calls.map(({id, name, args}) => ({ functionCall: {id, name, args} })), ...(text ? [{ text }] : []),
  ] }, finishReason: reason }] }];
  if (protocol === 'anthropic') {
    const content = calls.map(c => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args }));
    if (!stream) return [{ role: 'assistant', content: [...content, ...(text ? [{type:'text',text}] : [])], stop_reason: reason }];
    return [...content.flatMap((block,index) => [
      {type:'content_block_start',index,content_block:block}, {type:'content_block_stop',index},
    ]), ...(text ? [
      {type:'content_block_start',index:content.length,content_block:{type:'text',text:''}},
      {type:'content_block_delta',index:content.length,delta:{type:'text_delta',text}},
      {type:'content_block_stop',index:content.length},
    ] : []),
    {type:'message_delta',delta:{stop_reason:reason}}, {type:'message_stop'}];
  }
  const tool_calls = calls.map((c,index) => ({index,id:c.id,type:'function',function:{name:c.name,arguments:c.rawArgs ?? JSON.stringify(c.args)}}));
  return [{choices:[{[stream ? 'delta' : 'message']:{role:'assistant',content:text,tool_calls},finish_reason:reason}]}];
}
async function receive(protocol: Protocol, stream: boolean, packets: unknown[], expectedTool?: string) {
  const trace = newTrace();
  const source = stream ? new Response(packets.map(p => 'data: '+JSON.stringify(p)+'\n\n').join('')
    + (['openai','deepseek'].includes(protocol) ? 'data: [DONE]\n\n' : '')) : Response.json(packets[0]);
  const response = await normalizeUpstream(source, protocol, stream, new AbortController().signal, trace, expectedTool);
  await response.text();
  if (trace.error) throw trace.error;
  expect(trace.complete).toBe(true);
  return trace;
}
for (const protocol of ['openai','deepseek','gemini','anthropic'] as const) {
  const reason = {openai:'tool_calls',deepseek:'tool_calls',gemini:'STOP',anthropic:'tool_use'}[protocol];
  const textReason = {openai:'stop',deepseek:'stop',gemini:'STOP',anthropic:'end_turn'}[protocol];
  for (const stream of [false,true]) describe(protocol + (stream ? ' SSE' : ' JSON'), () => {
    const read = (packets: unknown[]) => receive(protocol,stream,packets,delivery.name);
    it('原协议的单次工具和纯文本均可交付', async () => {
      expect((await read(frames(protocol,stream,reason))).matchesDelivery?.(delivery.args.content)).toBe(true);
      expect((await read(frames(protocol,stream,textReason,[],'码头'))).finish).toBe(textReason);
    });
    it('拒绝外来工具或正文结束标记，以及缺失的原生结束状态',async () => {
      await expect(read(frames(protocol,stream,reason==='tool_calls'?'tool_use':'tool_calls'))).rejects.toThrow();
      await expect(read(frames(protocol,stream,protocol==='anthropic'?'stop':'end_turn',[],'码头'))).rejects.toThrow();
      await expect(read(frames(protocol,stream,null))).rejects.toMatchObject({code:'stream_interrupted'});
    });
    it('单次正文拒绝重复 ID、第二个调用、错名和竞争性文本',async () => {
      for (const calls of [[delivery,delivery],[delivery,{...delivery,id:'distinct'}],[{...delivery,name:'other'}]]) {
        await expect(read(frames(protocol,stream,reason,calls))).rejects.toMatchObject({code:'invalid_output'});
      }
      await expect(read(frames(protocol,stream,reason,[delivery],'另一个结尾'))).rejects.toMatchObject({code:'invalid_output'});
      const many = frames(protocol,stream,reason,[delivery,{...delivery,id:'second',name:'other'}]);
      expect((await receive(protocol,stream,many)).complete).toBe(true);
    });
  });
}
it('Gemini 相同带 ID 快照可跨事件重现，不能在单个事件里重复',async () => {
  const first = frames('gemini',true,null), end = frames('gemini',true,'STOP');
  expect((await receive('gemini',true,[...first,...end],delivery.name)).finish).toBe('STOP');
});

const envelope = '<thinking>在码头遇见熟人。</thinking><正文>港口交班。</正文><短期记忆>已交班。</短期记忆><变量规划>[]</变量规划><行动选项>去看看\n先回家</行动选项>';
const waveTool = { name: 'actual_content', args: { content: envelope } };
const oracleTool = { ...waveTool, name: 'soliumbra_reply', args: { game_content: envelope } };

function payload(protocol: Protocol, stream: boolean, packets: unknown[]) {
  return stream ? new Response(packets.map(data => 'data: ' + JSON.stringify(data) + '\n\n').join('')
    + (['openai', 'deepseek'].includes(protocol) ? 'data: [DONE]\n\n' : ''))
    : Response.json(packets[0]);
}

for (const protocol of ['openai', 'deepseek', 'gemini', 'anthropic'] as const) {
  const stop = { openai: 'stop', deepseek: 'stop', gemini: 'STOP', anthropic: 'end_turn' }[protocol];
  const toolStop = { openai: 'tool_calls', deepseek: 'tool_calls', gemini: 'STOP', anthropic: 'tool_use' }[protocol];
  for (const stream of [false, true]) describe(`${protocol} ${stream ? 'SSE' : 'JSON'} 文学交付`, () => {
    it.each([
      ['附带文本及缺 ID', [{ ...waveTool }], toolStop, '附带说明。', true],
      ['缺名字', [{ ...waveTool, id: 'a', name: undefined }], toolStop, '', true],
      ['普通结束', [{ ...waveTool, id: 'a' }], stop, '', true],
      ['多个工具', [{ id: 'a', name: 'other', args: {} }, { ...waveTool, id: 'b' }], toolStop, '', true],
      ['只有普通文字', [], stop, envelope, false],
      ['参数损坏但普通文字完整', [{ ...waveTool, id: 'a', args: null, rawArgs: '{' }], toolStop, envelope, false],
    ] as const)('%s 可恢复且候选仍经同一正文解析', async (_, calls, finish, plain, tool) => {
      const trace = newTrace();
      const upstream = payload(protocol, stream, frames(protocol, stream, finish, [...calls], plain));
      const response = await normalizeUpstream(upstream, protocol, stream, new AbortController().signal, trace, waveTool.name, ['content']);
      const body = await response.text();
      const data = stream ? body.split('\n').filter(line => line.startsWith('data: {')).map(line => JSON.parse(line.slice(6))).at(-1) : JSON.parse(body);
      const message = data.choices[0][stream ? 'delta' : 'message'];
      const received = tool ? JSON.parse(message.tool_calls[0].function.arguments).content : message.content;
      expect(message.tool_calls?.length ?? 0).toBe(Number(tool));
      expect(received).toBe(envelope);
      expect(trace).toMatchObject({ finish, complete: true });
      if (finish !== stop || protocol !== 'gemini' || plain) expect(trace.deliveryRecovery?.length ?? 0).toBeGreaterThan(0);
      const settings = defaultSettings();
      settings.prompts.actionOptions = true;
      expect(parseStoryEnvelope(received, 'regular', settings, null).story).toMatchObject({ narrative: '港口交班。' });
    });
    it('浪潮纯文本保留真实 Token 上限，已收到工具时仍拒绝交付', async () => {
      const limit = { openai: 'length', deepseek: 'length', gemini: 'MAX_TOKENS', anthropic: 'max_tokens' }[protocol];
      const trace = newTrace();
      const signal = new AbortController().signal;
      const response = await normalizeUpstream(payload(protocol, stream, frames(protocol, stream, limit, [], envelope)),
        protocol, stream, signal, trace, waveTool.name, ['content']);
      const raw = await response.text();
      const frame = stream ? raw.split('\n').filter(line => line.startsWith('data: {')).map(line => JSON.parse(line.slice(6))).at(-1) : JSON.parse(raw);
      const choice = frame.choices[0];
      expect(choice.finish_reason).toBe('length');
      expect(choice[stream ? 'delta' : 'message'].content).toBe(envelope);
      expect(trace).toMatchObject({ complete: true, finish: limit, bufferedPlainText: envelope });
      expect(trace.matchesDelivery?.(envelope)).toBe(true);

      const limitedTool = newTrace();
      const reading = async () => {
        const response = await normalizeUpstream(payload(protocol, stream, frames(protocol, stream, limit, [waveTool], envelope)),
          protocol, stream, signal, limitedTool, waveTool.name, ['content']);
        await response.text();
        if (limitedTool.error) throw limitedTool.error;
      };
      await expect(reading()).rejects.toMatchObject({ code: 'output_limit' });
      expect(limitedTool).toMatchObject({ complete: false, finish: limit, bufferedPlainText: envelope });
    });
    it('猫神观察 Token 上限前的普通正文，仍拒绝正式交付', async () => {
      const limit = { openai: 'length', deepseek: 'length', gemini: 'MAX_TOKENS', anthropic: 'max_tokens' }[protocol];
      const partial = '<正文>港口交班。';
      for (const plain of [partial, envelope]) {
        const observed: string[] = [];
        const response = payload(protocol, stream, frames(protocol, stream, limit, [], plain));
        await expect(readLiteraryResponse(response, protocol, new AbortController().signal,
          oracleTool.name, 'game_content', { onRawTextDelta: delta => observed.push(delta) },
          [], undefined, ['game_content'])).rejects.toMatchObject({ code: 'output_limit' });
        expect(observed.join('')).toBe(plain);
      }
    });
    it('猫神保留实际附注，忽略并列的普通文字', async () => {
      const args = { ...oracleTool.args, comment: '船来了。' };
      const upstream = payload(protocol, stream, frames(protocol, stream, stop, [{ ...oracleTool, args }], '多余正文'));
      const parsed = await readLiteraryResponse(upstream, protocol, new AbortController().signal,
        oracleTool.name, 'game_content', {}, ['comment'], undefined, ['game_content']);
      expect(parsed.text).toBe('');
      expect(parsed.call).toMatchObject({ name: oracleTool.name, args });
      expect(parsed.deliveryRecovery?.join('')).toContain('已忽略');
    });
    it.each(['length', 'max_tokens', null] as const)('有完整文本时结束状态 %s 仍阻止交付', async finish => {
      const upstream = payload(protocol, stream, frames(protocol, stream, finish, [oracleTool], envelope));
      await expect(readLiteraryResponse(upstream, protocol, new AbortController().signal,
        oracleTool.name, 'game_content', {}, [], undefined, ['game_content']))
        .rejects.toMatchObject({ code: finish ? 'output_limit' : 'stream_interrupted' });
    });
    it('缺失必填工具字段不可由普通文字代替，残缺正文仍然被拒绝', async () => {
      const read = (text: string, fields: string[]) => readLiteraryResponse(payload(protocol, stream,
        frames(protocol, stream, stop, [], text)), protocol, new AbortController().signal, oracleTool.name,
        'game_content', {}, ['comment'], undefined, fields);
      await expect(read(envelope, ['game_content', 'comment'])).rejects.toMatchObject({ code: 'invalid_output' });
      const incomplete = await read('<正文>码头', ['game_content']);
      expect(() => parseStoryEnvelope(incomplete.text, 'regular', defaultSettings(), null)).toThrow();
    });
  });
}
