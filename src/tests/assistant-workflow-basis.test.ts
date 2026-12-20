import { afterEach, expect, it, vi } from 'vitest';
import type { ActionContext } from '../assistant/actions';
import { effectiveConfiguration, workflowBasis } from '../assistant/workflowBasis';
import { builtInPresets } from '../presets/library';
import { presetSettingsKey, savePresetSettings } from '../presets/settings';
import { movePromptOrder, promptOrderKey, savePromptOrder } from '../prompts/order';
import { promptOverridesKey } from '../prompts/overrides';
import {
  aiConfigKey, assistantRouteKey, defaultAiConfig, newChannel, saveAiConfig,
} from '../services/ai/configuration';
import { writeDocument } from '../services/local/documents';
import { defaultSettings, settingsKey, SettingsSchema } from '../ui/settings/model';

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const docs = new Map<string, string>();
  const storage = {
    getItem: vi.fn((key: string) => docs.get(key) ?? null),
    setItem: vi.fn((key: string, item: string) => { docs.set(key, item); }),
  };
  vi.stubGlobal('localStorage', storage);
  const settings = defaultSettings();
  const ctx: ActionContext = {
    scope: null, game: vi.fn(), question: '继续本回合', secrets: [], settings: () => settings,
    saveSettings: vi.fn(), onVariablesSaved: vi.fn(), allowDiary: false, allowRequestContent: false,
  };
  return { settings, storage, stamp: () => workflowBasis(ctx), ctx };
}

it('另一页先关闭场外阶段时即失效，也能发现仅修改当前工作流运行参数', () => {
  const { stamp, settings, storage } = setup();
  const original = stamp();
  settings.display.appearance = 'day';
  writeDocument(storage, settingsKey, SettingsSchema, settings);
  expect(stamp()).toBe(original);
  const other = structuredClone(settings);
  other.runtime.useWorldStage = false;
  writeDocument(storage, settingsKey, SettingsSchema, other);
  expect(stamp()).not.toBe(original);
  writeDocument(storage, settingsKey, SettingsSchema, settings);
  settings.runtime.timeoutSeconds += 10;
  expect(stamp()).not.toBe(original);
});

it('四阶段的生效路由、渠道和采样参与比对，独立助手路由和凭证不参与', () => {
  const { stamp, storage } = setup();
  const session = { getItem: vi.fn() };
  vi.stubGlobal('sessionStorage', session);
  const config = defaultAiConfig();
  const game = { ...newChannel(), defaultModel: 'primary' };
  const other = { ...newChannel('anthropic'), defaultModel: 'secondary' };
  config.channels.push(game, other);
  config.routes.story = { channelId: game.id, modelId: '' };
  saveAiConfig(storage, config);
  const original = stamp();
  config.routes.assistant = { mode: 'independent', channelId: other.id, modelId: '' };
  saveAiConfig(storage, config);
  expect(stamp()).toBe(original);
  config.routes.world = { mode: 'independent', channelId: other.id, modelId: '' };
  saveAiConfig(storage, config);
  const moved = stamp();
  expect(moved).not.toBe(original);
  other.parameters.temperature = 0.55;
  saveAiConfig(storage, config);
  const tuned = stamp();
  expect(tuned).not.toBe(moved);
  other.baseUrl = 'https://example.test/v1';
  saveAiConfig(storage, config);
  storage.getItem.mockClear();
  storage.setItem.mockClear();
  expect(stamp()).not.toBe(tuned);
  expect(session.getItem).not.toHaveBeenCalled();
  expect(storage.setItem).not.toHaveBeenCalled();
  const allowed = [aiConfigKey, assistantRouteKey, settingsKey, promptOverridesKey, promptOrderKey, presetSettingsKey];
  for (const [key] of storage.getItem.mock.calls) expect(allowed).toContain(key);
});

it('提示词文本和顺序、当前预设及其词条按本地签名跟踪，不返回原文', () => {
  const { storage, stamp } = setup();
  const original = stamp();
  const text = '仅用于验证的玩家覆盖内容';
  storage.setItem(promptOverridesKey, JSON.stringify({ overrides: { 'writing.no_control': text } }));
  const changed = stamp();
  expect(changed).not.toBe(original);
  expect(changed).not.toContain(text);
  savePromptOrder(storage, movePromptOrder({}, 'writing.no_control', 'writing.natural_prose'));
  const sorted = stamp();
  expect(sorted).not.toBe(changed);
  const { id, version } = builtInPresets[0];
  savePresetSettings({ enabled: true, selected: id, packages: {} }, storage);
  const selected = stamp();
  expect(selected).not.toBe(sorted);
  savePresetSettings({ enabled: true, selected: id, packages: {
    [id]: { version, entries: { sample: { content: text } }, scripts: {} },
  } }, storage);
  expect(stamp()).not.toBe(selected);
  expect(stamp()).not.toContain(text);
});

it('无本机存储时仍跟踪可用的界面设置', () => {
  const { settings, stamp } = setup();
  vi.stubGlobal('localStorage', undefined);
  const before = stamp();
  expect(stamp()).toBe(before);
  settings.prompts.perspective = 'first';
  expect(stamp()).not.toBe(before);
});

it('工作流前置设置必须在存储及当前页面同时生效，且只比较委托涉及的字段', () => {
  const { settings, storage, ctx } = setup();
  const applies = () => effectiveConfiguration(ctx, 'settings_update', { runtime: { timeoutSeconds: 300 } });
  settings.runtime.timeoutSeconds = 300;
  expect(applies()).toBe(false);
  writeDocument(storage, settingsKey, SettingsSchema, settings);
  settings.display.readingSize = 'larger';
  expect(applies()).toBe(true);
  settings.runtime.timeoutSeconds = 120;
  expect(applies()).toBe(false);
});

it('旧的独立路由备份不代表当前选择，跟随时也必须能解析模型和渠道', () => {
  const { storage, ctx } = setup();
  const config = defaultAiConfig();
  const story = { ...newChannel(), defaultModel: 'story-v1' };
  const world = { ...newChannel(), defaultModel: 'world-v1' };
  config.channels.push(story, world);
  config.routes.story = { channelId: story.id, modelId: '' };
  const independent = { channelId: world.id, modelId: 'world-v2' };
  config.routes.world = { mode: 'follow-story', independent };
  saveAiConfig(storage, config);
  const matches = (args: object) => effectiveConfiguration(ctx, 'model_route_set', { stage: 'world', ...args });
  expect(matches(independent)).toBe(false);
  expect(matches({ follow: true })).toBe(true);
  story.defaultModel = '';
  saveAiConfig(storage, config);
  expect(matches({ follow: true })).toBe(false);
  config.routes.world = { mode: 'independent', ...independent };
  saveAiConfig(storage, config);
  expect(matches(independent)).toBe(true);
  expect(matches({ follow: false })).toBe(true);
  expect(matches({ follow: true })).toBe(false);
  expect(matches({ modelId: '' })).toBe(false);
  config.routes.world.modelId = '';
  saveAiConfig(storage, config);
  expect(matches({ modelId: '' })).toBe(true);
});

it('渠道采样需为实际渠道的有效字段，清除自定义值按渠道默认处理', () => {
  const { storage, ctx } = setup();
  const config = defaultAiConfig();
  const channel = { ...newChannel(), defaultModel: 'story-v1' };
  config.channels.push(channel);
  config.routes.story = { channelId: channel.id, modelId: '' };
  const matches = (args: object) => effectiveConfiguration(ctx, 'channel_parameters_set', { channelId: channel.id, ...args });
  channel.parameters.temperature = 0.4;
  saveAiConfig(storage, config);
  expect(matches({ temperature: 0.4 })).toBe(true);
  expect(matches({ temperature: 0.9 })).toBe(false);
  expect(matches({ temperature: null })).toBe(false);
  channel.compatibility.temperature = false;
  saveAiConfig(storage, config);
  expect(matches({ temperature: 0.4 })).toBe(false);
  delete channel.parameters.temperature;
  saveAiConfig(storage, config);
  expect(matches({ temperature: null })).toBe(true);
});

it('重新读取提示词与预设条目，不能将未启用的文学包或被接管的原生文风当作生效', () => {
  const { storage, ctx } = setup();
  const prompt = { id: 'prompt:writing.natural_prose', text: '新的行文要求' };
  storage.setItem(promptOverridesKey, JSON.stringify({ overrides: { 'writing.natural_prose': prompt.text } }));
  expect(effectiveConfiguration(ctx, 'prompt_edit', prompt)).toBe(true);
  expect(effectiveConfiguration(ctx, 'prompt_edit', { ...prompt, text: '旧要求' })).toBe(false);
  const { id, version } = builtInPresets[0];
  const edit = { id, entry: 'wave-usage', content: '修改后的说明' };
  const packages = { [id]: { version, entries: { 'wave-usage': { content: edit.content } }, scripts: {} } };
  savePresetSettings({ enabled: false, selected: null, packages }, storage);
  expect(effectiveConfiguration(ctx, 'preset_edit', edit)).toBe(false);
  savePresetSettings({ enabled: true, selected: id, packages }, storage);
  expect(effectiveConfiguration(ctx, 'preset_edit', edit)).toBe(true);
  expect(effectiveConfiguration(ctx, 'preset_edit', { ...edit, content: '旧说明' })).toBe(false);
  expect(effectiveConfiguration(ctx, 'prompt_edit', prompt)).toBe(false);
  expect(effectiveConfiguration(ctx, 'settings_update', { prompts: { style: ctx.settings().prompts.style } })).toBe(false);
});
