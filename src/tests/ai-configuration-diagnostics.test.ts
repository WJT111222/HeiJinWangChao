import { describe, expect, it } from 'vitest';
import { defaultAiConfig, newChannel, parseAiConfig, readAiConfig } from '../services/ai/configuration';
import { configRules, configTarget, safeConfigDiagnostic } from '../services/ai/configDiagnostic';
import { CredentialVault } from '../services/ai/credentials';
import { AiError } from '../services/ai/errors';
import { channelSnapshot, requestSnapshot, selectedModelRoute } from '../services/ai/snapshot';
import { feedbackSchema } from '../services/feedback/contract';
import { prepareErrorPayload } from '../services/feedback/report';
import { runtimeLogEvent } from '../ui/game/runtimeLog';
import { captureRunInputs } from '../workflows/stageRetry';
import { defaultSettings } from '../ui/settings/model';

const secret = 'private-credential';
function vault(value: string | null = secret) {
  const storage = { getItem: () => value, setItem() {}, removeItem() {} };
  return new CredentialVault(storage, storage);
}
function setup() {
  const config = defaultAiConfig();
  const channel = newChannel();
  Object.assign(channel, { id: 'private-id', name: 'private-name', baseUrl: 'https://private-url.invalid' });
  config.channels.push(channel);
  config.routes.story = { channelId: channel.id, modelId: 'private-handwritten-model' };
  return { config, channel };
}
function failure(run: () => unknown) {
  try { run(); } catch (error) {
    if (!(error instanceof AiError)) throw error;
    const diagnostic = safeConfigDiagnostic(error.details);
    expect(diagnostic).toBeDefined();
    expect(error.message).toContain(configRules[diagnostic!.configRule]);
    expect(error.message).toContain('请前往「设置 → ');
    expect(error.message + JSON.stringify(error)).not.toMatch(/private-|https:|Zod|Authorization|字段：/);
    return error;
  }
  throw new Error('应当按原有校验拒绝');
}

describe('文档及渠道配置诊断', () => {
  it('区分存储不可读、非法 JSON、格式不兼容和未配置，不清除本地数据', () => {
    for (const [raw, configRule, fieldPath = 'aiConfig'] of [['{private-', 'json_invalid'], ['null', 'config_invalid'],
      ['{"version":2}', 'config_invalid'], ['{"version":1,"channels":[],"routes":null}', 'config_invalid', 'routes']]) {
      const error = failure(() => readAiConfig({ getItem: () => raw }, 'world'));
      expect(error.details).toEqual({ configStage: 'global', configRule, fieldPath });
      expect(error.message).toContain('全局 AI 配置');
    }
    expect(failure(() => readAiConfig({ getItem() { throw Error(secret); } })).details?.configRule).toBe('storage_unavailable');
    const empty = readAiConfig({ getItem: () => null });
    expect(empty).toEqual(defaultAiConfig());
    expect(failure(() => requestSnapshot(empty, 'story', vault())).details?.configRule).toBe('channels_empty');
  });

  it.each([
    [{ baseUrl: '' }, 'base_url_missing', 'channel.baseUrl'],
    [{ baseUrl: 'https://private-url.invalid?key=private-credential' }, 'base_url_invalid', 'channel.baseUrl'],
    [{ baseUrl: 'invalid' }, 'base_url_invalid', 'channel.baseUrl'],
    [{ name: '' }, 'channel_name', 'channel.name'],
    [{ protocol: 'private-protocol' }, 'protocol_invalid', 'channel.protocol'],
    [{ parameters: { temperature: -1 } }, 'temperature_invalid', 'channel.parameters.temperature'],
    [{ parameters: { maxOutputTokens: 1000001 } }, 'output_tokens_invalid', 'channel.parameters.maxOutputTokens'],
    [{ parameters: { maxOutputTokens: 1.2 } }, 'output_tokens_invalid', 'channel.parameters.maxOutputTokens'],
    [{ parameters: null }, 'parameters_invalid', 'channel.parameters'],
    [{ compatibility: {} }, 'compatibility_invalid', 'channel.compatibility'],
    [{ defaultModel: ' private-model' }, 'model_whitespace', 'channel.defaultModel'],
    [{ defaultModel: 'private-\u200bmodel' }, 'model_invalid', 'channel.defaultModel'],
    [{ 'private-extra-field': 'private-value' }, 'channel_invalid', 'channel'],
  ] as const)('配置和请求快照均映射为 %j → %s', (patch, configRule, fieldPath) => {
    const { config, channel } = setup();
    Object.assign(channel, patch);
    const details = failure(() => requestSnapshot(config, 'world', vault())).details;
    expect(details).toMatchObject({ configRule, fieldPath, configStage: 'world', configSource: 'story', routeMode: 'follow' });
    expect(failure(() => channelSnapshot(channel, vault())).details).toMatchObject({ configRule, fieldPath });
    expect(configTarget(safeConfigDiagnostic(details)!)).toEqual({ page: 'channels', source: 'story' });
  });

  it('渠道重复或无法唯一归属时不猜测阶段，单一来源可定位', () => {
    const { config, channel } = setup();
    config.channels.push({ ...channel });
    expect(failure(() => parseAiConfig(config)).details).toEqual({
      configStage: 'global', configRule: 'duplicate_channel', fieldPath: 'channels',
    });
    config.channels.pop();
    channel.parameters.temperature = 4;
    expect(failure(() => parseAiConfig(config)).details?.configStage).toBe('story');
    config.routes.variables = { mode: 'independent', ...config.routes.story };
    expect(failure(() => parseAiConfig(config)).details?.configStage).toBe('global');
  });
});

describe('模型来源与凭证', () => {
  it('手填、默认回退、旧版实体路由及多级跟随保留原值', () => {
    const { config, channel } = setup();
    channel.defaultModel = 'fallback';
    expect(requestSnapshot(config, 'story', vault()).model).toBe('private-handwritten-model');
    config.routes.story.modelId = '';
    expect(requestSnapshot(config, 'world', vault()).model).toBe('fallback');
    config.routes.variables = { mode: 'independent', channelId: channel.id, modelId: 'legacy-variables' };
    const legacy = parseAiConfig({ ...config, routes: { ...config.routes, entities: undefined } });
    expect(requestSnapshot(legacy, 'entities', vault()).model).toBe('legacy-variables');
    expect(selectedModelRoute(legacy, 'phoneGroup')).toEqual(config.routes.variables);
  });

  it('删除渠道、跟随目标缺失、无效模型、单独指定缺字段与保留引用各有诊断', () => {
    const { config } = setup();
    const check = () => failure(() => requestSnapshot(config, 'world', vault()));
    config.routes.story.channelId = 'private-deleted';
    expect(check().details).toMatchObject({ configRule: 'channel_not_found', configStage: 'world',
      configSource: 'story', routeMode: 'follow', fieldPath: 'routes.story.channelId' });
    config.routes.story = { channelId: 'private-id', modelId: ' private-model' };
    expect(check().details?.configRule).toBe('model_whitespace');
    expect(check().message).toContain('当前跟随正文生成');
    expect(configTarget(safeConfigDiagnostic(check().details)!)).toEqual({ page: 'routing', source: 'story' });
    config.routes.story.modelId = 'private-\nmodel';
    expect(check().details?.configRule).toBe('model_invalid');
    Object.assign(config.routes, { story: undefined });
    expect(check().details).toMatchObject({ configRule: 'follow_missing', configStage: 'world', configSource: 'story' });
    Object.assign(config.routes, { story: setup().config.routes.story, world: { mode: 'independent' } });
    expect(check().details?.configRule).toBe('independent_incomplete');
    Object.assign(config.routes, { world: { mode: 'private-mode' } });
    expect(check().details?.configRule).toBe('route_invalid');
    config.routes.world = { mode: 'follow-story', independent: { channelId: 'private-deleted', modelId: '' } };
    expect(check().details).toMatchObject({ configRule: 'saved_channel_missing', fieldPath: 'routes.world.independent.channelId' });
  });

  it('会话访问失败与缺少密钥保留 credentials，凭证错填地址或模型保留 configuration', () => {
    const { config, channel } = setup();
    const blocked = vault();
    blocked.get = () => { throw Error(secret); };
    for (const run of [() => requestSnapshot(config, 'variables', blocked),
      () => captureRunInputs({ config, vault: blocked, stage: 'variables', settings: defaultSettings() })]) {
      expect(failure(run)).toMatchObject({ code: 'credentials', details: {
        configRule: 'credential_unavailable', configStage: 'variables', configSource: 'story',
      } });
    }
    expect(failure(() => requestSnapshot(config, 'world', vault(null)))).toMatchObject({
      code: 'credentials', details: { configRule: 'api_key_missing', configStage: 'world' },
    });
    config.routes.story.modelId = 'private-model-' + secret;
    expect(failure(() => requestSnapshot(config, 'entities', vault()))).toMatchObject({
      code: 'configuration', details: { configRule: 'credential_in_model' },
    });
    channel.baseUrl += '/' + secret;
    expect(failure(() => requestSnapshot(config, 'story', vault()))).toMatchObject({
      code: 'configuration', details: { configRule: 'credential_in_address' },
    });
  });

  it('模型取自渠道默认值时，凭证误填定位到渠道而非阶段覆盖项', () => {
    const { config, channel } = setup();
    config.routes.story.modelId = '';
    channel.defaultModel = secret;
    const { details } = failure(() => requestSnapshot(config, 'world', vault()));
    expect(details).toMatchObject({ configRule: 'credential_in_model', fieldPath: 'channel.defaultModel' });
    expect(configTarget(safeConfigDiagnostic(details)!)).toEqual({ page: 'channels', source: 'story' });
  });

  it('Vertex OAuth 专属项目、区域和令牌，Express 仍只用 API 密钥', () => {
    const { config, channel } = setup();
    channel.protocol = 'vertex';
    const check = () => failure(() => requestSnapshot(config, 'story', vault(null)));
    expect(check().details?.configRule).toBe('vertex_invalid');
    channel.vertex = { auth: 'oauth', projectId: '', location: '/' };
    expect(check().details?.configRule).toBe('vertex_project');
    channel.vertex.projectId = 'project-1';
    expect(check().details?.configRule).toBe('vertex_location');
    channel.vertex.location = 'global';
    expect(check()).toMatchObject({ code: 'credentials', details: { configRule: 'vertex_token_missing' } });
    channel.vertex = { auth: 'apiKey', projectId: '', location: '' };
    expect(check().details?.configRule).toBe('api_key_missing');
    expect(requestSnapshot(config, 'story', vault()).channel.protocol).toBe('vertex');
  });
});

describe('运行日志和匿名反馈白名单', () => {
  it.each(['workflow', 'story', 'entities', 'variables', 'world'] as const)('%s 保留诊断，不传入配置原值', stage => {
    const { config } = setup();
    const requested = stage === 'workflow' ? 'world' : stage;
    config.routes.story.modelId = secret;
    const error = failure(() => requestSnapshot(config, requested, vault()));
    const log = runtimeLogEvent(1, stage, 'failed', error);
    expect(log).toMatchObject({ stage, message: error.message, ...error.details });
    const feedback = prepareErrorPayload([log], [], { content: true, reasoning: true, samples: true })('');
    expect(feedbackSchema.parse(feedback)).toMatchObject({
      kind: 'error', errors: [{ stage, code: 'configuration', ...error.details }],
    });
    expect(JSON.stringify([log, feedback])).not.toMatch(/private-|https:|Zod|Authorization/);
    for (const field of ['fieldPath', 'configStage', 'configSource', 'configRule', 'routeMode']) {
      const forged = { ...feedback.errors[0], [field]: 'privateCredential' };
      expect(feedbackSchema.safeParse({ ...feedback, errors: [forged] }).success).toBe(false);
    }
  });

  it('旧版错误可读，授权、协议和酒馆专有提示不映射到配置诊断', () => {
    const errors = [new AiError('configuration'), new AiError('authorization', 401),
      new AiError('invalid_output', undefined, { fieldPath: 'tavern.upstream.tool' }),
      new AiError('configuration', undefined, { fieldPath: 'tavern.writing_unknown' })];
    const logs = errors.map((error, i) => runtimeLogEvent(i, 'workflow', 'failed', error));
    const payload = prepareErrorPayload(logs, [], { content: false, reasoning: false })('');
    expect(feedbackSchema.parse(payload)).toMatchObject({
      kind: 'error', errors: errors.map(error => ({ code: error.code })),
    });
    expect(logs.every(entry => !entry.configRule)).toBe(true);
    expect(logs[2].message).toContain('上游响应协议异常');
    expect(logs[3].message).toContain('旧版断点');
  });
});
