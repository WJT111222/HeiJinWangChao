import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { settingsActions } from '../assistant/actions/settings';
import { registerTools } from '../assistant/tools';
import {
  aiConfigKey, assistantRouteKey, defaultAiConfig, newChannel, ProtocolSchema, readAiConfig, saveAiConfig,
  type Protocol,
} from '../services/ai/configuration';
import { credentialId, CredentialVault } from '../services/ai/credentials';
import { requestSnapshot } from '../services/ai/snapshot';
import { withAiSaveLock } from '../services/ai/settingsWriteLock';
import { readDocument, writeDocument } from '../services/local/documents';
import { defaultSettings, mergeSettingsChanges, settingsKey, SettingsSchema, type Settings } from '../ui/settings/model';
import { readAiConfig as readMain } from './fixtures/aiMainConfig';

function storage() {
  const rows = new Map<string, string>();
  return {
    getItem: vi.fn((key: string) => rows.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { rows.set(key, value); }),
    removeItem: vi.fn((key: string) => { rows.delete(key); }),
  };
}

const secret = 'fixture-secret-23456';
const signal = new AbortController().signal;
beforeEach(() => {
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('禁止发送模型请求'); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

function setup(protocol: Protocol = 'openai') {
  const local = storage(), session = storage();
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', session);
  const config = defaultAiConfig();
  const other = { ...newChannel(protocol), id: 'other', defaultModel: 'other-model' };
  if (other.vertex) other.vertex.projectId = 'fixture-project';
  config.channels = [{ ...newChannel(), id: 'one', defaultModel: 'story-model' }, other];
  config.routes.story = { channelId: 'one', modelId: '' };
  const vault = new CredentialVault(session, local);
  vault.set(credentialId(other), secret);
  saveAiConfig(local, config);
  const read = () => readDocument(local, settingsKey, SettingsSchema)!;
  const defaults = defaultSettings();
  defaults.prompts.playerInstructions = '私人长期要求';
  let current = writeDocument(local, settingsKey, SettingsSchema, defaults);
  const saveSettings = vi.fn((next: Settings, base: Settings) => {
    current = writeDocument(local, settingsKey, SettingsSchema, mergeSettingsChanges(base, next, read()));
    return current;
  });
  local.setItem.mockClear();
  local.getItem.mockClear();
  session.setItem.mockClear();
  session.getItem.mockClear();
  const tools = registerTools(settingsActions({
    scope: null, game: vi.fn(), question: '', settings: () => current, saveSettings,
    onVariablesSaved: vi.fn(), secrets: [secret], allowDiary: false, allowRequestContent: false,
  }));
  const run = async (name: string, args: object, cancel = signal) => {
    const result = await tools.find(name)!.run(args, cancel);
    expect(JSON.stringify(result)).not.toContain(secret);
    return result.evidence.operation;
  };
  return { local, session, run, read, config, vault, saveSettings, tools };
}

it('局部设置自动派生嵌套字段，只改指定值并回报实际差异，保留其他标签的同组修改', async () => {
  const { local, run, read, saveSettings, tools } = setup();
  expect(tools.capabilities.every(item => item.kind === 'action')).toBe(true);
  const schema = JSON.stringify(tools.find('settings_update')!.spec.parameters);
  expect(schema).toContain('diaryReferenceTurns');
  expect(schema).not.toContain('version');
  const initial = read();
  initial.memory.summaries.short.threshold = 55;
  initial.display.appearance = 'day';
  writeDocument(local, settingsKey, SettingsSchema, initial);
  const settings = await run('settings_update', {
    prompts: { perspective: 'first', minNarrativeChars: 2500, maxNarrativeChars: 4000 },
    runtime: { streamStory: false }, memory: { summaries: { short: { batchSize: 13 } } },
    phone: { momentsEnabled: false }, notifications: { completionChime: 'always' },
  });
  expect(settings).toMatchObject({ status: 'applied', changes: expect.arrayContaining([
    { path: 'settings.prompts.perspective', before: 'third', after: 'first' },
    { path: 'settings.memory.summaries.short.batchSize', before: 10, after: 13 },
    { path: 'settings.phone.momentsEnabled', after: false },
  ]) });
  expect(JSON.stringify(settings)).not.toContain('私人长期要求');
  expect(read()).toMatchObject({
    prompts: { perspective: 'first', minNarrativeChars: 2500, maxNarrativeChars: 4000, playerInstructions: '私人长期要求' },
    runtime: { streamStory: false }, memory: { summaries: { short: { batchSize: 13, threshold: 55 } } },
    display: { appearance: 'day' }, notifications: { completionChime: 'always' },
  });
  expect(await run('settings_update', { runtime: { streamStory: false } })).toMatchObject({ status: 'unchanged' });
  expect(saveSettings).toHaveBeenCalledOnce();
  expect(await run('settings_update', { prompts: { playerInstructions: '长期要求 ' + secret }, memory: {
    summaries: { npc: { prompt: '按相识时间整理' } },
  } })).toMatchObject({ status: 'applied' });
  expect(read().memory.summaries.npc.prompt).toBe('按相识时间整理');
});

it('同字段冲突、参数组合不合法或已中止时不覆盖其他标签配置', async () => {
  const { local, run, read, saveSettings } = setup();
  const other = read();
  other.runtime.timeoutSeconds = 90;
  writeDocument(local, settingsKey, SettingsSchema, other);
  expect(await run('settings_update', { runtime: { timeoutSeconds: 360 }, prompts: { perspective: 'first' } }))
    .toMatchObject({ status: 'failed' });
  expect(await run('settings_update', { runtime: { streamIdleSeconds: 100, streamTotalSeconds: 50 } }))
    .toMatchObject({ status: 'failed' });
  expect(await run('settings_update', { prompts: { perspective: 'second' } }, AbortSignal.abort()))
    .toMatchObject({ status: 'failed' });
  expect(await run('settings_update', { memory: { summaries: { medium: { threshold: 1 } } } }))
    .toMatchObject({ status: 'failed' });
  expect(saveSettings).not.toHaveBeenCalled();
  expect(read()).toEqual(other);
});

it.each(ProtocolSchema.options)('%s 指定模型、切换跟随与恢复备份，写入版本与凭证保持兼容', async protocol => {
  const { local, session, run, vault } = setup(protocol);
  const stage = 'assistant';
  expect(await run('model_route_set', { stage, channelId: 'other', modelId: 'custom' })).toMatchObject({
    status: 'applied', changes: expect.arrayContaining([{ path: 'routes.assistant.modelId', after: 'custom' }]),
  });
  expect(readMain(local).routes).not.toHaveProperty('assistant');
  expect(await run('model_route_set', { stage, follow: true })).toMatchObject({ status: 'applied' });
  expect(readAiConfig(local).routes.assistant).toEqual({ mode: 'follow-story', independent: { channelId: 'other', modelId: 'custom' } });
  expect(await run('model_route_set', { stage, follow: false })).toMatchObject({ status: 'applied' });
  expect(await run('model_route_set', { stage: 'story', channelId: 'other' })).toMatchObject({ status: 'applied' });
  expect(session.getItem).not.toHaveBeenCalled();
  expect(session.setItem).not.toHaveBeenCalled();
  expect(new Set(local.setItem.mock.calls.map(([key]) => key))).toEqual(new Set([aiConfigKey, assistantRouteKey, 'heijin.ai.settings-receipt.v1']));
  const latest = readAiConfig(local);
  expect(requestSnapshot(latest, stage, vault)).toMatchObject({ model: 'custom', channel: { protocol } });
  expect(requestSnapshot(latest, 'story', vault)).toMatchObject({ model: 'other-model', channel: { protocol } });
});

it('保留同渠道并发修改，清空特定采样值，并对过期参数及已改路由报告失败', async () => {
  const { local, run, config } = setup();
  config.channels[0].parameters.temperature = 0.4;
  config.routes.story.modelId = 'other-tab';
  saveAiConfig(local, config);
  const saved = await run('channel_parameters_set', { channelId: 'one', maxOutputTokens: 8192 });
  expect(saved).toMatchObject({ status: 'applied', changes: [{ path: 'channels.one.parameters.maxOutputTokens', before: 32768, after: 8192 }] });
  expect(saved?.detail).toContain('正文生成');
  expect(readAiConfig(local).channels[0].parameters).toEqual({ temperature: 0.4, maxOutputTokens: 8192 });
  expect(await run('channel_parameters_set', { channelId: 'one', maxOutputTokens: null })).toMatchObject({ status: 'applied' });
  expect(await run('channel_parameters_set', { channelId: 'one', temperature: 1.5 })).toMatchObject({ status: 'failed' });
  expect(await run('model_route_set', { stage: 'story', modelId: 'stale' })).toMatchObject({ status: 'failed' });
  expect(readAiConfig(local).channels[0].parameters).toEqual({ temperature: 0.4 });
  expect(readAiConfig(local).routes.story.modelId).toBe('other-tab');
});

it('原保存锁下渠道已替换或被移除，不将旧目标重定向至另一服务商', async () => {
  const { local, run, config } = setup();
  await withAiSaveLock(publish => {
    config.channels[0].baseUrl = 'https://new.example.org/v1';
    config.channels.pop();
    saveAiConfig(local, config);
    publish();
  });
  const before = local.getItem(aiConfigKey);
  expect(await run('channel_parameters_set', { channelId: 'one', temperature: 0.4 })).toMatchObject({ status: 'failed' });
  expect(await run('model_route_set', { stage: 'story', channelId: 'other' })).toMatchObject({ status: 'failed' });
  expect(await run('model_route_set', { stage: 'story', follow: true })).toMatchObject({ status: 'failed' });
  expect(local.getItem(aiConfigKey)).toBe(before);
});

it('保存中途失败会同时回滚 AI 双文档，已取消的操作不写入', async () => {
  const { local, run, config } = setup();
  const args = { stage: 'assistant', channelId: 'other', modelId: 'custom' };
  expect(await run('model_route_set', args, AbortSignal.abort())).toMatchObject({ status: 'failed' });
  expect(local.setItem).not.toHaveBeenCalled();
  const write = local.setItem.getMockImplementation()!;
  local.setItem.mockImplementation((key, value) => {
    if (key === aiConfigKey) throw new Error('私密错误 ' + secret);
    write(key, value);
  });
  expect(await run('model_route_set', args)).toMatchObject({ status: 'failed' });
  expect(local.getItem(assistantRouteKey)).toBeNull();
  expect(readAiConfig(local)).toEqual(config);
});

it('AI 配置及写作工具不能写入服务地址、认证信息或未登记字段', async () => {
  const { run, local, config, saveSettings } = setup();
  expect(await run('channel_parameters_set', { channelId: 'one', baseUrl: 'https://evil.invalid', apiKey: secret })).toBeUndefined();
  expect(await run('model_route_set', { stage: 'assistant', modelId: 'custom', auth: secret })).toBeUndefined();
  expect(await run('settings_update', { version: 9, prompts: { perspective: 'first' } })).toBeUndefined();
  expect(readAiConfig(local)).toEqual(config);
  expect(saveSettings).not.toHaveBeenCalled();
  expect(local.setItem).not.toHaveBeenCalled();
});

it('本轮只写外观不会让助手取得另一标签修改超时字段的新基准，删除设置也不会复活旧文档', async () => {
  const { local, run, read } = setup();
  const other = read();
  other.runtime.timeoutSeconds = 88;
  writeDocument(local, settingsKey, SettingsSchema, other);
  expect(await run('settings_update', { display: { appearance: 'day' } })).toMatchObject({ status: 'applied' });
  expect(await run('settings_update', { runtime: { timeoutSeconds: 300 } })).toMatchObject({ status: 'failed' });
  expect(read().runtime.timeoutSeconds).toBe(88);
  local.removeItem(settingsKey);
  expect(await run('settings_update', { display: { appearance: 'system' } })).toMatchObject({ status: 'failed' });
  expect(local.getItem(settingsKey)).toBeNull();
});

it('只指定新模型而所跟随的渠道已经切换时，不基于旧任务选择发送到另一个渠道', async () => {
  const { local, config, run } = setup();
  config.routes.story = { channelId: 'other', modelId: 'new' };
  saveAiConfig(local, config);
  expect(await run('model_route_set', { stage: 'diary', modelId: 'for-previous-channel' })).toMatchObject({ status: 'failed' });
  expect(readAiConfig(local).routes.diary).toEqual({ mode: 'follow-story' });
});

it('等待原设置锁时停止，不提交已排队的模型配置', async () => {
  const { local, run, config } = setup();
  const stop = new AbortController();
  vi.stubGlobal('navigator', { locks: { request: (_name: string, lock: () => Promise<unknown>) => {
    stop.abort();
    return lock();
  } } });
  expect(await run('model_route_set', { stage: 'assistant', channelId: 'other' }, stop.signal)).toMatchObject({ status: 'failed' });
  expect(local.setItem).not.toHaveBeenCalled();
  expect(readAiConfig(local)).toEqual(config);
});

it('开启跟随后将落到计划外的渠道时不保存，保留原独立配置', async () => {
  const { local, run } = setup();
  expect(await run('model_route_set', { stage: 'assistant', channelId: 'one', modelId: 'mine' }))
    .toMatchObject({ status: 'applied' });
  const latest = readAiConfig(local);
  latest.routes.story.channelId = 'other';
  saveAiConfig(local, latest);
  expect(await run('model_route_set', { stage: 'assistant', follow: true })).toMatchObject({ status: 'failed' });
  expect(readAiConfig(local)).toEqual(latest);
});

it('空设置分组没有隐式默认写入，保存不可验证时不报成功', async () => {
  const { run, saveSettings } = setup();
  expect(await run('settings_update', { phone: {}, theater: {} })).toMatchObject({ status: 'unchanged' });
  expect(saveSettings).not.toHaveBeenCalled();
  saveSettings.mockImplementation(() => { throw new Error('存储不可用 ' + secret); });
  expect(await run('settings_update', { prompts: { perspective: 'first' } })).toMatchObject({ status: 'unknown' });
});
