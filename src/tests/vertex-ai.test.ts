import { describe, expect, it, vi } from 'vitest';
import { AiClient } from '../services/ai/client';
import { aiConfigKey, defaultAiConfig, newChannel, readAiConfig, saveAiConfig } from '../services/ai/configuration';
import { credentialId, CredentialVault } from '../services/ai/credentials';
import { safeAiError } from '../services/ai/errors';
import { safeFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { wireRequest } from '../services/ai/protocols';
import { channelSnapshot, requestSnapshot } from '../services/ai/snapshot';

const secret = 'synthetic-vertex-credential';
const messages = [
  { role: 'system', content: '规则' },
  { role: 'user', content: '起点' },
  { role: 'assistant', content: '前文' },
  { role: 'user', content: '继续' },
] as const;
const result = {
  candidates: [{ content: { parts: [{ thought: true, text: '摘要' }, { text: '正文' }] }, finishReason: 'STOP' }],
  usageMetadata: { promptTokenCount: 8, cachedContentTokenCount: 4, thoughtsTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 13 },
};
const expectedUsage = { inputTokens: 8, cacheReadTokens: 4, reasoningTokens: 3, outputTokens: 2, totalTokens: 13 };
const fragment = { candidates: [{ content: { parts: [{ text: '开头' }] } }] };
const sse = (...frames: unknown[]) => new Response(frames.map(frame => `data: ${JSON.stringify(frame)}\n\n`).join(''),
  { headers: { 'Content-Type': 'text/event-stream' } });

function storage() {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
}

function setup(auth: 'oauth' | 'apiKey' = 'oauth', location = 'global') {
  const vault = new CredentialVault(storage(), storage());
  const channel = newChannel('vertex');
  channel.vertex = { auth, projectId: 'sample-project', location };
  channel.defaultModel = 'custom-name-v2';
  channel.parameters = { temperature: 0.5, maxOutputTokens: 2048 };
  channel.compatibility.jsonMode = true;
  vault.set(credentialId(channel), secret);
  const config = defaultAiConfig();
  config.channels.push(channel);
  config.routes.story = { channelId: channel.id, modelId: '' };
  return { vault, channel, config };
}

describe('Vertex AI 原生请求', () => {
  it.each([
    ['global', 'aiplatform.googleapis.com'],
    ['asia-east1', 'asia-east1-aiplatform.googleapis.com'],
    ['eu', 'aiplatform.eu.rep.googleapis.com'],
    ['us', 'aiplatform.us.rep.googleapis.com'],
  ])('OAuth 在 %s 直接请求 Google，复用 Gemini 多轮消息、采样、思考和用量', async (location, host) => {
    const { channel, config, vault } = setup('oauth', location);
    channel.baseUrl = 'https://stale.example/v1';
    channel.generationRoute = 'relay';
    config.routes.story.modelId = 'gemini-2.5-flash';
    const snapshot = requestSnapshot(config, 'story', vault);
    vault.set(credentialId(channel), 'changed-after-snapshot');
    const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json(result));
    const reply = await new AiClient(transport).generate(snapshot, messages, {
      automaticRelay: true, presetSampling: { temperature: 0.7, top_p: 0.8, frequency_penalty: 0.1, presence_penalty: 0.2 },
    });
    expect(transport).toHaveBeenCalledTimes(1);
    const [url, init] = transport.mock.calls[0];
    expect(String(url)).toBe(`https://${host}/v1/projects/sample-project/locations/${location}/publishers/google/models/gemini-2.5-flash:generateContent`);
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error' });
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe(`Bearer ${secret}`);
    expect(headers.has('x-goog-api-key')).toBe(false);
    expect(JSON.stringify([snapshot, init?.body, reply])).not.toContain(secret);
    expect(JSON.parse(String(init?.body))).toEqual({
      systemInstruction: { parts: [{ text: '规则' }] },
      contents: [
        { role: 'user', parts: [{ text: '起点' }] },
        { role: 'model', parts: [{ text: '前文' }] },
        { role: 'user', parts: [{ text: '继续' }] },
      ],
      generationConfig: { temperature: 0.7, topP: 0.8, frequencyPenalty: 0.1, presencePenalty: 0.2,
        maxOutputTokens: 2048, thinkingConfig: { includeThoughts: true } },
    });
    expect(reply).toMatchObject({ protocol: 'vertex', text: '正文', nativeReasoning: '摘要', usage: expectedUsage });
  });

  it('Express 模式仅通过请求头发送密钥，项目与区域不进入 SSE 地址，增量正文与思考分离', async () => {
    const { config, vault } = setup('apiKey', 'us-central1');
    const transport = vi.fn<typeof fetch>().mockResolvedValue(sse(fragment, result));
    const onDelta = vi.fn(), onReasoningDelta = vi.fn();
    const reply = await new AiClient(transport).generate(requestSnapshot(config, 'story', vault), [messages[1]], {
      stream: true, onDelta, onReasoningDelta,
    });
    const [url, init] = transport.mock.calls[0];
    expect(String(url)).toBe('https://aiplatform.googleapis.com/v1/publishers/google/models/custom-name-v2:streamGenerateContent?alt=sse');
    const headers = new Headers(init?.headers);
    expect(headers.get('x-goog-api-key')).toBe(secret);
    expect(headers.has('Authorization')).toBe(false);
    expect(init?.body).not.toContain(secret);
    expect(JSON.parse(String(init?.body))).not.toHaveProperty('systemInstruction');
    expect(onDelta.mock.calls).toEqual([['开头'], ['正文']]);
    expect(onReasoningDelta.mock.calls).toEqual([['摘要']]);
    expect(reply).toMatchObject({ protocol: 'vertex', text: '开头正文', nativeReasoning: '摘要', usage: expectedUsage });
  });

  it.each([
    ['models/custom-v2', 'publishers/google/models/custom-v2'],
    ['publishers/google/models/custom-v2', 'publishers/google/models/custom-v2'],
    ['endpoints/123456', 'endpoints/123456'],
    ['projects/sample-project/locations/global/endpoints/123456', 'endpoints/123456'],
    ['projects/sample-project/locations/global/publishers/google/models/custom-v2', 'publishers/google/models/custom-v2'],
  ])('自定义模型 %s 使用指定项目下的原生资源路径', (model, resource) => {
    const { channel, vault } = setup();
    const { url } = wireRequest(channelSnapshot(channel, vault, model), messages, false);
    expect(url).toBe(`https://aiplatform.googleapis.com/v1/projects/sample-project/locations/global/${resource}:generateContent`);
  });

  it('完整资源名和短 ID 使用同一条流式路径与 Gemini 思考配置', () => {
    const { channel, vault } = setup('oauth', 'us-central1');
    const model = 'gemini-2.5-flash';
    const fullName = `projects/sample-project/locations/us-central1/publishers/google/models/${model}`;
    const wire = (name: string) => wireRequest(channelSnapshot(channel, vault, name), messages, true);
    expect(wire(fullName)).toEqual(wire(model));
    expect(JSON.parse(wire(fullName).init.body).generationConfig.thinkingConfig).toEqual({ includeThoughts: true });
  });

  it.each(['entities', 'variables', 'world', 'memory', 'phone', 'phoneGroup', 'blackbook', 'theater', 'imagePrompt'] as const)(
    '%s 独立配置保存后使用指定模型并保持阶段输出格式', async route => {
      const { config, channel, vault } = setup();
      const other = newChannel('gemini');
      config.channels.push(other);
      config.routes.story = { channelId: other.id, modelId: 'story-default' };
      config.routes[route] = { mode: 'independent', channelId: channel.id, modelId: `custom-${route}` };
      const saved = storage();
      saveAiConfig(saved, config);
      expect(saved.getItem(aiConfigKey)).not.toContain(secret);
      const stage = route === 'phoneGroup' || route === 'blackbook' ? 'phone' : route;
      const snapshot = requestSnapshot(readAiConfig(saved), stage, vault, { route });
      const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json(result));
      await new AiClient(transport).generate(snapshot, messages);
      const [url, init] = transport.mock.calls[0];
      expect(String(url)).toBe(`https://aiplatform.googleapis.com/v1/projects/sample-project/locations/global/publishers/google/models/custom-${route}:generateContent`);
      const structured = stage === 'memory' || stage === 'phone';
      expect(JSON.parse(String(init?.body)).generationConfig).toEqual({ temperature: 0.5, maxOutputTokens: 2048,
        ...(structured ? { responseMimeType: 'application/json' } : {}) });
    },
  );

  it('复用渠道 ID 时无法跨服务商或认证方式读取旧凭据', () => {
    const { channel, vault } = setup();
    const express = { ...channel, vertex: { ...channel.vertex!, auth: 'apiKey' as const } };
    const other = { ...newChannel('gemini'), id: channel.id, defaultModel: 'other' };
    for (const target of [express, other]) {
      expect(() => channelSnapshot(target, vault)).toThrow(expect.objectContaining({ code: 'credentials' }));
    }
  });

  it('区域输入不能重定向授权请求', () => {
    const { channel, vault } = setup('oauth', 'untrusted.example/');
    expect(() => channelSnapshot(channel, vault)).toThrow(expect.objectContaining({ code: 'configuration' }));
  });
});

describe('Vertex AI 异常', () => {
  it.each([
    [400, 'INVALID_ARGUMENT', 'authorization'],
    [401, 'UNAUTHENTICATED', 'authorization'],
    [403, 'PERMISSION_DENIED', 'authorization'],
    [404, 'NOT_FOUND', 'not_found'],
    [429, 'RESOURCE_EXHAUSTED', 'rate_limit'],
    [503, 'UNAVAILABLE', 'server'],
    [504, 'DEADLINE_EXCEEDED', 'timeout'],
    [200, 'PERMISSION_DENIED', 'authorization'],
  ] as const)('HTTP %s / %s 分类且凭据不进入错误或诊断', async (status, name, code) => {
    const { config, vault } = setup(status === 400 ? 'apiKey' : 'oauth');
    const error = { code: status === 200 ? 403 : status, status: name, message: `private detail ${secret}`,
      ...(status === 400 ? { details: [{ reason: 'API_KEY_INVALID' }] } : {}) };
    const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error }, { status, headers: { 'Retry-After': '8' } }));
    const failure = await new AiClient(transport).generate(requestSnapshot(config, 'story', vault), messages).catch((cause: unknown) => cause);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(safeAiError(failure)).toMatchObject({ code, ...(status === 429 ? { details: { retryAfterMs: 8000 } } : {}) });
    expect(safeAiError(failure).message).not.toContain('private detail');
    if (status === 401) expect(safeAiError(failure).message).toMatch(/渠道与密钥.*OAuth 访问令牌.*保存 AI 配置.*手动重试/);
    expect(JSON.stringify([safeAiError(failure), safeFailureDiagnostic(failure)])).not.toContain(secret);
  });

  it.each([
    ['stream_interrupted', []],
    ['authorization', [{ code: 401, status: 'UNAUTHENTICATED' }]],
    ['rate_limit', [{ error: { code: 429, status: 'RESOURCE_EXHAUSTED' } }]],
  ] as const)('已收到部分 SSE 正文后遇到 %s，报告失败且不重发', async (code, tail) => {
    const { config, vault } = setup();
    const transport = vi.fn<typeof fetch>().mockResolvedValue(sse(fragment, ...tail));
    const onDelta = vi.fn();
    await expect(new AiClient(transport).generate(requestSnapshot(config, 'story', vault), messages, { stream: true, onDelta }))
      .rejects.toMatchObject({ code });
    expect(onDelta.mock.calls).toEqual([['开头']]);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['MODEL_ARMOR', 'content_filter'],
    ['MALFORMED_FUNCTION_CALL', 'invalid_output'],
    ['UNEXPECTED_TOOL_CALL', 'invalid_output'],
    ['TOO_MANY_TOOL_CALLS', 'invalid_output'],
    ['MALFORMED_RESPONSE', 'invalid_output'],
  ])('Vertex 明确返回 %s 时，JSON 和 SSE 均报告实际结束原因', async (finishReason, code) => {
    const { config, vault } = setup();
    const packet = { candidates: [{ finishReason }] };
    for (const stream of [false, true]) {
      const client = new AiClient(async () => stream ? sse(packet) : Response.json(packet));
      const snapshot = requestSnapshot(config, 'story', vault);
      const failure = await client.generate(snapshot, messages, { stream }).catch((cause: unknown) => cause);
      expect(failure).toMatchObject({ code });
      expect(safeFailureDiagnostic(failure)?.finishReason).toBe(finishReason.toLowerCase());
    }
  });

  it('请求超时后中止传输', async () => {
    const { config, vault } = setup();
    const transport = vi.fn<typeof fetch>().mockImplementation(() => new Promise(() => {}));
    await expect(new AiClient(transport).generate(requestSnapshot(config, 'story', vault), messages, { timeoutSeconds: 0.01 }))
      .rejects.toMatchObject({ code: 'timeout' });
    expect(transport.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });
});
