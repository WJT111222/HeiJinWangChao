import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { persistAutomaticRelay } from '../services/ai/automaticRelayPreference';
import { aiConfigKey, assistantRouteKey, captureAiConfigUndo, defaultAiConfig, newChannel, readAiConfig, removeChannel, saveAiConfig, type AiConfig } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { withAiSaveLock } from '../services/ai/settingsWriteLock';
import { channelSnapshot } from '../services/ai/snapshot';

const receiptKey = 'heijin.ai.settings-receipt.v1';

function testStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
    removeItem: vi.fn((key: string) => { values.delete(key); }),
  };
}

function setup() {
  const local = testStorage(), session = testStorage();
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', session);
  const config = defaultAiConfig();
  const channel = { ...newChannel(), id: 'one', baseUrl: 'https://api.example.test/v1', defaultModel: 'story-model' };
  config.channels = [channel, { ...newChannel(), id: 'two', defaultModel: 'other-model' }];
  config.routes.story = { channelId: channel.id, modelId: channel.defaultModel };
  const vault = new CredentialVault(session, local);
  vault.set(channel.id, 'fixture-one', true);
  vault.set('two', 'fixture-two');
  saveAiConfig(local, config);
  local.setItem.mockClear();
  local.removeItem.mockClear();
  session.setItem.mockClear();
  session.removeItem.mockClear();
  return { local, session, config, vault, snapshot: channelSnapshot(channel, vault) };
}

function editSettings(edit: (latest: AiConfig) => AiConfig) {
  return withAiSaveLock(publish => {
    saveAiConfig(localStorage, edit(readAiConfig(localStorage)));
    publish();
  });
}

beforeEach(() => {
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('indexedDB', new IDBFactory());
});
afterEach(() => vi.unstubAllGlobals());

describe('自动中转渠道偏好', () => {
  it('只写请求对应的渠道路由并保留同时保存的渠道和模型分配', async () => {
    const { local, session, vault, snapshot } = setup();
    const edits = editSettings(latest => {
      latest.channels[0].name = '另一标签的新名称';
      latest.channels[0].parameters.temperature = 0.4;
      latest.routes.story.modelId = 'different-model';
      latest.channels.push({ ...newChannel(), id: 'three' });
      return latest;
    });
    const [saved] = await Promise.all([persistAutomaticRelay(snapshot), edits]);

    expect(saved).toBe(true);
    const latest = readAiConfig(local);
    expect(latest.channels.map(item => [item.id, item.generationRoute])).toEqual([
      ['one', 'relay'], ['two', undefined], ['three', undefined],
    ]);
    expect(latest.channels[0]).toMatchObject({ name: '另一标签的新名称', parameters: { temperature: 0.4 } });
    expect(latest.routes.story.modelId).toBe('different-model');
    expect(vault.snapshot(['one', 'two'])).toEqual([
      { id: 'one', persistent: 'fixture-one', session: null },
      { id: 'two', persistent: null, session: 'fixture-two' },
    ]);
    expect(local.setItem.mock.calls.map(([key]) => key).sort()).toEqual([
      receiptKey, receiptKey, aiConfigKey, aiConfigKey,
    ].sort());
    expect(local.removeItem).not.toHaveBeenCalled();
    expect(session.setItem).not.toHaveBeenCalled();
    expect(session.removeItem).not.toHaveBeenCalled();
  });

  it.each([
    ['渠道删除', (latest: AiConfig) => removeChannel(latest, 'one')],
    ['地址替换', (latest: AiConfig) => { latest.channels[0].baseUrl = 'https://moved.example.test/v1'; return latest; }],
    ['协议替换', (latest: AiConfig) => { latest.channels[0].protocol = 'deepseek'; return latest; }],
    ['明确选择直连', (latest: AiConfig) => { latest.channels[0].generationRoute = 'direct'; return latest; }],
    ['已切换中转', (latest: AiConfig) => { latest.channels[0].generationRoute = 'relay'; return latest; }],
  ] as const)('忽略请求发出后的%s', async (_label, edit) => {
    const { local, snapshot } = setup();
    await editSettings(edit);
    const original = local.getItem(aiConfigKey);
    local.setItem.mockClear();

    await expect(persistAutomaticRelay(snapshot)).resolves.toBe(false);
    expect(local.getItem(aiConfigKey)).toBe(original);
    expect(local.setItem).not.toHaveBeenCalled();
  });

  it('密钥轮换后旧请求不能改写路由', async () => {
    const { local, vault, snapshot } = setup();
    await withAiSaveLock(publish => { vault.set('one', 'rotated-fixture', true); publish(); });
    local.setItem.mockClear();

    await expect(persistAutomaticRelay(snapshot)).resolves.toBe(false);
    expect(readAiConfig(local).channels[0].generationRoute).toBeUndefined();
    expect(vault.get('one')).toBe('rotated-fixture');
    expect(local.setItem).not.toHaveBeenCalled();
  });

  it('并发的两个成功请求只提交一次偏好', async () => {
    const { local, snapshot } = setup();
    const saved = await Promise.all([persistAutomaticRelay(snapshot), persistAutomaticRelay(snapshot)]);

    expect(saved.sort()).toEqual([false, true]);
    expect(readAiConfig(local).channels[0].generationRoute).toBe('relay');
    expect(local.setItem.mock.calls.filter(([key]) => key === aiConfigKey)).toHaveLength(1);
  });

  it('自动中转迁出旧版内嵌路由时，发布失败仍能恢复两处原值', async () => {
    const { local, snapshot, config } = setup();
    config.routes.assistant = { mode: 'independent', channelId: 'two', modelId: 'assistant-model' };
    const inline = JSON.stringify(config);
    local.setItem(aiConfigKey, inline);
    const write = local.setItem.getMockImplementation()!;
    local.setItem.mockImplementation((key, value) => {
      if (key === receiptKey && local.getItem(assistantRouteKey) !== null)
        throw new DOMException('fixture storage denied', 'QuotaExceededError');
      write(key, value);
    });
    await expect(persistAutomaticRelay(snapshot)).resolves.toBe(false);
    expect(local.getItem(aiConfigKey)).toBe(inline);
    expect(local.getItem(assistantRouteKey)).toBeNull();
    local.setItem.mockImplementation(write);
    await expect(persistAutomaticRelay(snapshot)).resolves.toBe(true);
    expect(JSON.parse(local.getItem(aiConfigKey)!).routes).not.toHaveProperty('assistant');
    expect(readAiConfig(local).routes.assistant).toEqual(config.routes.assistant);
    expect(readAiConfig(local).channels[0].generationRoute).toBe('relay');
  });

  it('共享文档写入失败时，同一把设置锁恢复原助手选模', async () => {
    const { local, config } = setup();
    config.routes.assistant = { mode: 'independent', channelId: 'two', modelId: 'initial' };
    saveAiConfig(local, config);
    const write = local.setItem.getMockImplementation()!;
    local.setItem.mockImplementation((key, value) => {
      if (key === aiConfigKey) throw new DOMException('fixture storage denied', 'QuotaExceededError');
      write(key, value);
    });
    await expect(withAiSaveLock((publish, registerUndo) => {
      const restore = captureAiConfigUndo(local);
      registerUndo(() => restore() ? undefined : '未能恢复原配置');
      const edit = readAiConfig(local);
      edit.routes.assistant = { mode: 'independent', channelId: 'one', modelId: 'edited' };
      edit.routes.story.modelId = 'changed';
      saveAiConfig(local, edit);
      publish();
    })).rejects.toThrow('密钥和配置都保持原样');
    expect(readAiConfig(local)).toEqual(config);
  });

  it('发布失败时恢复原始配置，之后仍可在同一锁内正常保存', async () => {
    const { local, snapshot } = setup();
    const original = local.getItem(aiConfigKey);
    const write = local.setItem.getMockImplementation()!;
    local.setItem.mockImplementation((key, value) => {
      if (key === receiptKey && readAiConfig(local).channels[0].generationRoute === 'relay')
        throw new DOMException('fixture storage denied', 'QuotaExceededError');
      write(key, value);
    });

    await expect(persistAutomaticRelay(snapshot)).resolves.toBe(false);
    expect(local.getItem(aiConfigKey)).toBe(original);

    local.setItem.mockImplementation(write);
    await expect(persistAutomaticRelay(snapshot)).resolves.toBe(true);
    expect(readAiConfig(local).channels[0].generationRoute).toBe('relay');
  });
});
