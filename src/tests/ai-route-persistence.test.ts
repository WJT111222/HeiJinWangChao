import { describe, expect, it } from 'vitest';
import { aiConfigKey, AiConfigSchema, assistantRouteKey, defaultAiConfig, newChannel, ProtocolSchema, readAiConfig, removeChannel, saveAiConfig, setModelRouteFollow } from '../services/ai/configuration';
import { requestSnapshot, resolveModelRoute } from '../services/ai/snapshot';
import { credentialId, CredentialVault } from '../services/ai/credentials';
import { RequestInspectionStore } from '../services/ai/inspection';
import * as main from './fixtures/aiMainConfig';

const tasks = ['variables', 'world', 'memory', 'diary', 'assistant'] as const;
function store() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
}
function fixture() {
  const config = defaultAiConfig(), storage = store(), credentials = store();
  config.channels = ['story', ...tasks].map(id => ({ ...newChannel(), id, name: id, defaultModel: `${id}-default` }));
  config.routes.story = { channelId: 'story', modelId: 'story-override' };
  for (const stage of tasks) config.routes[stage] = { mode: 'independent', channelId: stage, modelId: `${stage}-override` };
  const vault = new CredentialVault(credentials, credentials);
  for (const channel of config.channels) vault.set(channel.id, 'test-only-secret');
  return { config, storage, vault };
}
describe('per-stage independent selection while following Story', () => {
  it.each(tasks)('%s restores exact channel/model after saving follow mode and reloading', stage => {
    const a = fixture(), original = structuredClone(a.config), other = tasks.filter(task => task !== stage);
    const following = setModelRouteFollow(a.config, stage, true);
    expect(a.config).toEqual(original);
    expect(resolveModelRoute(following, stage).model).toBe('story-override');
    saveAiConfig(a.storage, following);
    expect(a.storage.getItem('heijin.ai.v1')).not.toContain('test-only-secret');
    const loaded = readAiConfig(a.storage), restored = setModelRouteFollow(loaded, stage, false);
    expect(restored.routes[stage]).toEqual(original.routes[stage]);
    expect(requestSnapshot(restored, stage, a.vault).model).toBe(`${stage}-override`);
    for (const task of other) expect(restored.routes[task]).toEqual(original.routes[task]);
    expect(setModelRouteFollow(following, stage, true)).toEqual(following);
    expect(setModelRouteFollow(restored, stage, false)).toEqual(restored);
  });
  it.each(tasks)('%s with no saved independent selection stays unconfigured rather than silently inheriting', stage => {
    const a = fixture(); a.config.routes[stage] = {mode:'follow-story'};
    const independent = setModelRouteFollow(a.config, stage, false);
    expect(independent.routes[stage]).toEqual({mode:'independent',channelId:'',modelId:''});
    expect(() => resolveModelRoute(independent,stage)).toThrow(expect.objectContaining({code:'configuration'}));
    saveAiConfig(a.storage,independent); expect(readAiConfig(a.storage).routes[stage]).toEqual(independent.routes[stage]);
  });
  it('changes to Story do not replace any remembered independent selection or an in-flight snapshot', () => {
    const a=fixture();const snapshot=requestSnapshot(a.config,'variables',a.vault);
    let config=a.config;for(const task of tasks)config=setModelRouteFollow(config,task,true);
    config.routes.story={channelId:'memory',modelId:'new-story'};
    for(const task of tasks){
      expect(resolveModelRoute(config,task).model).toBe('new-story');
      const restored=setModelRouteFollow(config,task,false);
      expect(restored.routes[task]).toEqual(a.config.routes[task]);
    }
    expect(snapshot.model).toBe('variables-override');expect(snapshot.channel.id).toBe('variables');
  });
  it('retains default-model selection as empty modelId without converting it to an override', () => {
    const a=fixture();a.config.routes.variables={mode:'independent',channelId:'variables',modelId:''};
    saveAiConfig(a.storage,setModelRouteFollow(a.config,'variables',true));
    const restored=setModelRouteFollow(readAiConfig(a.storage),'variables',false);
    expect(restored.routes.variables).toEqual(a.config.routes.variables);
    expect(resolveModelRoute(restored,'variables').model).toBe('variables-default');
  });
  it.each(tasks)('deleting an active %s channel restores its default follow and clears dangling IDs', stage => {
    const a=fixture(), removed=removeChannel(a.config,stage);
    expect(removed.routes[stage]).toEqual({mode:'follow-story'});
    expect(resolveModelRoute(removed,stage).model).toBe('story-override');
    expect(AiConfigSchema.safeParse(removed).success).toBe(true);
  });
  it.each(tasks)('deleting a remembered %s channel preserves intentional follow mode without a stale backup', stage => {
    const a=fixture(),removed=removeChannel(setModelRouteFollow(a.config,stage,true),stage);
    expect(removed.routes[stage]).toEqual({mode:'follow-story'});
    expect(resolveModelRoute(removed,stage).model).toBe('story-override');
    expect(setModelRouteFollow(removed,stage,false).routes[stage]).toEqual({mode:'independent',channelId:'',modelId:''});
  });
  it('deleting the Story channel keeps independent and remembered selections intact', () => {
    const a=fixture(),follow=setModelRouteFollow(a.config,'variables',true),removed=removeChannel(follow,'story');
    expect(() => resolveModelRoute(removed,'variables')).toThrow();
    expect(setModelRouteFollow(removed,'variables',false).routes.variables).toEqual(a.config.routes.variables);
    expect(resolveModelRoute(removed,'world').model).toBe('world-override');
  });
  it('reads old V1 configurations without migration, defaulting missing memory and assistant routes', () => {
    const a=fixture(),raw={...a.config,routes:{story:a.config.routes.story,variables:{mode:'follow-story'},world:a.config.routes.world}};
    const json=JSON.stringify(raw);a.storage.setItem('heijin.ai.v1',json);
    const read=readAiConfig(a.storage);
    expect(read.routes.variables).toEqual({mode:'follow-story'});expect(read.routes.world).toEqual(raw.routes.world);
    expect(read.routes.memory).toEqual({mode:'follow-story'});
    expect(read.routes.assistant).toEqual({mode:'follow-story'});expect(a.storage.getItem('heijin.ai.v1')).toBe(json);
  });
  it.each([
    {channelId:'missing',modelId:'model'},
    {channelId:'world',modelId:'bad\nmodel'},
    {channelId:'world',modelId:'model',apiKey:'must-not-be-stored'},
    {channelId:'world'},
  ])('strictly rejects malformed remembered selections: %j', independent => {
    const a=fixture();
    expect(AiConfigSchema.safeParse({...a.config,routes:{...a.config.routes,world:{mode:'follow-story',independent}}}).success).toBe(false);
  });
});

describe('主线严格配置与助手页交替使用', () => {
  it('旧配置读取不写盘，新页保存后原有渠道、每项独立选模和跟随备份仍能在旧页读回', () => {
    const storage = store(), old = main.defaultAiConfig();
    old.channels = [{ ...newChannel(), id: 'one' }, { ...newChannel('gemini'), id: 'two' }];
    old.routes.story = { channelId: 'one', modelId: 'original' };
    for (const stage of Object.keys(main.routeDefaults) as (keyof typeof main.routeDefaults)[])
      old.routes[stage] = { mode: 'independent', channelId: 'two', modelId: stage + '-model' };
    old.routes.phone = { mode: 'follow-variables', independent: { channelId: 'one', modelId: 'phone-backup' } };
    main.saveAiConfig(storage, old);
    const original = storage.getItem(aiConfigKey);
    const current = readAiConfig(storage);
    expect(current.routes.assistant).toEqual({ mode: 'follow-story' });
    expect(storage.getItem(aiConfigKey)).toBe(original);
    expect(storage.getItem(assistantRouteKey)).toBeNull();
    // 第二阶段曾把新字段写入同一文档，主线严格解析器因此连正文渠道也读不出。
    expect(main.AiConfigSchema.safeParse(current).success).toBe(false);
    saveAiConfig(storage, current);
    expect(storage.getItem(aiConfigKey)).toBe(original);
    expect(storage.getItem(assistantRouteKey)).toBeNull();
    current.routes.assistant = { mode: 'independent', channelId: 'two', modelId: 'special' };
    const vault = new CredentialVault(store(), storage);
    vault.set('two', 'mock-credential', true);
    saveAiConfig(storage, current);
    expect(main.readAiConfig(storage)).toEqual(old);
    expect(storage.getItem(aiConfigKey)).toBe(original);
    expect(JSON.parse(storage.getItem(assistantRouteKey)!)).toEqual(current.routes.assistant);
    expect(vault.get('two')).toBe('mock-credential');
    const legacyEdit = main.readAiConfig(storage);
    legacyEdit.routes.story.modelId = 'older-page-edit';
    legacyEdit.channels[1].parameters.temperature = 0.3;
    main.saveAiConfig(storage, legacyEdit);
    expect(readAiConfig(storage)).toEqual({ ...legacyEdit, routes: { ...legacyEdit.routes, assistant: current.routes.assistant } });
  });

  it.each([false, true])('第二阶段内嵌分配在下次保存时迁出，跟随备份=%s', follow => {
    const { config, storage } = fixture();
    const embedded = setModelRouteFollow(config, 'assistant', follow);
    const raw = JSON.stringify(embedded);
    storage.setItem(aiConfigKey, raw);
    expect(() => main.readAiConfig(storage)).toThrow();
    const current = readAiConfig(storage);
    expect(current).toEqual(embedded);
    expect(storage.getItem(aiConfigKey)).toBe(raw);
    saveAiConfig(storage, current);
    const legacy = main.readAiConfig(storage);
    expect(legacy.routes).not.toHaveProperty('assistant');
    expect(legacy.channels).toEqual(config.channels);
    main.saveAiConfig(storage, legacy);
    expect(readAiConfig(storage)).toEqual(embedded);
    // 没有独立选择的第二阶段页保存时自动补出的跟随值不覆盖已保存的助手选模。
    storage.setItem(aiConfigKey, JSON.stringify(AiConfigSchema.parse(legacy)));
    expect(readAiConfig(storage)).toEqual(embedded);
  });

  it.each([false, true])('旧页删除助手所用渠道后仅该分配回到默认，跟随备份=%s', follow => {
    const { config, storage } = fixture();
    saveAiConfig(storage, setModelRouteFollow(config, 'assistant', follow));
    const legacy = main.readAiConfig(storage);
    legacy.channels = legacy.channels.filter(channel => channel.id !== 'assistant');
    main.saveAiConfig(storage, legacy);
    const before = storage.getItem(assistantRouteKey);
    expect(readAiConfig(storage)).toEqual(removeChannel(config, 'assistant'));
    expect(storage.getItem(assistantRouteKey)).toBe(before);
  });

  it('助手偏好损坏不影响主线，仍严格解析共享配置', () => {
    const { config, storage } = fixture();
    saveAiConfig(storage, config);
    storage.setItem(assistantRouteKey, '{');
    const legacy = main.readAiConfig(storage);
    expect(readAiConfig(storage)).toEqual({ ...legacy, routes: { ...legacy.routes, assistant: { mode: 'follow-story' } } });
    expect(storage.getItem(assistantRouteKey)).toBe('{');
    storage.setItem(aiConfigKey, JSON.stringify({ ...legacy, routes: { ...legacy.routes, unknown: {} } }));
    expect(() => readAiConfig(storage)).toThrow();
  });
});

describe('智能助手模型分配', () => {
  it.each(ProtocolSchema.options)('%s 独立模型与跟随正文使用同一渠道快照机制，助手请求不进入游戏检查器', protocol => {
    const config = defaultAiConfig(), vault = new CredentialVault(store(), store()), storage = store();
    const story = newChannel(), channel = newChannel(protocol);
    if (protocol === 'vertex') channel.vertex = { auth: 'oauth', projectId: 'example-project', location: 'global' };
    channel.parameters = { temperature: 0.6, maxOutputTokens: 8192 };
    config.channels = [story, channel];
    config.routes.story = { channelId: story.id, modelId: 'original' };
    vault.set(credentialId(story), 'test-story-key');
    const following = requestSnapshot(config, 'assistant', vault);
    expect(following).toMatchObject({ stage: 'assistant', model: 'original', useCot: false });
    config.routes.assistant = { mode: 'independent', channelId: channel.id, modelId: 'dedicated' };
    saveAiConfig(storage, config);
    const restored = readAiConfig(storage);
    expect(() => requestSnapshot(restored, 'assistant', vault)).toThrow(expect.objectContaining({ code: 'credentials' }));
    expect(requestSnapshot(restored, 'story', vault)).toMatchObject({ model: 'original', useCot: true });
    vault.set(credentialId(channel), 'test-assistant-key');
    const independent = requestSnapshot(restored, 'assistant', vault);
    expect(independent).toMatchObject({
      stage: 'assistant', model: 'dedicated', channel: { id: channel.id, protocol, parameters: channel.parameters },
    });
    expect(following.model).toBe('original');
    expect(JSON.stringify([independent, restored])).not.toContain('test-assistant-key');
    const inspections = new RequestInspectionStore();
    inspections.start(independent, JSON.stringify({ messages: [{ role: 'user', content: '独立会话' }] }));
    expect(inspections.getSnapshot()).toHaveLength(0);
  });
});
