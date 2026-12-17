import { describe, expect, it, vi } from 'vitest';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel, type Protocol } from '../services/ai/configuration';
import { credentialId, CredentialVault } from '../services/ai/credentials';
import { safeFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { payloadMessages, requestInspections } from '../services/ai/inspection';
import { requestSnapshot } from '../services/ai/snapshot';

const messages = [
  { role: 'system', content: '以第一人称写日记。' },
  { role: 'user', content: '刚下班，在回家的路上。' },
] as const;
const original = '\r\n　　好困。\r\n\r\n  明天再写吧。  \n';
const secret = 'synthetic-diary-secret';
function setup(protocol: Protocol = 'openai', auth: 'apiKey' | 'oauth' = 'oauth') {
  const config = defaultAiConfig();
  const story = newChannel(), diary = newChannel(protocol);
  if (protocol === 'vertex') diary.vertex = { auth, projectId: 'sample-project', location: 'global' };
  diary.compatibility.jsonMode = true;
  diary.parameters = { temperature: 0.5, maxOutputTokens: 4096 };
  config.channels = [story, diary];
  config.routes.story = { channelId: story.id, modelId: 'story-model' };
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  };
  const vault = new CredentialVault(storage, storage);
  vault.set(credentialId(story), 'synthetic-story-secret');
  vault.set(credentialId(diary), secret);
  return { config, diary, vault };
}

const google = { candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, text: '思考' }, { text: original }] } }] };
const chat = { choices: [{ finish_reason: 'stop', message: { content: original, reasoning_content: '思考' } }] };
const claude = { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '思考' }, { type: 'text', text: original }] };
describe('伴侣日记的独立文本请求', () => {
  it.each([
    ['openai', 'apiKey', 'Authorization', '/chat/completions', chat],
    ['deepseek', 'apiKey', 'Authorization', '/chat/completions', chat],
    ['anthropic', 'apiKey', 'x-api-key', '/messages', claude],
    ['gemini', 'apiKey', 'x-goog-api-key', '/models/diary-model:generateContent', google],
    ['vertex', 'oauth', 'Authorization', '/projects/sample-project/locations/global/publishers/google/models/diary-model:generateContent', google],
    ['vertex', 'apiKey', 'x-goog-api-key', '/v1/publishers/google/models/diary-model:generateContent', google],
  ] as const)('%s %s 使用独立模型并保留排版，不回传调试内容', async (protocol, auth, header, path, result) => {
    const { config, diary, vault } = setup(protocol, auth);
    config.routes.diary = { mode: 'independent', channelId: diary.id, modelId: 'diary-model' };
    const snapshot = requestSnapshot(config, 'diary', vault);
    const inspections = requestInspections.getSnapshot();
    const debug = vi.fn(), send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(result));
    const response = await new AiClient(send).generate(snapshot, messages, {
      recordInspection: true, onResponseBody: debug, onRawResponse: debug, onRawTextDelta: debug,
      onNativeReasoningDelta: debug, onResponseDiagnostics: debug,
    });
    expect(response).toMatchObject({ text: original, model: 'diary-model', protocol });
    expect(requestInspections.getSnapshot()).toBe(inspections);
    expect(debug).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0];
    expect(String(url).endsWith(path)).toBe(true);
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store' });
    expect(new Headers(init?.headers).get(header)).toBe(header === 'Authorization' ? 'Bearer ' + secret : secret);
    expect(JSON.stringify([config, snapshot, url, init?.body, response])).not.toContain(secret);
    const body = JSON.parse(String(init?.body));
    expect(payloadMessages(body, protocol)).toEqual(messages);
    expect(body).not.toHaveProperty('response_format');
    if (result === google) expect(body.generationConfig).toEqual({ temperature: 0.5, maxOutputTokens: 4096 });
    else expect(body).toMatchObject({ stream: false, model: 'diary-model', temperature: 0.5,
      [protocol === 'openai' ? 'max_completion_tokens' : 'max_tokens']: 4096 });
  });

  it('跟随正文时只继承渠道和模型，分离上游思考后保留日记首行缩进', async () => {
    const { config, vault } = setup();
    const snapshot = requestSnapshot(config, 'diary', vault);
    expect(snapshot).toMatchObject({ stage: 'diary', model: 'story-model', useCot: false });
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      choices: [{ finish_reason: 'stop', message: { content: '<think>思考</think>' + original } }],
    }));
    const reply = await new AiClient(send).generate(snapshot, messages);
    expect(reply.text).toBe(original);
    expect(new Headers(send.mock.calls[0][1]?.headers).get('Authorization')).toBe('Bearer synthetic-story-secret');
  });

  it.each([
    ['empty', 200, { choices: [{ finish_reason: 'stop', message: { content: '\n　\t ' } }] }],
    ['output_limit', 200, { choices: [{ finish_reason: 'length', message: { content: original } }] }],
    ['rejected', 200, { error: { message: original + secret } }],
    ['rejected', 400, { error: { message: original + secret } }],
    ['rate_limit', 429, { error: { message: original + secret } }],
  ] as const)('%s HTTP %i 只发一次请求，不缓存失败原文或凭据', async (code, status, result) => {
    const { config, vault, diary } = setup();
    config.routes.diary = { mode: 'independent', channelId: diary.id, modelId: 'diary-model' };
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json(result, { status }));
    const inspections = requestInspections.getSnapshot();
    const failure = await new AiClient(send).generate(requestSnapshot(config, 'diary', vault), messages).catch(error => error);
    expect(failure).toMatchObject({ code });
    expect(send).toHaveBeenCalledTimes(1);
    expect(requestInspections.getSnapshot()).toBe(inspections);
    const diagnostic = safeFailureDiagnostic(failure);
    expect(diagnostic).toMatchObject({ httpStatus: status, protocol: 'openai' });
    expect(diagnostic).not.toHaveProperty('upstreamError');
    const exposed = JSON.stringify([failure, diagnostic]);
    expect(exposed).not.toContain('明天再写吧');
    expect(exposed).not.toContain(secret);
  });

  it.each([
    ['openai', 200, { code: 'context_length_exceeded', message: '' }],
    ['deepseek', 400, { type: 'invalid_request_error', message: "This model's maximum context length is 65536 tokens." }],
    ['anthropic', 400, { type: 'invalid_request_error', message: 'prompt is too long: 224000 tokens > 200000 maximum' }],
    ['gemini', 400, { code: 400, status: 'INVALID_ARGUMENT', message: 'The input token count (1049000) exceeds the maximum number of tokens allowed (1048576).' }],
    ['vertex', 400, { code: 400, status: 'INVALID_ARGUMENT', message: 'The input token count (1049000) exceeds the maximum number of tokens allowed (1048576).' }],
  ] as const)('%s HTTP %i 日记只保留上下文超限分类，不重发或暴露上游文本', async (protocol, status, error) => {
    const { config, diary, vault } = setup(protocol);
    config.routes.diary = { mode: 'independent', channelId: diary.id, modelId: 'diary-model' };
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      error: { ...error, message: error.message + original + secret },
    }, { status }));
    const failure = await new AiClient(send).generate(requestSnapshot(config, 'diary', vault), messages).catch(error => error);
    expect(failure).toMatchObject({ code: 'rejected' });
    expect(send).toHaveBeenCalledTimes(1);
    const diagnostic = safeFailureDiagnostic(failure);
    expect(diagnostic).toMatchObject({ httpStatus: status, protocol, upstreamClass: 'context_limit' });
    expect(diagnostic).not.toHaveProperty('upstreamError');
    expect(JSON.stringify([failure, diagnostic])).not.toContain('明天再写吧');
    expect(JSON.stringify([failure, diagnostic])).not.toContain(secret);
  });

  it.each(['direct', 'relay'] as const)('沿用玩家指定的 %s 线路，不探测、不重放失败的日记 POST', async route => {
    const { config, vault, diary } = setup();
    diary.baseUrl = 'https://open.bigmodel.cn/api/paas/v4';
    diary.generationRoute = route;
    config.routes.diary = { mode: 'independent', channelId: diary.id, modelId: 'diary-model' };
    const origin = 'https://game.example';
    const target = diary.baseUrl + '/chat/completions';
    vi.stubGlobal('window', { location: new URL(origin) });
    vi.stubGlobal('localStorage', { getItem: () => null });
    try {
      const send = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
      await expect(new AiClient(send).generate(requestSnapshot(config, 'diary', vault), messages, {
        automaticRelay: true,
      })).rejects.toMatchObject({ code: 'network' });
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][0]).toBe(route === 'direct' ? target : origin + '/api/ai-relay?target=' + encodeURIComponent(target));
      expect(send.mock.calls[0][1]?.method).toBe('POST');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('取消日记请求后不再发送', async () => {
    const { config, vault } = setup();
    const send = vi.fn<typeof fetch>(), cancel = new AbortController();
    cancel.abort();
    await expect(new AiClient(send).generate(requestSnapshot(config, 'diary', vault), messages,
      { signal: cancel.signal })).rejects.toMatchObject({ code: 'cancelled' });
    expect(send).not.toHaveBeenCalled();
  });
});
