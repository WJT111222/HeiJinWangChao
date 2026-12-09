import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel, saveAiConfig, type Protocol } from '../services/ai/configuration';
import { browserCredentials, CredentialVault } from '../services/ai/credentials';
import { failureDiagnosticSummary, readFailureDiagnostic } from '../services/ai/failureDiagnostic';
import type { ResponseBodyObservation } from '../services/ai/responseBodyObservation';
import { channelSnapshot } from '../services/ai/snapshot';
import { stageResponses } from '../services/ai/stageResponses';
import { feedbackSchema } from '../services/feedback/contract';
import { prepareErrorPayload } from '../services/feedback/report';
import { parsePartialWorld } from '../services/validation/partialOutputs';
import { createTurnDraft } from '../domain/drafts';
import { runtimeLogEvent } from '../ui/game/runtimeLog';
import { defaultSettings } from '../ui/settings/model';
import { game } from './fixtures/game';
import { requestFixtureStage } from './fixtures/stageRequest';

const hidden = 'SYNTH_PRIVATE_BLOB';
const oldKey = 'rotateFrontQ+/"rotateTailX';
const fragment = 'rotateFrontQ';
const messages = [{ role: 'user' as const, content: '合成请求' }];

function setup(protocol: Protocol = 'openai') {
  const memory = () => {
    const values = new Map<string, string>();
    return { getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); } };
  };
  const localStorage = memory(), sessionStorage = memory();
  vi.stubGlobal('window', { localStorage, sessionStorage });
  const config = defaultAiConfig();
  const channel = { ...newChannel(protocol), baseUrl: 'https://diag-p2.mock.invalid/v1', defaultModel: 'synthetic-diag' };
  const vault = new CredentialVault(sessionStorage, localStorage);
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: '' };
  saveAiConfig(localStorage, config);
  vault.set(channel.id, oldKey);
  return { config, channel, vault, snapshot: channelSnapshot(channel, vault) };
}

afterEach(() => {
  stageResponses.clear();
  vi.unstubAllGlobals();
});

function jsonError(error: object, status = 200) {
  return Response.json({ error }, { status });
}

function sseError(error: object) {
  return new Response('event: error\ndata: ' + JSON.stringify({ type: 'error', error }) + '\n\n',
    { headers: { 'content-type': 'text/event-stream' } });
}

async function fail(operation: Promise<unknown>) {
  return operation.then(() => { throw new Error('预期请求失败'); }, (error: unknown) => error);
}

function presentations(error: unknown, stage: 'story' | 'world' = 'story') {
  const diagnostic = readFailureDiagnostic(error)!;
  const entry = runtimeLogEvent(1, stage, 'failed', error);
  const result = [JSON.stringify(diagnostic), failureDiagnosticSummary(diagnostic), JSON.stringify(entry)];
  for (const content of [false, true]) for (const reasoning of [false, true]) for (const samples of [false, true]) {
    const preview = prepareErrorPayload([entry], stageResponses.getSnapshot(), { content, reasoning, samples })('');
    const serialized = JSON.stringify(feedbackSchema.parse(JSON.parse(JSON.stringify(preview))));
    result.push(JSON.stringify(preview), serialized);
  }
  return result;
}

describe.each([
  { protocol: 'openai', status: 400, stream: false },
  { protocol: 'anthropic', status: 200, stream: true },
  { protocol: 'gemini', status: 200, stream: false },
] as const)('$protocol 的异常响应', ({ protocol, status, stream }) => {
  it.each([
    'signature=' + hidden + '; upstream failure',
    'upstream failure; signature=' + hidden,
    'upstream failure; signature :\t' + hidden,
    "provider error: {'signature':'" + hidden + "'}",
    'provider error: thoughtSignature=' + hidden,
    'provider error: encrypted_content=' + hidden,
    "provider error: {'sig\\u006eature':'" + hidden,
    'provider error: ' + JSON.stringify({ message: JSON.stringify({ signature: hidden }) }),
    'provider error; hiddenReasoning = "' + hidden,
    'provider error; redacted_thinking: ' + hidden,
    'provider error; encrypted_reasoning:' + hidden,
    'provider error; "thoughtSignature"=',
  ])('从公开入口省略无法安全拆分的字段载荷 (%#)', async message => {
    const { snapshot } = setup(protocol);
    const fields = { code: 'rate_limit_error', message };
    const mock = vi.fn<typeof fetch>().mockResolvedValue(stream ? sseError(fields) : jsonError(fields, status));
    const observed: ResponseBodyObservation[] = [];
    const error = await fail(new AiClient(mock).generate(snapshot, messages, {
      stream, singleTransport: true, onResponseBody: value => observed.push(value),
    }));
    expect(mock).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(observed.at(-1)?.wireState).toBe('complete'));
    const diagnostic = readFailureDiagnostic(error);
    expect(diagnostic).toMatchObject({ httpStatus: status, upstreamClass: 'rate_limit',
      upstreamError: { code: 'rate_limit_error' } });
    for (const text of [...presentations(error), JSON.stringify(observed)]) expect.soft(text).not.toContain(hidden);
    expect(diagnostic?.upstreamError?.message).toBeUndefined();
    expect(JSON.stringify(observed)).not.toContain('provider error');
  });

  it.each(['Invalid signature', '推理签名校验失败', 'Upstream signature verification failed'])(
    '保留无载荷的说明 %s', async message => {
      const { snapshot } = setup(protocol);
      const error = await fail(new AiClient(vi.fn<typeof fetch>().mockResolvedValue(
        stream ? sseError({ code: 'rate_limit_error', message }) : jsonError({ code: 'rate_limit_error', message }, status),
      )).generate(snapshot, messages, { stream, singleTransport: true }));
      expect(readFailureDiagnostic(error)?.upstreamError?.message).toBe(message);
      expect(presentations(error)[1]).toContain(message);
    });
});

it.each([
  { mode: 'delete', protocol: 'openai', status: 400, stream: false, encode: (s: string) => s },
  { mode: 'replace', protocol: 'anthropic', status: 200, stream: true, encode: encodeURIComponent },
  { mode: 'delete', protocol: 'gemini', status: 200, stream: false, encode: (s: string) => JSON.stringify(s).slice(1, -1) },
] as const)('$protocol 在请求期间 $mode 后先遮蔽再截取', async ({ mode, protocol, status, stream, encode }) => {
  const { vault, channel, snapshot } = setup(protocol);
  const value = encode(oldKey);
  const short = '中'.repeat(80 - fragment.length) + value;
  const message = '界'.repeat(300 - fragment.length) + value;
  const mock = vi.fn<typeof fetch>(async (url, init) => {
    const header = new Headers(init?.headers);
    const sent = protocol === 'gemini' ? new URL(String(url)).searchParams.get('key') ?? header.get('x-goog-api-key')
      : protocol === 'anthropic' ? header.get('x-api-key') : header.get('authorization')?.slice(7);
    expect(sent).toBe(oldKey);
    if (mode === 'delete') vault.delete(channel.id); else vault.set(channel.id, 'replacement-synthetic-key');
    expect(browserCredentials()).not.toContain(oldKey);
    const fields = { code: short, type: short, status: short, message: 'rate limit ' + message.slice(11) };
    return stream ? sseError(fields) : jsonError(fields, status);
  });
  const temporary: ResponseBodyObservation[] = [];
  const error = await fail(new AiClient(mock).generate(snapshot, messages, {
    stream, singleTransport: true, onResponseBody: observation => temporary.push(observation),
  }));
  expect(mock).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(temporary.at(-1)?.wireState).toBe('complete'));
  const diagnostic = readFailureDiagnostic(error);
  expect(diagnostic).toMatchObject({ httpStatus: status, upstreamClass: 'rate_limit' });
  expect(diagnostic?.upstreamError?.message).toContain('rate limit');
  expect(diagnostic?.upstreamError?.code).toContain('中');
  for (const text of [...presentations(error), JSON.stringify(temporary)]) {
    expect.soft(text).not.toContain(fragment);
    expect.soft(text).not.toContain('rotateTailX');
  }
});

it.each([
  ['rate limit exceeded', 'rate_limit'], ['insufficient balance', 'quota'], ['context window exceeded', 'invalid_parameter'],
])('省略敏感说明仍维持 %s 分类和单次请求', async (description, upstreamClass) => {
  const { snapshot } = setup();
  const mock = vi.fn<typeof fetch>().mockResolvedValue(jsonError({ message: description + '; signature=' + hidden }));
  const error = await fail(new AiClient(mock).generate(snapshot, messages, { singleTransport: true }));
  expect(readFailureDiagnostic(error)).toMatchObject({ upstreamClass, httpStatus: 200, errorInBody: true });
  expect(readFailureDiagnostic(error)?.upstreamError?.message).toBeUndefined();
  expect(mock).toHaveBeenCalledOnce();
});

it('文学包装的工具参数从完整来源遮蔽请求期间失效的凭据', async () => {
  const { vault, channel, snapshot } = setup();
  const args = '{"content":"' + '中'.repeat(80 - 12 - fragment.length) + oldKey;
  const mock = vi.fn<typeof fetch>(async () => {
    vault.delete(channel.id);
    expect(browserCredentials()).not.toContain(oldKey);
    return Response.json({ choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [
      { id: 'synthetic-call', type: 'function', function: { name: 'deliver', arguments: args } },
    ] } }] });
  });
  const error = await fail(new AiClient(mock).generate(snapshot, messages, {
    stream: false, tavernType: 'normal', validateStoryOutputLimit: true, singleTransport: true,
  }));
  expect(mock).toHaveBeenCalledOnce();
  expect(readFailureDiagnostic(error)?.toolParse).toMatchObject({ reason: 'json_syntax' });
  for (const text of presentations(error)) expect.soft(text).not.toContain(fragment);
});

it('正文标签诊断隐藏横跨局部取样边界的请求凭据', async () => {
  const { config, channel, vault } = setup();
  const state = game(), draft = createTurnDraft(state.saveId, state.revision, 'p2-story', 'regular', '');
  const text = '<正文>' + '中'.repeat(20 - fragment.length) + oldKey;
  const mock = vi.fn<typeof fetch>(async () => {
    vault.delete(channel.id);
    return new Response('data: ' + JSON.stringify({ choices: [
      { delta: { content: text }, finish_reason: 'stop' },
    ] }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  });
  const error = await fail(requestFixtureStage({ stage: 'story', mode: 'regular', state, draft, userInput: '继续', settings: defaultSettings() },
    config, vault, {}, new AiClient(mock)));
  expect(mock).toHaveBeenCalledOnce();
  expect(readFailureDiagnostic(error)?.storyTags?.find(tag => tag.tag === '正文')).toMatchObject({ malformed: true });
  for (const printed of [...presentations(error), JSON.stringify(stageResponses.getSnapshot())])
    expect.soft(printed).not.toContain(fragment);
});

it('World 结构错误、命令偏移与 200 字符尾部均在遮蔽后取样', async () => {
  const state = game(), draft = createTurnDraft(state.saveId, state.revision, 'p2-world', 'regular', '');
  const field = '{"visibleHooks":["';
  const source = JSON.stringify({ visibleHooks: ['中'.repeat(80 - field.length - fragment.length) + oldKey],
    worldCommands: false, taskCommands: [], eventCommands: [] });
  const offset = JSON.stringify({ worldCommands: oldKey, taskCommands: [], eventCommands: [] });
  const schema = await fail(parsePartialWorld(source, state, draft, true, { secrets: [oldKey] }));
  const unknown = await fail(parsePartialWorld(offset, state, draft, true, { secrets: [oldKey] }));
  const invalid = await fail(parsePartialWorld('不含命令的说明 ' + oldKey + '界'.repeat(195), state, draft, true, { secrets: [oldKey] }));
  expect(readFailureDiagnostic(schema)?.worldCommandBlock?.reason).toBe('schema');
  expect(readFailureDiagnostic(unknown)?.worldCommandBlock?.reason).toBe('schema');
  expect.soft(readFailureDiagnostic(unknown)?.worldCommandBlock?.errorSample ?? '').not.toContain('rot');
  expect(readFailureDiagnostic(invalid)?.worldCommandBlock).toMatchObject({ reason: 'tag_missing', contentTail: expect.stringContaining('界') });
  for (const error of [schema, unknown, invalid]) for (const text of presentations(error, 'world')) {
    expect.soft(text).not.toContain(fragment);
    expect.soft(text).not.toContain('TailX');
  }
});
