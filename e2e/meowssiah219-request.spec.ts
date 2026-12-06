import { expect, test } from './helpers/test';

test('2.1.9-3 正文工具往返与取消后零后续请求 @core', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const [{ AiClient }, { newChannel }, { CredentialVault }, { channelSnapshot }, { requestInspections }] = await Promise.all([
      import('/src/services/ai/client.ts' as string),
      import('/src/services/ai/configuration.ts' as string),
      import('/src/services/ai/credentials.ts' as string),
      import('/src/services/ai/snapshot.ts' as string),
      import('/src/services/ai/inspection.ts' as string),
    ]);
    const channel = newChannel('openai');
    channel.baseUrl = 'http://127.0.0.1:5174';
    channel.defaultModel = 'fixture';
    const vault = new CredentialVault(sessionStorage, localStorage);
    vault.set(channel.id, 'mock-credential');
    const snapshot = channelSnapshot(channel, vault, 'fixture', 'story');
    const contextResponse = { choices: [{ message: { role: 'assistant', tool_calls: [{
      id: 'context-call', type: 'function', function: { name: 'context', arguments: '{"query":"synthetic"}' },
    }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 11, completion_tokens: 2, total_tokens: 13 } };
    const finalResponse = { choices: [{ message: { role: 'assistant', tool_calls: [{
      id: 'final-call', type: 'function', function: { name: 'soliumbra_reply', arguments: JSON.stringify({
        think_nya: 'SYNTHETIC', game_content: '<正文>合成正文。</正文><短期记忆>合成记忆。</短期记忆><变量规划>[]</变量规划>',
      }) },
    }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 17, completion_tokens: 4, total_tokens: 21 } };
    const messages = [{ role: 'system' as const, content: '<run_tool_replacement>' },
      { role: 'user' as const, content: 'SYNTHETIC USER' }];
    const options = { oracleStory: true, oracleEdition: '2.1.9-3' as const,
      oracleRequestScope: { saveId: 'synthetic-save', revision: 1, historyIds: [] }, stream: false };
    const sent: unknown[] = [];
    requestInspections.clear();
    const client = new AiClient(async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return Response.json(sent.length === 1 ? contextResponse : finalResponse);
    });
    const completed = await client.generate(snapshot, messages, options);
    const completedInspections = requestInspections.getSnapshot().map((row: { status: string; statistics: { actual: unknown } }) => ({ status: row.status,
      actual: row.statistics.actual }));
    const cancelledSent: unknown[] = [];
    const controller = new AbortController();
    const cancelled = new AiClient(async (_url: string, init: RequestInit) => {
      cancelledSent.push(JSON.parse(String(init.body)));
      return Response.json(contextResponse);
    });
    let cancellation: string | undefined;
    try {
      await cancelled.generate(snapshot, messages, { ...options, signal: controller.signal,
        onResponseDiagnostics: (value: { complete?: boolean; finishReasons?: string[] }) => {
          if (value.complete && value.finishReasons?.includes('tool_calls')) controller.abort();
        } });
    } catch (error) { cancellation = (error as { code?: string }).code; }
    const first = sent[0] as { messages: Array<{ role: string; content?: string }>; tools: Array<{ function: { name: string } }> };
    const second = sent[1] as { messages: Array<{ role: string; tool_call_id?: string; name?: string }> };
    return { requests: sent.length, cancelledRequests: cancelledSent.length, cancellation,
      completedInspections, inspectionCount: requestInspections.getSnapshot().length,
      output: completed.text, usage: completed.usage, firstRoles: first.messages.map(m => m.role),
      firstTools: first.tools.map(t => t.function.name),
      firstHasInput: JSON.stringify(first).includes('SYNTHETIC USER'),
      secondTail: second.messages.slice(-2).map(m => ({ role: m.role, name: m.name, id: m.tool_call_id })) };
  });
  expect(result).toMatchObject({ requests: 2, cancelledRequests: 1, cancellation: 'cancelled',
    inspectionCount: 3,
    completedInspections: [{ status: 'received', actual: { inputTokens: 17, outputTokens: 4 } },
      { status: 'received', actual: { inputTokens: 11, outputTokens: 2 } }],
    output: '<正文>合成正文。</正文><短期记忆>合成记忆。</短期记忆><变量规划>[]</变量规划>',
    usage: { inputTokens: 28, outputTokens: 6, totalTokens: 34 },
    firstRoles: ['system', 'user', 'assistant', 'assistant', 'tool', 'assistant', 'assistant', 'tool'],
    firstTools: ['soliumbra_reply', 'context'], firstHasInput: true,
    secondTail: [{ role: 'assistant' }, { role: 'tool', id: 'context-call' }] });
});
