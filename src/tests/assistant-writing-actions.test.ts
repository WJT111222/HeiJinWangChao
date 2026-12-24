import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ActionContext } from '../assistant/actions';
import { writingActions } from '../assistant/actions/writing';
import { settingsTools } from '../assistant/settingsTools';
import { registerTools } from '../assistant/tools';
import { builtInPresets, resolveStoryPreset } from '../presets/library';
import { presetSettingsKey, readPresetSettings, savePresetSettings, storyMode } from '../presets/settings';
import { hostNeedsRefresh, startAssistant } from '../presets/tavern/hostState';
import { readEffectivePrompt, readPromptResource } from '../prompts/loader';
import { promptOverrides, promptOverridesKey, savePromptOverrides } from '../prompts/overrides';
import { writeDocument } from '../services/local/documents';
import { defaultSettings, settingsKey, SettingsSchema } from '../ui/settings/model';

const docs = new Map<string, string>();
const store = vi.fn((key: string, value: string) => { docs.set(key, value); });
const id = 'peinture-1118';
const definition = builtInPresets.find(item => item.id === id)!;
const entry = 'wave-usage';
const prompt = 'writing.no_control';

beforeEach(async () => {
  docs.clear();
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('location', { search: '', reload: vi.fn() });
  vi.stubGlobal('localStorage', { getItem: (key: string) => docs.get(key) ?? null, setItem: store });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('禁止发送模型请求'); }));
  await startAssistant();
});
afterEach(() => {
  expect(location.reload).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
function setup(theaterPrompt?: string) {
  let current = { ...defaultSettings(), theaterPrompt };
  const ctx: ActionContext = {
    scope: null, game: vi.fn(), question: '', secrets: [], allowDiary: false, allowRequestContent: false,
    onVariablesSaved: vi.fn(), settings: () => current,
    saveSettings(next) {
      const saved = writeDocument(localStorage, settingsKey, SettingsSchema, next);
      current = { ...saved, theaterPrompt: saved.theaterPrompt };
      return saved;
    },
  };
  const tools = registerTools([...writingActions(ctx), ...settingsTools(ctx)]);
  const run = (name: string, args = {}, signal = new AbortController().signal) => tools.find(name)!.run(args, signal);
  const edit = async (name: string, args: object, signal?: AbortSignal) => (await run(name, args, signal)).evidence.operation;
  return { run, edit, ctx };
}

it('一次写入预设选择、开关、位置、名称、内容和采样，读回待刷新状态，不丢弃当前对话', async () => {
  const { run, edit } = setup();
  const args = { id: 'preset:' + id, select: true, entry, name: '使用须知', enabled: true, position: 2,
    content: '新说明', sampling: { temperature: 0.55 } };
  const receipt = await edit('preset_edit', args);
  expect(receipt).toMatchObject({ status: 'applied', detail: expect.stringContaining('刷新'), changes: expect.arrayContaining([
    { path: '/presets/selected', before: null, after: id },
    { path: '/presets/' + id + '/entries/' + entry + '/enabled', before: false, after: true },
    { path: '/presets/' + id + '/entries/' + entry + '/position', before: 1, after: 2 },
  ]) });
  expect(store).toHaveBeenCalledOnce();
  const saved = readPresetSettings();
  expect(storyMode(saved)).toBe(id);
  expect(hostNeedsRefresh(id)).toBe(true);
  const pack = await resolveStoryPreset({ definition, overrides: saved.packages[id] });
  expect(pack.sampling.temperature).toBe(0.55);
  expect(pack.entries[1]).toMatchObject({ identifier: entry, name: '使用须知', enabled: true, content: '新说明' });
  expect(await run('preset_read', { entry })).toMatchObject({ data: {
    pendingRefresh: true, activeId: null, saved: { selected: id }, position: 2, text: '新说明', name: '使用须知',
  } });
  expect(await run('settings_read', { section: 'prompts' })).toMatchObject({ data: { writingSource: null, pendingRefresh: true, saved: id } });
  expect((await edit('preset_edit', args))?.status).toBe('unchanged');
  expect(store).toHaveBeenCalledOnce();
  expect((await edit('preset_edit', { id, entry, reset: true, position: 1 }))?.status).toBe('applied');
  expect(readPresetSettings().packages[id]).toEqual({ version: definition.version, entries: {}, scripts: {}, sampling: { temperature: 0.55 } });
  expect((await edit('preset_edit', { id: 'native', select: true }))?.status).toBe('applied');
  expect(storyMode(readPresetSettings())).toBeNull();
  expect(await run('preset_read')).toMatchObject({ data: { pendingRefresh: false, delivery: 'native' } });
});

it('保留预设脚本数据，动态槽只改前缀，互斥切换的联动变更逐项回执', async () => {
  const secret = 'script-data-local-only';
  savePresetSettings({ enabled: false, selected: null, packages: {
    [id]: { version: definition.version, entries: {}, scripts: {}, variables: { local: secret } },
  } });
  const { edit, run } = setup();
  const result = await edit('preset_edit', { id, entry: 'wave-person-first', enabled: true });
  expect(result).toMatchObject({ status: 'applied', changes: expect.arrayContaining([
    { path: '/presets/' + id + '/entries/wave-person-third/enabled', before: true, after: false },
    { path: '/presets/' + id + '/entries/wave-person-first/enabled', before: false, after: true },
  ]) });
  expect(JSON.stringify(result)).not.toContain(secret);
  expect((await edit('preset_edit', { id, entry: 'chatHistory', content: '回顾' }))?.status).toBe('applied');
  expect(readPresetSettings().packages[id].entries.chatHistory).toEqual({ prefix: '回顾' });
  expect(readPresetSettings().packages[id].variables).toEqual({ local: secret });
  expect(await run('preset_read', { id, entry: 'chatHistory' })).toMatchObject({ data: { prefix: { text: '回顾' } } });
});

it('锁等待时其他页面已持久化或操作已取消，旧修改不覆盖新值', async () => {
  const { edit } = setup();
  const later = { version: definition.version, entries: { [entry]: { content: '新版本' } }, scripts: {} };
  const lock = vi.fn((_name: string, apply: () => unknown) => {
    savePresetSettings({ enabled: false, selected: null, packages: { [id]: later } });
    return Promise.resolve(apply());
  });
  vi.stubGlobal('navigator', { locks: { request: lock } });
  const args = { id, entry, content: '旧任务', select: true };
  expect((await edit('preset_edit', args))?.status).toBe('failed');
  expect(lock).toHaveBeenCalledWith('heijin.story-presets.mode', expect.any(Function));
  expect((await setup().edit('preset_edit', args, AbortSignal.abort()))?.status).toBe('failed');
  expect(readPresetSettings()).toEqual({ enabled: false, selected: null, packages: { [id]: later } });
  expect(store).toHaveBeenCalledOnce();
});

it('选用预设时目标条目无效、配置损坏或其他标签已切换均不写入', async () => {
  const { edit } = setup();
  expect((await edit('preset_edit', { id, select: true, entry: 'missing', enabled: true }))?.status).toBe('failed');
  docs.set(presetSettingsKey, JSON.stringify({ enabled: true, selected: id, packages: {} }));
  expect((await edit('preset_edit', { id, entry, enabled: true }))?.status).toBe('failed');
  docs.set(presetSettingsKey, '损坏');
  expect((await setup().edit('preset_edit', { id, select: true }))?.status).toBe('failed');
  expect(store).not.toHaveBeenCalled();
});

it('按模块保存空串与恢复默认，保留跨标签无关编辑并拒绝覆盖同一模块的新值', async () => {
  const { edit, run } = setup();
  const text = await readPromptResource(prompt);
  const other = { 'writing.style_general': '前台改动' };
  savePromptOverrides(other);
  expect(await edit('prompt_edit', { id: 'prompt:' + prompt, text: '' })).toMatchObject({
    status: 'applied', changes: [{ path: '/prompts/' + prompt, before: text, after: '' }],
  });
  expect(await readEffectivePrompt(prompt)).toBe('');
  expect(await run('prompt_read', { id: prompt })).toMatchObject({ data: { modified: true, text: '' } });
  expect((await edit('prompt_edit', { id: prompt, reset: true }))?.status).toBe('applied');
  expect(await readEffectivePrompt(prompt)).toBe(text);
  expect(promptOverrides()).toEqual(other);
  savePromptOverrides({ ...other, [prompt]: '新的覆盖' });
  expect((await edit('prompt_edit', { id: prompt, text: '迟到' }))?.status).toBe('failed');
  expect(await readEffectivePrompt(prompt)).toBe('新的覆盖');
  expect((await edit('prompt_edit', { id: '../invalid', text: '' }))?.status).toBe('failed');
});

it('旧版小剧场模板和覆盖并存时分步回报，保存失败不声称全部成功', async () => {
  const module = 'theater.novel';
  savePromptOverrides({ [module]: '模板' });
  const { edit, ctx } = setup('旧模板');
  store.mockImplementationOnce((key, value) => { docs.set(key, value); }).mockImplementationOnce(() => { throw Error('容量不足'); });
  expect(await edit('prompt_edit', { id: module, reset: true })).toMatchObject({
    status: 'partial', changes: [{ path: '/settings/theaterPrompt', before: '旧模板', after: undefined }],
  });
  expect(ctx.settings().theaterPrompt).toBeUndefined();
  expect(promptOverrides()[module]).toBe('模板');
  expect((await edit('prompt_edit', { id: module, reset: true }))?.status).toBe('applied');
  expect(JSON.parse(docs.get(promptOverridesKey)!)).toEqual({ overrides: {} });
  expect(await readEffectivePrompt(module)).toBe(await readPromptResource(module));
});

it('自主模式的提示词与预设写入仍走正式编辑器和结构校验', async () => {
  const { ctx } = setup();
  const tools = registerTools(writingActions(ctx, null));
  const signal = new AbortController().signal;
  const edit = (name: string, args: object) => tools.find(name)!.run(args, signal);
  expect((await edit('prompt_edit', { id: prompt, text: '观察人物自己的选择。' })).evidence.operation).toMatchObject({
    status: 'applied', changes: [expect.objectContaining({ path: '/prompts/' + prompt, after: '观察人物自己的选择。' })],
  });
  expect((await edit('preset_edit', { id, entry, content: '检查本段的叙事节奏。' })).evidence.operation?.status).toBe('applied');
  expect((await edit('preset_edit', { id, entry: 'missing', content: '无效' })).evidence.operation?.status).toBe('failed');
});
