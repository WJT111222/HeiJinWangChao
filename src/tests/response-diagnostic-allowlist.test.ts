import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel, type Protocol } from '../services/ai/configuration';
import { completeCreation } from '../services/ai/creationCompletion';
import { CredentialVault } from '../services/ai/credentials';
import { AiError } from '../services/ai/errors';
import { attachFailureDiagnostic, failureDiagnosticSummary, readFailureDiagnostic, scanStoryTags } from '../services/ai/failureDiagnostic';
import { MemoryObservation } from '../services/ai/memoryObservation';
import { channelSnapshot } from '../services/ai/snapshot';
import { stageResponses } from '../services/ai/stageResponses';
import { feedbackSchema } from '../services/feedback/contract';
import { prepareErrorPayload } from '../services/feedback/report';
import { parsePartialWorld } from '../services/validation/partialOutputs';
import { createTurnDraft } from '../domain/drafts';
import { newTrace, normalizeUpstream } from '../presets/tavern/upstream';
import { defaultSettings } from '../ui/settings/model';
import { memoryRuntimeLogEvent, runtimeLogEvent, type RuntimeLogStage } from '../ui/game/runtimeLog';
import { AuxiliaryModelResponse } from '../workflows/auxiliaryModelResponse';
import { game } from './fixtures/game';

const marker = 'synth-provider-private';
const credential = 'sk-fixture-only-secret';
const publicText = '用于测试的公开正文';
const publicThought = '用于测试的公开思考';
const messages = [{ role: 'user' as const, content: '合成输入' }];
const hidden = {
  signature: marker, redacted_thinking: marker, encrypted_content: marker,
  thoughtSignature: marker, unknownProviderField: marker,
};
const frame = (value: unknown) => 'data: ' + JSON.stringify(value) + '\n\n';

function sample(protocol: Protocol, streaming: boolean) {
  if (protocol === 'anthropic') return streaming
    ? { type: 'content_block_start', content_block: { ...hidden, type: 'thinking', thinking: publicThought } }
    : { ...hidden, stop_reason: 'end_turn', content: [{ type: 'text', text: publicText },
      { ...hidden, type: 'thinking', thinking: publicThought }, { type: 'redacted_thinking', data: marker }] };
  if (protocol === 'gemini') return { ...hidden, candidates: [{ finishReason: 'STOP', content: { parts: [
    { ...hidden, thought: true, text: publicThought }, { ...hidden, text: publicText },
  ] } }] };
  return { ...hidden, choices: [{ finish_reason: 'stop',
    [streaming ? 'delta' : 'message']: { ...hidden, content: publicText, reasoning_content: publicThought } }] };
}

function transport(protocol: Protocol, response: Response) {
  const store = { getItem: () => credential, setItem() {}, removeItem() {} };
  const vault = new CredentialVault(store, store), config = defaultAiConfig();
  const channel = { ...newChannel(protocol), baseUrl: 'https://diagnostics.mock.invalid/v1', defaultModel: 'mock-model' };
  config.channels = [channel]; config.routes.story = { channelId: channel.id, modelId: '' };
  const send = vi.fn<typeof fetch>().mockResolvedValue(response);
  return { client: new AiClient(send), send, vault, config, channel };
}

async function failure(operation: Promise<unknown>) {
  return operation.then(() => { throw new Error('预期请求失败'); }, (error: unknown) => error);
}

function assertPrivateFieldsExcluded(error: unknown, logStage: RuntimeLogStage, memory?: MemoryObservation) {
  const diagnostic = readFailureDiagnostic(error)!;
  const row = memory
    ? memoryRuntimeLogEvent(1, 'synthetic-save-ref', memory.failed((error as AiError).code, error))
    : runtimeLogEvent(1, logStage, 'failed', error);
  const preview = prepareErrorPayload([row], stageResponses.getSnapshot(), { content: true, reasoning: true, samples: true })('');
  const report = JSON.stringify(feedbackSchema.parse(preview));
  for (const output of [JSON.stringify(diagnostic), failureDiagnosticSummary(diagnostic), report]) {
    expect(output).not.toMatch(/signature|redacted_thinking|encrypted_content|unknownProviderField|synth-provider-private|sk-fixture-only-secret/i);
  }
  return diagnostic;
}

afterEach(() => stageResponses.clear());

describe.each(['anthropic', 'openai', 'gemini'] as const)('%s 全阶段的响应诊断', protocol => {
  it.each(['story', 'entities', 'variables', 'world', 'memory', 'phone', 'theater', 'imagePrompt', 'blackbook', 'systemShop', 'creation'] as const)(
    '%s 安全处理异常 JSON、SSE 与 HTTP 200 错误对象', async stage => {
      const streaming = stage !== 'memory' && stage !== 'blackbook' && stage !== 'systemShop' && stage !== 'creation';
      for (const mode of ['json-invalid', 'sse-invalid', 'sse-error', 'structured-error'] as const) {
        const sse = mode === 'sse-invalid' || mode === 'sse-error';
        const headers = { 'content-type': sse ? 'text/event-stream' : 'application/json' };
        const providerError = JSON.stringify({ ...hidden, error: {
          ...hidden, code: 'rate_limit_error', message: '正常限流说明 Bearer not-real-bearer ' + credential,
        } });
        const raw = mode === 'json-invalid' ? JSON.stringify(sample(protocol, false)).slice(0, -1)
          : mode === 'sse-invalid' ? 'event: error\ndata: ' + JSON.stringify(sample(protocol, true)).slice(0, -1) + '\n\n'
            : mode === 'sse-error' ? frame(sample(protocol, true)) + 'event: error\ndata: ' + providerError + '\n\n'
              : providerError;
        const a = transport(protocol, new Response(raw, { headers }));
        const abort = new AbortController();
        let operation: Promise<unknown>;
        let auxiliary: AuxiliaryModelResponse | undefined, memory: MemoryObservation | undefined;
        if (stage === 'creation') operation = completeCreation({
          kind: 'appearance', person: {name: '合成角色', age: '30', gender: '女性'}, appearance: '合成外貌',
        }, a.config, a.vault, { signal: abort.signal }, a.client);
        else if (stage === 'blackbook' || stage === 'systemShop') {
          auxiliary = new AuxiliaryModelResponse({ state: game(), instance: null, settings: defaultSettings(),
            vault: a.vault, config: a.config }, stage === 'blackbook' ? 'blackbook-refresh' : 'system-shop-refresh');
          operation = auxiliary.generate(a.client, messages, abort.signal);
        } else {
          const snapshot = channelSnapshot(a.channel, a.vault, undefined, stage);
          if (stage === 'memory') {
            memory = new MemoryObservation('synthetic-save-ref', 'short');
            memory.route(snapshot, [credential], []);
          }
          operation = a.client.generate(snapshot, messages, {
            stream: streaming && sse, singleTransport: true, ...memory?.begin(),
          });
        }
        const error = await failure(operation);
        expect(error).toBeInstanceOf(AiError);
        const expectedCode = mode === 'structured-error' || sse && streaming ? 'rejected' : 'invalid_json';
        expect(error).toMatchObject({ code: expectedCode });
        expect(a.send).toHaveBeenCalledOnce();
        if (auxiliary) {
          auxiliary.fail(error as Error, stage === 'blackbook' ? { blackbook: { step: 'request' } } : { systemShopStep: 'request' }, false);
          await vi.waitFor(() => expect(stageResponses.getSnapshot()[0]?.wireState).toBe('complete'));
          expect(JSON.stringify(stageResponses.getSnapshot()[0])).not.toMatch(/signature|encrypted_content|unknownProviderField|synth-provider-private/i);
          if (mode === 'sse-error') expect(stageResponses.getSnapshot()[0]?.wireBody).toContain('正常限流说明');
        }
        const logStage = stage === 'blackbook' ? 'blackbook-refresh' : stage === 'systemShop' ? 'system-shop-refresh'
          : ['entities', 'variables', 'world', 'memory'].includes(stage)
          ? stage as 'entities' | 'variables' | 'world' | 'memory' : 'story';
        const diagnostic = assertPrivateFieldsExcluded(error, logStage, memory);
        expect(diagnostic.httpStatus).toBe(200);
        if (mode === 'structured-error' || mode === 'sse-error' && streaming)
          expect(diagnostic.upstreamError?.message).toContain('正常限流说明');
        else expect(diagnostic.upstreamError?.sample).toBeUndefined();
      }
    });

  it('公共正文与独立推理仍按原协议观察', async () => {
    const a = transport(protocol, Response.json(sample(protocol, false)));
    const snapshot = channelSnapshot(a.channel, a.vault, undefined, 'story');
    const onRawTextDelta = vi.fn(), onNativeReasoningDelta = vi.fn();
    await expect(a.client.generate(snapshot, messages, { onRawTextDelta, onNativeReasoningDelta }))
      .resolves.toMatchObject({ text: publicText, nativeReasoning: publicThought });
    expect(onRawTextDelta).toHaveBeenCalledExactlyOnceWith(publicText);
    expect(onNativeReasoningDelta).toHaveBeenCalledExactlyOnceWith(publicThought);
  });
});

it('正文标签、命令块、工具参数片段在截取前检查整个来源', async () => {
  const malformedStory = '<正文>sk-' + 'synthetic-secret-fragment-'.repeat(3) + '＜正文 >' + JSON.stringify(hidden);
  const story = new AiError('invalid_output');
  attachFailureDiagnostic(story, { storyTags: scanStoryTags(malformedStory) });
  const state = game(), draft = createTurnDraft(state.saveId, state.revision, 'safe-diagnostic-turn', 'regular', '行动', false, false, false);
  const world = await failure(parsePartialWorld(`<命令>{"worldCommands":[],"signature":"${marker}","taskCommands":[@]}</命令>`, state, draft));
  const toolArgs = JSON.stringify({ content: 'Bearer not-real-tool', ...hidden }).slice(0, -1);
  const tool = await failure(normalizeUpstream(Response.json({ choices: [{ message: { tool_calls: [{
    id: 'fixture', function: { name: 'deliver', arguments: toolArgs },
  }] }, finish_reason: 'tool_calls' }] }), 'openai', false, new AbortController().signal, newTrace(), 'deliver', ['content']));
  const storyDiag = assertPrivateFieldsExcluded(story, 'story');
  const worldDiag = assertPrivateFieldsExcluded(world, 'world');
  const toolDiag = assertPrivateFieldsExcluded(tool, 'story');
  expect(JSON.stringify(storyDiag)).not.toContain('synthetic-secret-fragment');
  expect(storyDiag.storyTags?.find(tag => tag.tag === '正文')).toMatchObject({ malformed: true });
  expect(worldDiag.worldCommandBlock?.reason).toBe('json_syntax');
  expect(toolDiag.toolParse?.reason).toBe('json_syntax');
});

it('编号之外的未知嵌套对象不冒充供应商错误字段', async () => {
  const a = transport('openai', Response.json({ error: { unknownProviderField: { message: marker } } }));
  const error = await failure(a.client.generate(channelSnapshot(a.channel, a.vault), messages));
  const diagnostic = assertPrivateFieldsExcluded(error, 'story');
  expect(diagnostic).toMatchObject({ upstreamClass: 'unknown', errorInBody: true });
  expect(diagnostic.upstreamError).toBeUndefined();
});

it.each([
  JSON.stringify({
    message: JSON.stringify({ signature: marker, encrypted_content: marker }),
  }),
  'Upstream error\nsignature: ' + marker,
])('错误消息里的私有载荷不进入诊断，已知错误码仍能分类 (%#)', async message => {
  const a = transport('openai', Response.json({ error: { code: 'rate_limit_error', message } }));
  const error = await failure(a.client.generate(channelSnapshot(a.channel, a.vault), messages));
  const diagnostic = assertPrivateFieldsExcluded(error, 'story');
  expect(diagnostic).toMatchObject({ upstreamClass: 'rate_limit', upstreamError: { code: 'rate_limit_error' } });
  expect(diagnostic.upstreamError?.message).toBeUndefined();
});
