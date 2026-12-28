import { afterEach, expect, it, vi } from 'vitest';
import { defaultAiConfig, newChannel, readAiConfig, saveAiConfig } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { appSettingsActions, loadAppSettings, subscribeAppSettings } from '../services/settings/appSettings';
import { defaultSettings, settingsKey, type Settings } from '../ui/settings/model';

afterEach(() => vi.unstubAllGlobals());

function setup(raw?: string) {
  const data = new Map<string, string>();
  if (raw !== undefined) data.set(settingsKey, raw);
  const events: string[] = [];
  const storage = {
    getItem(key: string) { events.push('read ' + key); return data.get(key) ?? null; },
    setItem(key: string, value: string) { events.push('write ' + key); data.set(key, value); },
    removeItem(key: string) { data.delete(key); },
  };
  vi.stubGlobal('localStorage', storage);
  const publish = vi.fn<(settings: Settings) => void>(() => { events.push('publish'); });
  return { storage, events, data, publish };
}

it('首次打开只读一次，完整偏好原样载入，不重写原文', () => {
  const { data, events } = setup();
  const defaults = defaultSettings();
  expect(loadAppSettings(defaults)).toEqual({ settings: defaults });
  expect(events).toEqual(['read heijin.settings.v1']);
  const saved = { ...defaults, display: { ...defaults.display, appearance: 'system', readingSize: 'large' },
    phone: { loanReminderDays: 0 }, theater: { length: 'six', perspective: 'first' }, diaryReferenceTurns: 0 };
  const raw = JSON.stringify(saved, null, 2);
  data.set(settingsKey, raw);
  expect(loadAppSettings(defaults)).toEqual({ settings: saved });
  expect(data.get(settingsKey)).toBe(raw);
  expect(events).toEqual(['read heijin.settings.v1', 'read heijin.settings.v1']);
});

it.each([
  ['损坏 JSON', '{'],
  ['未知顶层字段', JSON.stringify({ ...defaultSettings(), future: 1 })],
  ['未知子字段', JSON.stringify({ ...defaultSettings(), runtime: { ...defaultSettings().runtime, future: 1 } })],
  ['缺少必填字段', JSON.stringify({ ...defaultSettings(), prompts: undefined })],
  ['非法类型', JSON.stringify({ ...defaultSettings(), diaryReferenceTurns: '10' })],
  ['超时越界', JSON.stringify({ ...defaultSettings(), runtime: { ...defaultSettings().runtime, timeoutSeconds: 3601 } })],
])('%s 启动回退，保存时读取失败原样抛出，不覆盖原值', (_, raw) => {
  const { data, events, publish } = setup(raw);
  const defaults = defaultSettings();
  expect(loadAppSettings(defaults)).toEqual({ settings: defaults, warning: '本地设置无法读取，当前使用默认偏好；原数据未被覆盖。' });
  expect(() => appSettingsActions(defaults, publish).saveSettings(defaults)).toThrow();
  expect(events).toEqual(['read ' + settingsKey, 'read ' + settingsKey]);
  expect(data.get(settingsKey)).toBe(raw);
});

it('读取被拒只在启动时回退，保存时拒读、配额不足或解析失败均不发布', () => {
  const current = defaultSettings();
  const { storage, publish, data } = setup();
  const { saveSettings } = appSettingsActions(current, publish);
  const denied = new DOMException('读取不可用', 'SecurityError');
  const get = vi.spyOn(storage, 'getItem').mockImplementation(() => { throw denied; });
  expect(loadAppSettings(current).warning).toBeTruthy();
  expect(() => saveSettings(current)).toThrow(denied);
  get.mockRestore();
  const quota = new DOMException('空间不足', 'QuotaExceededError');
  const set = vi.spyOn(storage, 'setItem').mockImplementation(() => { throw quota; });
  expect(() => saveSettings({ ...current, diaryReferenceTurns: -1 })).toThrow();
  expect(set).not.toHaveBeenCalled();
  expect(() => saveSettings(current)).toThrow(quota);
  expect(set).toHaveBeenCalledOnce();
  expect(publish).not.toHaveBeenCalled();
  expect(data.size).toBe(0);
});

it('三方合并以磁盘为底，同字段本次编辑优先。写入规范化副本后发布并返回同一合并对象', () => {
  const base = defaultSettings();
  const disk = structuredClone(base);
  disk.display.readingMargin = 'wide';
  disk.runtime.timeoutSeconds = 240;
  disk.runtime.streamStory = false;
  const { publish, events, data } = setup(JSON.stringify(disk));
  const edit = { ...base, runtime: { ...base.runtime, timeoutSeconds: 180 }, theaterPrompt: '  测试  ' };
  const saved = appSettingsActions(base, publish).saveSettings(edit);
  expect(events).toEqual(['read ' + settingsKey, 'write ' + settingsKey, 'publish']);
  expect(publish.mock.calls[0][0]).toBe(saved);
  expect(saved).toMatchObject({ theaterPrompt: '  测试  ', display: { readingMargin: 'wide' },
    runtime: { timeoutSeconds: 180, streamStory: false } });
  const restored = loadAppSettings(defaultSettings()).settings;
  expect(restored).toEqual({ ...saved, theaterPrompt: '测试' });
  expect(data.get(settingsKey)).toBe(JSON.stringify(restored));
});

it('键已移除时从当前内存合并旧草稿，长期指令仍以打开时的原文判定改动', () => {
  const base = defaultSettings();
  const current = structuredClone(base);
  current.prompts.playerInstructions = '另一页提交';
  const { publish } = setup();
  const { saveSettings, savePlayerInstructions } = appSettingsActions(current, publish);
  const saved = saveSettings({ ...base, diaryReferenceTurns: 2 }, base);
  expect(saved).toEqual({ ...current, diaryReferenceTurns: 2 });
  savePlayerInstructions('原文', '原文');
  expect(loadAppSettings(base).settings).toEqual(saved);
  savePlayerInstructions('新内容', '原文');
  expect(loadAppSettings(base).settings).toEqual({ ...saved, prompts: { ...saved.prompts, playerInstructions: '新内容' } });
});

it('跨页事件只重读同区域同键的最新文档，缺失或损坏保留内存，卸载后不再监听', () => {
  const { storage, publish, events, data } = setup();
  const target = new EventTarget();
  vi.stubGlobal('window', target);
  const unsubscribe = subscribeAppSettings(publish);
  function notify(key: string | null = settingsKey, storageArea = storage) {
    target.dispatchEvent(Object.assign(new Event('storage'), { key, storageArea, newValue: JSON.stringify(defaultSettings()) }));
  }
  notify(null);
  notify('unrelated');
  notify(settingsKey, { ...storage });
  expect(events).toEqual([]);
  notify();
  data.set(settingsKey, '{');
  notify();
  expect(publish).not.toHaveBeenCalled();
  const latest = { ...defaultSettings(), diaryReferenceTurns: 0 };
  data.set(settingsKey, JSON.stringify(latest));
  notify();
  unsubscribe();
  notify();
  expect(publish).toHaveBeenCalledExactlyOnceWith(latest);
  expect(events).toEqual(['read ' + settingsKey, 'read ' + settingsKey, 'read ' + settingsKey, 'publish']);
});

it('App 偏好读写不访问渠道、助手、反馈和独立凭据', () => {
  const { storage, events, data, publish } = setup();
  const channel = newChannel('gemini');
  const config = defaultAiConfig();
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: 'test-model' };
  saveAiConfig(storage, config);
  const before = readAiConfig(storage);
  const vault = new CredentialVault(storage, storage);
  const value = crypto.randomUUID();
  vault.set(channel.id, value, true);
  events.length = 0;
  const { settings } = loadAppSettings(defaultSettings());
  appSettingsActions(settings, publish).saveSettings({ ...settings, actionSendShortcut: 'enter' });
  expect(events).toEqual(['read ' + settingsKey, 'read ' + settingsKey, 'write ' + settingsKey, 'publish']);
  expect(data.get(settingsKey)!.includes(value)).toBe(false);
  expect(vault.get(channel.id) === value).toBe(true);
  expect(readAiConfig(storage)).toEqual(before);
});
