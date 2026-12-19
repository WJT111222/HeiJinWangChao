import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSystemConfig } from '../domain/systemFlow/templates';
import { AiClient } from '../services/ai/client';
import { completeCreation, type CreationCompletionInput } from '../services/ai/creationCompletion';
import { defaultMaxOutputTokens, ProtocolSchema, type Protocol } from '../services/ai/configuration';
import { credentialId } from '../services/ai/credentials';
import { requestInspections, setCreationInspectionEnabled } from '../services/ai/inspection';
import { stageResponses } from '../services/ai/stageResponses';
import { talentAi } from './fixtures/talentAi';

const person = { name: '林舟', age: '30', gender: '女性' };
const background = { kind: 'background', person, background: '她在旧书店长大。', profession: '修复师', personality: '谨慎' } as const;
const completeText = '她在旧书店帮忙修补书页，后来成了档案修复师。';

function setup(protocol: Protocol, max?: number, model = 'creation-mock') {
  const { config, vault } = talentAi(protocol);
  const [channel] = config.channels;
  channel.baseUrl = 'https://creation-budget.mock.invalid/v1';
  if (protocol === 'vertex') channel.vertex = { auth: 'oauth', projectId: 'test-project', location: 'global' };
  vault.set(credentialId(channel), 'creation-budget-credential');
  config.routes.story.modelId = model;
  if (max === undefined) delete channel.parameters.maxOutputTokens;
  else channel.parameters.maxOutputTokens = max;
  const sent: { budget?: number; body: Record<string, unknown>; path: string }[] = [];
  const run = (response: (limit?: number, signal?: AbortSignal | null) => Response | Promise<Response>,
    input: CreationCompletionInput = background, timeoutSeconds?: number) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      const body = JSON.parse(String(init?.body));
      const budget = body.generationConfig?.maxOutputTokens ?? body.max_completion_tokens ?? body.max_tokens;
      sent.push({ budget, body, path: new URL(String(url)).pathname });
      return response(budget, init?.signal);
    });
    return completeCreation(input, config, vault, { signal: new AbortController().signal, timeoutSeconds }, new AiClient(fetch));
  };
  return { sent, run };
}

function reply(protocol: Protocol, text: string, thoughtTokens = 0, limited = false) {
  const thought = '公开思考，不能作为补全正文。';
  return Response.json(protocol === 'gemini' || protocol === 'vertex' ? {
    candidates: [{ finishReason: limited ? 'MAX_TOKENS' : 'STOP', content: { parts: [
      ...(thoughtTokens ? [{ text: thought, thought: true }] : []), ...(text ? [{ text }] : []),
    ] } }],
    usageMetadata: { thoughtsTokenCount: thoughtTokens, candidatesTokenCount: text ? 57 : 0 },
  } : protocol === 'anthropic' ? {
    stop_reason: limited ? 'max_tokens' : 'end_turn',
    content: [...(thoughtTokens ? [{ type: 'thinking', thinking: thought }] : []), ...(text ? [{ type: 'text', text }] : [])],
    usage: { output_tokens: limited ? 4096 : thoughtTokens + 57 },
  } : {
    choices: [{ finish_reason: limited ? 'length' : 'stop', message: { content: text || null, ...(thoughtTokens ? { reasoning_content: thought } : {}) } }],
    usage: { completion_tokens: limited ? 4096 : thoughtTokens + 57, completion_tokens_details: { reasoning_tokens: thoughtTokens } },
  });
}

beforeEach(() => { requestInspections.clear(); stageResponses.clear(); });
afterEach(() => { vi.unstubAllGlobals(); requestInspections.clear(); stageResponses.clear(); });

it.each(ProtocolSchema.options.flatMap(protocol => [4096, 8192, 32768, undefined].map(max => [protocol, max] as const)))(
  '%s 渠道的 %s 输出预算直接进入实际请求',
  async (protocol, max) => {
    const { sent, run } = setup(protocol, max);
    await expect(run(() => reply(protocol, completeText))).resolves.toEqual({ kind: 'background', text: completeText });
    expect(sent.map(row => row.budget)).toEqual([max ?? defaultMaxOutputTokens]);
  },
);

it.each([
  ['pg-gemini-helium', 4039, '缺少结尾的背景片段。'],
  ['pg-gemini-4-hydrogen', 4096, ''],
] as const)('%s 模拟 HTTP 200 与 4096 Token 终止，渠道允许时继续产出完整背景', async (model, thought, partial) => {
  const limited = setup('openai', 4096, model);
  const allowed = setup('openai', 8192, model);
  const respond = (max?: number) => max === 4096 ? reply('openai', partial, thought, true) : reply('openai', completeText, 5000);
  await expect(limited.run(respond)).rejects.toMatchObject({ code: 'output_limit',
    ...(partial ? {} : { details: { fieldPath: 'creation.reasoning_output_limit' } }),
  });
  const result = await allowed.run(respond).then(value => value, error => ({ code: error.code }));
  expect({ sent: allowed.sent.map(row => row.budget), result }).toEqual({
    sent: [8192], result: { kind: 'background', text: completeText },
  });
});

const talent = { name: '观微', coreDomain: '观察', mechanismName: '辨别细节', introduction: '熟悉货运单据。',
  mechanism: '比较签收日期。', longTermImpact: '积累同行信任。', boundary: '需要原始凭据。' };
const jobs: [CreationCompletionInput, string][] = [
  [background, completeText],
  [{ kind: 'appearance', person, appearance: '' }, completeText],
  [{ kind: 'personality', person, personality: '' }, completeText],
  [{ kind: 'city', person, cityName: '港城', cityRegion: '海边', cityIntro: '' }, completeText],
  [{ kind: 'worldview', person, action: 'draft', cityName: '港城', cityDescription: '', era: '',
    profession: '', background: '', opening: '', companion: '', brief: '' }, completeText],
  [{ kind: 'system', person, config: createSystemConfig('custom'), city: '港城', profession: '', background: '' },
    JSON.stringify({ name: '仓库账簿' })],
  [{ kind: 'profession', person, profession: '仓管员', professionDescription: '', professionSkills: '', professionLongTermImpact: '' },
    JSON.stringify({ professionDescription: '管理单据', professionSkills: ['清点'], professionLongTermImpact: '熟悉货源' })],
  [{ kind: 'companion', person, brief: '旧识', city: '港城', profession: '', background: '',
    companion: { name: '', age: '', identity: '', relationship: '', appearance: '', personality: '', skills: '', background: '' } },
    JSON.stringify({ name: '顾舟' })],
  [{ kind: 'talent', person, action: 'regenerate', draft: talent, idea: '观察', city: '', profession: '', era: '', background: '', worldview: '' },
    JSON.stringify(talent)],
];
it.each(ProtocolSchema.options)('%s 的九类入口共用渠道预算，每次实际发送都有独立项目与响应', async protocol => {
  const { sent, run } = setup(protocol, 8192);
  for (const [input, text] of jobs) {
    await expect(run(() => reply(protocol, text), input)).resolves.toMatchObject({ kind: input.kind });
    const [request] = requestInspections.getSnapshot();
    expect(request).toMatchObject({ scope: { kind: 'creation', creationKind: input.kind }, status: 'received',
      route: { protocol }, outputTokenLimit: 8192 });
    expect(request.body).toEqual(sent.at(-1)?.body);
    expect(stageResponses.getSnapshot()[0]).toMatchObject({ id: request.scope?.responseId, stage: 'creation',
      status: 'validated', text, diagnostics: { httpStatus: 200, complete: true } });
  }
  expect(sent.map(row => row.budget)).toEqual(Array(9).fill(8192));
  expect(stageResponses.getSnapshot()).toHaveLength(6);
});

it.each(ProtocolSchema.options)('%s 保留长度终止原因，并区分空响应和有证据的思考耗尽', async protocol => {
  const { run, sent } = setup(protocol, 4096);
  await expect(run(() => reply(protocol, '', 4096, true))).rejects.toMatchObject({
    code: 'output_limit', details: { fieldPath: 'creation.reasoning_output_limit' },
  });
  expect(stageResponses.getSnapshot()[0]).toMatchObject({
    status: 'failed', nativeReasoning: '公开思考，不能作为补全正文。',
    diagnostics: { finishReasons: [protocol === 'gemini' || protocol === 'vertex' ? 'MAX_TOKENS'
      : protocol === 'anthropic' ? 'max_tokens' : 'length'] },
  });
  await expect(run(() => reply(protocol, '', 0))).rejects.toMatchObject({ code: 'empty' });
  await expect(run(() => reply(protocol, '仍未写完', 4039, true))).rejects.toMatchObject({ code: 'output_limit', details: undefined });
  expect(sent).toHaveLength(3);
});

it('缺少明确结束证据时不猜截断，并分别记录 JSON、协议、内容结构、读取失败和超时', async () => {
  const { run, sent } = setup('openai', 4096);
  await expect(run(() => Response.json({ choices: [{ message: { content: null, reasoning_content: '思考' } }],
    usage: { completion_tokens: 4096 } }))).rejects.toMatchObject({ code: 'empty' });
  await expect(run(() => Response.json({ choices: [{ finish_reason: 'unexpected_gateway_value', message: { content: '未确认结果' } }] })))
    .rejects.toMatchObject({ code: 'stream_interrupted', details: { fieldPath: 'creation.protocol_finish' } });
  expect(stageResponses.getSnapshot()[0].diagnostics?.finishReasons).toEqual(['unrecognized']);
  await expect(run(() => Response.json({ unrelated: true }))).rejects.toMatchObject({ code: 'invalid_json' });
  await expect(run(() => new Response('<html>gateway</html>'))).rejects.toMatchObject({ code: 'invalid_json' });
  await expect(run(() => new Response(''))).rejects.toMatchObject({ code: 'empty' });
  await expect(run(() => reply('openai', '{缺少结构}'))).rejects.toMatchObject({ code: 'invalid_output' });
  expect(requestInspections.getSnapshot()[0]).toMatchObject({ status: 'failed', errorCode: 'invalid_output' });
  await expect(run(() => new Response(new ReadableStream({ pull: controller => controller.error(new TypeError('mock read failure')) }))))
    .rejects.toMatchObject({ code: 'stream_interrupted', details: { fieldPath: 'creation.transport' } });
  await expect(run((_limit, signal) => new Promise((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
  }), background, 1)).rejects.toMatchObject({ code: 'timeout' });
  expect(requestInspections.getSnapshot()[0]).toMatchObject({ status: 'failed', errorCode: 'timeout' });
  expect(sent).toHaveLength(8);
});

it('请求与响应脱敏，复用容量限制，关闭后只保存偏好', async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); } });
  const { run, sent } = setup('openai');
  await expect(run(() => reply('openai', '错误回显 creation-budget-credential'), {
    ...background, background: 'api_key: local-credential-fixture',
  })).rejects.toMatchObject({ code: 'invalid_output' });
  await vi.waitFor(() => expect(stageResponses.getSnapshot()[0].wireState).toBe('complete'));
  expect(JSON.stringify([requestInspections.getSnapshot(), stageResponses.getSnapshot()])).not.toMatch(
    /creation-budget-credential|local-credential-fixture/,
  );
  for (let i = 0; i < 13; i++) await run(() => reply('openai', completeText));
  expect(requestInspections.getSnapshot()).toHaveLength(12);
  expect(stageResponses.getSnapshot()).toHaveLength(6);
  expect(storage.size).toBe(0);
  setCreationInspectionEnabled(false);
  requestInspections.clearCreation();
  stageResponses.clearCreation();
  await run(() => reply('openai', completeText));
  await expect(run(() => reply('openai', '', 0))).rejects.toMatchObject({ code: 'empty' });
  expect(requestInspections.getSnapshot()).toEqual([]);
  expect(stageResponses.getSnapshot()).toEqual([]);
  expect([...storage.values()]).toEqual(['off']);
  expect(sent).toHaveLength(16);
});
