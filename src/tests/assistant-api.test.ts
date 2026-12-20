import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { assistantApiKey, assistantSnapshot, openAssistantApi, readAssistantApi, saveAssistantApi } from '../assistant/api';
import { assistantPrompt } from '../assistant/prompts';
import { runTask } from '../assistant/task';
import { registerTools } from '../assistant/tools';
import { createAssistantModel } from '../assistant/transport';
import { AiClient } from '../services/ai/client';
import {
  aiConfigKey, assistantRouteKey, defaultAiConfig, isGeminiCompatible, isOpenAiCompatible,
  newChannel, readAiConfig, saveAiConfig, type Channel,
} from '../services/ai/configuration';
import { browserCredentials, credentialId, CredentialVault } from '../services/ai/credentials';
import { requestInspections } from '../services/ai/inspection';
import { AiConfigConflict, AiSaveFailure } from '../services/ai/settingsWriteLock';
import { requestSnapshot, secretFor } from '../services/ai/snapshot';

const dedicatedSecret = 'fixture-dedicated-secret';
const gameSecret = 'fixture-game-secret';

function storage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    key: index => [...values.keys()][index] ?? null,
    setItem: (key, value) => { values.set(key, value); },
    getItem: key => values.get(key) ?? null,
    removeItem: key => { values.delete(key); },
    clear: () => values.clear(),
  };
}

function setup() {
  const session = storage(), local = storage();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('window', { sessionStorage: session, localStorage: local });
  const game = new CredentialVault(session, local);
  const dedicated = new CredentialVault(session, local, 'assistant');
  return { session, local, game, dedicated };
}
afterEach(() => { vi.unstubAllGlobals(); });

function gameChannel(local: Storage, game: CredentialVault, channel: Channel) {
  const config = defaultAiConfig();
  config.channels = [{ ...channel, defaultModel: 'story-model' }];
  config.routes.story = { channelId: channel.id, modelId: '' };
  config.routes.assistant = { mode: 'independent', channelId: channel.id, modelId: 'game-assistant' };
  saveAiConfig(local, config);
  game.set(credentialId(channel), gameSecret);
}

const vertex = 'https://aiplatform.googleapis.com/v1';
it.each([
  ['openai', 'https://api.openai.com/v1/chat/completions', 'authorization'],
  ['deepseek', 'https://api.deepseek.com/chat/completions', 'authorization'],
  ['anthropic', 'https://api.anthropic.com/v1/messages', 'x-api-key'],
  ['gemini', 'https://generativelanguage.googleapis.com/v1beta/models/dedicated-model:generateContent', 'x-goog-api-key'],
  ['vertex', vertex + '/projects/fixture/locations/global/publishers/google/models/dedicated-model:generateContent', 'authorization'],
  ['vertex', vertex + '/publishers/google/models/dedicated-model:generateContent', 'x-goog-api-key'],
] as const)('浮生专属请求经过真实客户端，核对 %s · %s · %s', async (protocol, url, header) => {
  const { session, local, game, dedicated } = setup();
  const channel = newChannel(protocol);
  const oauth = protocol === 'vertex' && header === 'authorization';
  if (protocol === 'vertex') channel.vertex = { auth: oauth ? 'oauth' : 'apiKey', projectId: 'fixture', location: 'global' };
  channel.defaultModel = 'dedicated-model';
  channel.generationRoute = 'direct';
  channel.parameters = { temperature: 0.35, maxOutputTokens: 8192 };
  gameChannel(local, game, channel); // Deliberately reuse the ID and auth type.
  const gameDocs = () => [local.getItem(aiConfigKey), local.getItem(assistantRouteKey)];
  const before = gameDocs();
  expect(readAssistantApi(local).mode).toBe('game');
  expect(assistantSnapshot(session, local).model).toBe('game-assistant');

  await saveAssistantApi(openAssistantApi(), { mode: 'dedicated', channel, key: dedicatedSecret, remember: true });
  const id = credentialId(channel);
  expect(dedicated.remembered(id)).toBe(!oauth);
  expect(game.get(id)).toBe(gameSecret);
  if (oauth) expect(() => assistantSnapshot(storage(), local)).toThrow(expect.objectContaining({ code: 'credentials' }));
  else expect(secretFor(assistantSnapshot(storage(), local))).toBe(dedicatedSecret);
  const secrets = browserCredentials();
  expect(secrets).toEqual(expect.arrayContaining([gameSecret, dedicatedSecret]));
  const snapshot = assistantSnapshot(session, local);
  expect(snapshot).toMatchObject({ stage: 'assistant', model: channel.defaultModel, channel: { protocol } });
  expect(requestSnapshot(readAiConfig(local), 'story', game).model).toBe('story-model');

  // Switching the next task back to the game's assignment must not reroute this one.
  await saveAssistantApi(openAssistantApi(), { mode: 'game' });
  expect(readAssistantApi(local)).toMatchObject({ mode: 'game', channel: { id: channel.id, defaultModel: channel.defaultModel } });
  expect(dedicated.get(id)).toBe(dedicatedSecret);
  const next = assistantSnapshot(session, local);
  expect(next.model).toBe('game-assistant');
  expect(secretFor(next)).toBe(gameSecret);
  const text = '已收到 ' + dedicatedSecret + ' ' + gameSecret;
  const response = isOpenAiCompatible(protocol)
    ? { choices: [{ message: { content: text }, finish_reason: 'stop' }] }
    : isGeminiCompatible(protocol) ? { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }
      : { content: [{ type: 'text', text }], stop_reason: 'end_turn' };
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(response));
  const model = createAssistantModel(snapshot, { stream: false, timeoutSeconds: 30 }, new AiClient(send));
  const inspections = requestInspections.getSnapshot();
  const turn = await runTask({
    model, tools: registerTools([]), native: false, inGame: false, previous: [], question: '检查 ' + gameSecret + ' ' + dedicatedSecret,
    label: snapshot.model, signal: new AbortController().signal, secrets, update: vi.fn(),
  });
  expect(turn).toMatchObject({ status: 'done', requests: 1, answer: expect.stringContaining('已收到') });
  expect(send).toHaveBeenCalledTimes(1);
  const [[address, init]] = send.mock.calls;
  expect(address).toBe(url);
  expect(init?.method).toBe('POST');
  const headers = new Headers(init?.headers);
  expect(headers.get(header)).toBe((header === 'authorization' ? 'Bearer ' : '') + dedicatedSecret);
  expect(JSON.stringify([...headers])).not.toContain(gameSecret);
  const body = JSON.parse(String(init?.body));
  const prompt = assistantPrompt(false, false, []);
  if (isGeminiCompatible(protocol)) {
    expect(body.generationConfig).toMatchObject(channel.parameters);
    expect(body.systemInstruction.parts[0].text).toBe(prompt);
  } else {
    const limit = protocol === 'openai' ? 'max_completion_tokens' : 'max_tokens';
    expect(body).toMatchObject({ model: channel.defaultModel, temperature: 0.35, [limit]: 8192, stream: false });
    expect(body).not.toHaveProperty(protocol === 'openai' ? 'max_tokens' : 'max_completion_tokens');
    expect(protocol === 'anthropic' ? body.system[0].text : body.messages[0].content).toBe(prompt);
  }
  for (const secret of secrets) expect(JSON.stringify([body, snapshot, turn, local.getItem(assistantApiKey)])).not.toContain(secret);
  expect(requestInspections.getSnapshot()).toBe(inspections);
  expect(gameDocs()).toEqual(before);
});

it('浮生专属不要求游戏渠道，也不会读取损坏的游戏配置', () => {
  const { local, session, dedicated } = setup();
  const channel = { ...newChannel(), defaultModel: 'standalone' };
  dedicated.set(credentialId(channel), dedicatedSecret);
  local.setItem(assistantApiKey, JSON.stringify({ mode: 'dedicated', channel }));
  expect(assistantSnapshot(session, local).model).toBe('standalone');
  expect(local.getItem(aiConfigKey)).toBeNull();
  local.setItem(aiConfigKey, '{');
  expect(secretFor(assistantSnapshot(session, local))).toBe(dedicatedSecret);
  expect(local.getItem(aiConfigKey)).toBe('{');
});

it('已有可用的同名游戏渠道时，专属缺密钥、缺模型或配置损坏也不能借用游戏路由', () => {
  const { local, session, game, dedicated } = setup();
  const channel = { ...newChannel(), defaultModel: 'standalone' };
  gameChannel(local, game, channel);
  local.setItem(assistantApiKey, JSON.stringify({ mode: 'dedicated', channel }));
  expect(() => assistantSnapshot(session, local)).toThrow(expect.objectContaining({ code: 'credentials' }));
  dedicated.set(credentialId(channel), dedicatedSecret);
  for (const raw of ['{', JSON.stringify({ mode: 'dedicated' }),
    JSON.stringify({ mode: 'dedicated', channel: { ...channel, defaultModel: '' } })]) {
    local.setItem(assistantApiKey, raw);
    expect(() => assistantSnapshot(session, local)).toThrow(expect.objectContaining({ code: 'configuration' }));
    expect(local.getItem(assistantApiKey)).toBe(raw);
  }
  expect(game.get(channel.id)).toBe(gameSecret);
});

async function savedChannel(channel: Channel = newChannel()) {
  const stores = setup();
  channel.defaultModel = 'standalone';
  gameChannel(stores.local, stores.game, channel);
  const choice = { mode: 'dedicated' as const, channel, key: dedicatedSecret, remember: false };
  await saveAssistantApi(openAssistantApi(), choice);
  return { ...stores, choice, channel };
}

it('同源调整保留渠道，换服务商后旧页会话密钥不会跟到新地址，清除专属不删除游戏密钥', async () => {
  const { choice, channel, game, local, session, dedicated } = await savedChannel();
  const otherTab = storage();
  new CredentialVault(otherTab, local, 'assistant').set(channel.id, 'other-tab');
  await saveAssistantApi(openAssistantApi(), { ...choice, channel: { ...channel, defaultModel: 'updated' } });
  expect(assistantSnapshot(otherTab, local)).toMatchObject({ channel: { id: channel.id }, model: 'updated' });
  await saveAssistantApi(openAssistantApi(), {
    ...choice, channel: { ...channel, baseUrl: 'https://provider.invalid/v1' }, key: 'new-key', remember: true,
  });
  const changed = assistantSnapshot(otherTab, local);
  expect(changed.channel.id).not.toBe(channel.id);
  expect(secretFor(changed)).toBe('new-key');
  expect(dedicated.get(channel.id)).toBe('');
  await saveAssistantApi(openAssistantApi(), { mode: 'game', clear: true });
  expect(readAssistantApi(local)).toEqual({ mode: 'game' });
  expect(dedicated.get(changed.channel.id)).toBe('');
  expect(game.get(channel.id)).toBe(gameSecret);
  expect(secretFor(assistantSnapshot(session, local))).toBe(gameSecret);
});

it('Vertex 同源切换 OAuth 到 Express 清除旧令牌，不能复用旧认证槽', async () => {
  const vertexChannel = newChannel('vertex');
  vertexChannel.vertex!.projectId = 'fixture';
  const { choice, local, session, dedicated } = await savedChannel(vertexChannel);
  const previous = credentialId(vertexChannel);
  expect(dedicated.get(previous)).toBe(dedicatedSecret);
  const express = { ...vertexChannel, vertex: { ...vertexChannel.vertex!, auth: 'apiKey' as const } };
  await saveAssistantApi(openAssistantApi(), { ...choice, channel: express, key: 'express-key', remember: true });
  const snapshot = assistantSnapshot(session, local);
  expect(snapshot.channel.vertex?.auth).toBe('apiKey');
  expect(secretFor(snapshot)).toBe('express-key');
  expect(dedicated.get(previous)).toBe('');
  expect(dedicated.remembered(credentialId(snapshot.channel))).toBe(true);
});

it('专属文档或密钥单独变化均不能被旧草稿覆盖', async () => {
  const { choice, channel, local, session } = await savedChannel();
  const stale = openAssistantApi();
  await saveAssistantApi(openAssistantApi(), { ...choice, key: 'other-key' });
  await expect(saveAssistantApi(stale, { mode: 'game', clear: true })).rejects.toBeInstanceOf(AiConfigConflict);
  const old = openAssistantApi();
  await saveAssistantApi(openAssistantApi(), { ...choice, channel: { ...channel, name: '已更新' }, key: 'other-key' });
  await expect(saveAssistantApi(old, choice)).rejects.toBeInstanceOf(AiConfigConflict);
  expect(assistantSnapshot(session, local).channel.name).toBe('已更新');
  expect(secretFor(assistantSnapshot(session, local))).toBe('other-key');
});

it('写专属文档时空间不足，恢复原配置、原会话密钥及其存放位置', async () => {
  const { choice, local, channel, dedicated, game } = await savedChannel();
  const before = openAssistantApi();
  const save = local.setItem;
  local.setItem = (key, value) => {
    if (key === assistantApiKey && value !== before.raw) throw new DOMException('quota', 'QuotaExceededError');
    save(key, value);
  };
  await expect(saveAssistantApi(before, {
    ...choice, channel: { ...channel, name: '未保存' }, key: 'replacement', remember: true,
  })).rejects.toBeInstanceOf(AiSaveFailure);
  expect(openAssistantApi()).toMatchObject({ raw: before.raw, credentials: before.credentials });
  expect(dedicated.remembered(channel.id)).toBe(false);
  expect(dedicated.get(channel.id)).toBe(dedicatedSecret);
  expect(game.get(channel.id)).toBe(gameSecret);
});
