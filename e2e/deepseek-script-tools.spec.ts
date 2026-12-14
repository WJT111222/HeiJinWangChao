import { expect, test } from './helpers/test';

type Message = {
  role: string; content?: string; reasoning_content?: string;
  tool_calls?: { id: string; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
};
type Body = { messages: Message[]; thinking?: { type: string }; tools?: unknown[]; stream: boolean };

const story = '<正文>雨停了。</正文><短期记忆>走到桥边。</短期记忆><变量规划>[]</变量规划>';
const thoughts = ['  原生甲\n保留末尾空格  ', '原生乙🌧\n第二行'];
function reply(stream: boolean, step: number, done: boolean) {
  const fn = done ? { name: 'soliumbra_reply', arguments: JSON.stringify({ think_nya: '文学附注', game_content: story }) }
    : { name: 'context', arguments: JSON.stringify({ query: 'sync' + step }) };
  const tool = { id: 'upstream-' + step, type: 'function', function: fn };
  const thought = done ? '最终思考' : thoughts[step];
  if (!stream) return { json: { choices: [{ message: { role: 'assistant', reasoning_content: thought, tool_calls: [tool] },
    finish_reason: 'tool_calls' }] } };
  const deltas = [{ reasoning_content: thought.slice(0, 2) }, { reasoning: '仅公开观察的别名' },
    { reasoning_content: thought.slice(2) }, { tool_calls: [{ index: 0, ...tool }] }];
  return { contentType: 'text/event-stream', body: deltas.map((delta, index) => 'data: ' + JSON.stringify({
    choices: [{ delta, finish_reason: index === deltas.length - 1 ? 'tool_calls' : null }],
  }) + '\n\n').join('') + 'data: [DONE]\n\n' };
}

for (const sample of [
  { kind: '开局', model: 'deepseek-flash', protocol: 'deepseek', stream: true, contexts: 0 },
  { kind: '旧档与多轮历史', model: 'deepseek-v4-pro', protocol: 'deepseek', stream: false, contexts: 1 },
  { kind: '连续两次 context', model: 'deepseek-flash', protocol: 'deepseek', stream: false, contexts: 2 },
  { kind: '连续两次 context', model: 'deepseek-v4-pro', protocol: 'openai', stream: true, contexts: 2 },
] as const) test('DeepSeek 2.1.9-3 ' + sample.kind + (sample.stream ? ' SSE' : ' JSON'), async ({ page }) => {
  const sent: Body[] = [];
  await page.route('**/mock-deepseek-tools', route => {
    const body: Body = route.request().postDataJSON();
    const step = sent.length;
    sent.push(body);
    const start = body.messages.map(m => m.role).lastIndexOf('user') + 1;
    const missing = body.messages.slice(start).some(m => m.role === 'assistant'
      && (body.tools?.length || m.tool_calls?.length) && typeof m.reasoning_content !== 'string');
    // 另一路 Mock 先接受预设历史，再单独检查实际返回过的每一笔 context，避免首个 400 掩盖续写问题。
    const missingReply = thoughts.slice(0, step).some((expected, i) =>
      body.messages.find(m => m.tool_calls?.[0]?.id === 'upstream-' + i)?.reasoning_content !== expected);
    if (missingReply || (sample.kind !== '连续两次 context' && missing && body.thinking?.type !== 'disabled'))
      return route.fulfill({ status: 400, json: { error: { type: 'invalid_request_error',
        message: 'The `reasoning_content` in the thinking mode must be passed back to the API.' } } });
    return route.fulfill(reply(sample.stream, step, step >= sample.contexts));
  });
  await page.goto('/');
  const result = await page.evaluate(async ({ kind, model, protocol, stream }) => {
    const [{ AiClient }, { newChannel }, { CredentialVault }, { channelSnapshot }, { requestInspections }] = await Promise.all([
      import('/src/services/ai/client.ts' as string), import('/src/services/ai/configuration.ts' as string),
      import('/src/services/ai/credentials.ts' as string), import('/src/services/ai/snapshot.ts' as string),
      import('/src/services/ai/inspection.ts' as string),
    ]);
    const channel = newChannel(protocol);
    if (protocol === 'openai') channel.baseUrl = 'https://api.deepseek.com/v1';
    const vault = new CredentialVault(sessionStorage, localStorage);
    vault.set(channel.id, 'mock-credential');
    const snapshot = channelSnapshot(channel, vault, model, 'story');
    const messages = [{ role: 'system', content: '<run_tool_replacement>' }];
    if (kind === '旧档与多轮历史') messages.push(
      { role: 'system', content: '<<<|catgodml|historyStart>>>' },
      { role: 'user', content: '出发' }, { role: 'assistant', content: '旧档原文' }, { role: 'user', content: '靠岸' },
      { role: 'assistant', content: '<game>第一幕</game>' }, { role: 'user', content: '推门' },
      { role: 'assistant', content: '<game>第二幕</game>' }, { role: 'user', content: '找伞' },
      { role: 'system', content: '<<<|catgodml|historyEnd>>>' });
    messages.push({ role: 'user', content: '过桥' });
    requestInspections.clear();
    const client = new AiClient((_url: string, init: RequestInit) => fetch('/mock-deepseek-tools', init));
    const observed: string[] = [];
    try {
      const response = await client.generate(snapshot, messages, { stream, oracleStory: true, oracleEdition: '2.1.9-3',
        onNativeReasoningDelta: (delta: string) => observed.push(delta) });
      return { text: response.text, observed: observed.join(''), inspections: requestInspections.getSnapshot().map((row: { body: unknown }) => JSON.stringify(row.body)) };
    } catch (err) {
      const failure = err as { code?: string; status?: number };
      return { error: failure.code, http: failure.status };
    }
  }, sample);
  expect(result, `已发送 ${sent.length} 次 POST`).toMatchObject({ text: story });
  expect(sent).toHaveLength(sample.contexts + 1);
  expect(result.inspections).toHaveLength(sent.length);
  expect(result.inspections?.join('')).not.toContain('reasoning_content');
  for (const [i, body] of sent.entries()) {
    expect(body.stream).toBe(sample.stream);
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.messages.slice(0, sent[0].messages.length)).toEqual(sent[0].messages);
    expect(body.messages).toHaveLength(sent[0].messages.length + 2 * i);
    for (let j = 0; j < i; j++) {
      const offset = sent[0].messages.length + j * 2;
      expect(body.messages[offset]).toMatchObject({ role: 'assistant', reasoning_content: thoughts[j],
        tool_calls: [{ id: 'upstream-' + j, function: { name: 'context', arguments: JSON.stringify({ query: 'sync' + j }) } }] });
      expect(body.messages[offset + 1]).toMatchObject({ role: 'tool', tool_call_id: 'upstream-' + j });
    }
  }
  expect(JSON.stringify(sent[0])).not.toContain('reasoning_content');
  const ids = sent[0].messages.flatMap(m => m.tool_calls?.map(c => c.id) ?? []);
  const history = sample.kind === '旧档与多轮历史';
  expect(ids).toEqual(['call_init_context_00', ...(history ? ['call_hist_01', 'call_hist_02'] : []), 'call_sync_final']);
  expect(JSON.stringify(sent[0])).toContain('<think>');
  if (history) expect(JSON.stringify(sent[0])).toContain('旧档原文');
  if (sample.stream) expect(result.observed).toContain('仅公开观察的别名');
});
