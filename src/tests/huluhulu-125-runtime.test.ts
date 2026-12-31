import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { createTurnDraft, rerollStory, type TurnDraft } from '../domain/drafts';
import previous from '../presets/huluhulu/manifest.json';
import latest from '../presets/huluhulu/manifest-125.json';
import raw from '../presets/huluhulu/v1.2.5.json?raw';
import { canResumeWriting, captureStoryWriting, resolveStoryPreset } from '../presets/library';
import { assemblePreset } from '../presets/messages';
import type { PackageOverride } from '../presets/package';
import { scriptOrder } from '../presets/scriptOrder';
import { readPresetSettings, savePresetSettings } from '../presets/settings';
import { promptReady, TavernEvents, tavernEvents, tavernEventTypes, tavernGeneration } from '../presets/tavern/events';
import { presetHostAdapter } from '../presets/tavern/hostAdapters';
import {
  bindTavernPage, buttonEvent, currentTavernRequest, enterTavernChat, invalidatePresetRetry,
  pressScriptButton, registerRuntimeSettings, withTavernRequest, type PresetRetryLease, type StoryContext,
} from '../presets/tavern/hostState';
import { presetResponseText } from '../presets/tavern/responsePostprocess';
import { runtimePreset } from '../presets/tavern/runtimePreset';
import { storyFloors, variableStore } from '../presets/tavern/scriptVariables';
import { saveAiConfig } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { AiError } from '../services/ai/errors';
import type { AiMessage } from '../services/ai/protocols';
import { SaveRepository } from '../services/storage/saveRepository';
import { StoryStage } from '../workflows/storyStage';
import { game } from './fixtures/game';
import { talentAi, talentJson, talentStory } from './fixtures/talentAi';

const settingsKey = 'hulu-self-heal-settings:v1';
const lexiconKey = 'hulu-self-heal-lexicon:v1';
const sample = '海港灯塔';
const action = '去海港灯塔查看船只。';
const response = talentStory('海港的灯塔亮了，船只靠岸。');
const scanned = JSON.stringify({ terms: [sample] });
const fixedRandom = () => 0.375;
const scriptMath = () => Object.assign(Object.create(Math) as Math, { random: fixedRandom });
const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
function storage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value); },
    removeItem: (key: string) => { items.delete(key); },
  };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('sessionStorage', storage());
  savePresetSettings({ enabled: true, selected: latest.id, packages: {} });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type SelfHealApi = {
  getConfig(): { autoSelfHealEnabled: boolean; subModel: string };
  getLexicon(): Array<{ term: string; source: string; hits: number }>;
  saveLexicon(words: string[]): void;
  resolveSubApiTarget(options: object): { ok: boolean; via: string };
  sendSubApiRequest(target: object, messages: AiMessage[]): Promise<{ ok: boolean; text: string }>;
  getState(): { attemptCount: number; trialTerms: string[]; turnState: { awaitingSave?: boolean } };
};

// Run the registered runtime copy. Mock only the browser surface and HTTP, leaving
// script events, the host adapter, storage and generation lifecycle connected.
async function mount() {
  const { config, settings } = talentAi('openai');
  const vault = new CredentialVault(sessionStorage, localStorage);
  vault.set(config.channels[0].id, 'synthetic-hulu-key');
  saveAiConfig(localStorage, config);
  const transport = vi.fn<typeof fetch>(async () => talentJson('openai', scanned));
  vi.stubGlobal('fetch', transport);
  const preset = await resolveStoryPreset({ definition: latest });
  const [script] = scriptOrder(preset.scripts);
  const adapter = presetHostAdapter(latest.id)!;
  const runtime = runtimePreset(preset, vi.fn(), vi.fn());
  registerRuntimeSettings(runtime.flush, runtime.applyChanges, {
    function_calling: preset.data.function_calling === true,
    squash_system_messages: preset.data.squash_system_messages === true,
  }, runtime.syncSaved);
  const state = game();
  const draft = createTurnDraft(state.saveId, state.revision, 'turn-a', 'opening', action);
  const page: StoryContext = { stage: 'story', mode: 'opening', state, settings, draft, userInput: action, saveInstance: 'instance-a' };
  const execute = vi.fn<(command: string, lease?: PresetRetryLease) => Promise<void>>(async () => {});
  const unbind = bindTavernPage(() => page, () => {}, execute);
  enterTavernChat(state.saveId, page.saveInstance);
  const listeners: Array<{ stop(): void }> = [];
  onTestFinished(() => {
    for (const listener of listeners) listener.stop();
    unbind();
    adapter.dispose();
  });
  const input = { value: '', dispatchEvent: vi.fn() };
  const appendChild = vi.fn();
  const toggle = vi.fn();
  const document = {
    getElementById: (id: string) => id === 'player-input' ? input : null,
    querySelector: (selector: string) => selector === 'dialog.hulu-panel[open]' ? { appendChild } : null,
    createElement: () => ({
      style: {}, appendChild: vi.fn(), addEventListener: vi.fn(), querySelectorAll: () => [],
      querySelector: (selector: string) => selector === '#hulu-sh-auto' ? { addEventListener: toggle } : null,
    }),
  };
  const toastr = { info: vi.fn(), warning: vi.fn(), success: vi.fn(), error: vi.fn() };
  const realm = {
    document, localStorage, fetch: transport, AbortController, Event, setTimeout, clearTimeout, toastr, Math: scriptMath(),
    SillyTavern: { getContext: () => ({
      ...adapter.context(), name1: state.protagonist.name, chatCompletionSettings: runtime.native, isGenerating: !!currentTavernRequest(),
      chat: storyFloors().map(f => ({ name: f.name, is_user: f.role === 'user', mes: f.message })),
    }) },
    tavern_events: tavernEventTypes,
    getButtonEvent: (name: string) => buttonEvent(script.id, name),
    eventOn(key: string, fn: (...args: unknown[]) => unknown) { listeners.push(tavernEvents.on(key, fn)); },
  };
  Object.assign(realm, { window: realm });
  const frame = realm as unknown as Window & { __huluhuluSelfHealApi: SelfHealApi };
  adapter.install(frame);
  runInNewContext(adapter.executionSource?.(script) ?? script.content, realm);
  adapter.ready(frame);
  const api = frame.__huluhuluSelfHealApi;
  const models = () => transport.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).model);
  return { page, config, settings, vault, transport, models, api, execute, input, appendChild, toggle, toastr,
    runtime, press: (name: string) => pressScriptButton(script.id, name) };
}

it('两版共用脚本 ID，保留原有 120 草稿签名，独立读取和保存脚本变量', async () => {
  const old = await resolveStoryPreset({ definition: previous });
  const next = await resolveStoryPreset({ definition: latest });
  const [a] = scriptOrder(old.scripts), [b] = scriptOrder(next.scripts);
  expect(a.id).toBe(b.id);
  // Computed from the pre-125 registration. The runtime script contributes to the draft digest.
  expect(createHash('sha256').update(a.content).digest('hex')).toBe('99352cd17d592b01b5aaae91ad98079c9a8e4de6e1633ba2958074778b2bd4a5');
  const scope = { type: 'script', script_id: a.id };
  variableStore(old)(a.id, a.data).replaceVariables({ mock: '120' }, scope);
  const prompts = talentAi().settings.prompts;
  const selection = (definition: typeof previous) => ({ definition, overrides: readPresetSettings().packages[definition.id] });
  const draft = await captureStoryWriting(selection(previous), prompts);
  const vars = variableStore(next)(b.id, b.data);
  expect(vars.getVariables(scope)).toEqual(b.data);
  vars.replaceVariables({ mock: '125' }, scope);
  expect(variableStore(old)(a.id, a.data).getVariables(scope)).toEqual({ mock: '120' });
  expect(vars.getVariables(scope)).toEqual({ mock: '125' });
  expect(await canResumeWriting(draft, await captureStoryWriting(selection(previous), prompts), selection(previous))).toBe(true);
  expect(await canResumeWriting(draft, await captureStoryWriting(selection(latest), prompts), selection(latest))).toBe(false);
});

it('自愈词库在宿主对话框打开，设置与词库单独持久化并保留 120 的原键', async () => {
  const oldConfig = JSON.stringify({ autoSelfHealEnabled: false, subModel: '旧版模型' });
  const oldWords = JSON.stringify(['旧版词条']);
  localStorage.setItem(settingsKey, oldConfig);
  localStorage.setItem(lexiconKey, oldWords);
  const { api, press, toggle, appendChild, transport } = await mount();
  expect(api.getConfig().autoSelfHealEnabled).toBe(true);
  expect(api.getLexicon()).toEqual([]);
  await press('🛡️ 自愈词库');
  expect(appendChild).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'hulu-self-heal-modal-overlay' }));
  expect(toggle).toHaveBeenCalledExactlyOnceWith('change', expect.any(Function));
  toggle.mock.calls[0][1]({ target: { checked: false } });
  api.saveLexicon([sample]);
  expect(api.getConfig().autoSelfHealEnabled).toBe(false);
  expect(api.getLexicon().map(item => item.term)).toEqual([sample]);
  expect(JSON.parse(localStorage.getItem(settingsKey + ':' + latest.id)!)).toMatchObject({ autoSelfHealEnabled: false });
  expect(JSON.parse(localStorage.getItem(lexiconKey + ':' + latest.id)!)).toMatchObject([{ term: sample }]);
  expect(localStorage.getItem(settingsKey)).toBe(oldConfig);
  expect(localStorage.getItem(lexiconKey)).toBe(oldWords);
  expect(transport).not.toHaveBeenCalled();
});

it('缝合体检读取当前槽，顺毛急救区分玩家输入、开局继续与已有正文重写', async () => {
  const { page, runtime, press, toastr, execute, input, transport } = await mount();
  const slot = runtime.native.prompts.find(p => p.identifier === 'slot-top')!;
  slot.name = '合成槽标记';
  slot.content = '<slot_top>合成缝合内容</slot_top>';
  const order = runtime.native.prompt_order.find(t => t.character_id === 100001)!.order;
  const row = order.find(p => p.identifier === slot.identifier)!;
  row.enabled = true;
  await press('🩹 缝合体检');
  expect(toastr.info).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('合成槽标记'), undefined);
  row.enabled = false;
  await press('🩹 缝合体检');
  expect(toastr.info.mock.calls[1][0]).not.toContain('合成槽标记');
  expect(execute).not.toHaveBeenCalled();
  input.value = '查看港口。';
  await press('🫧 呼噜呼噜顺毛急救');
  expect(input.value).toBe('');
  expect(input.dispatchEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'input', bubbles: true }));
  // With no previous assistant turn the author asks to continue, with a full turn the button rewrites it.
  await press('🫧 呼噜呼噜顺毛急救');
  page.draft = rerollStory(page.draft!, { turnKind: 'opening', narrative: '海面上有一艘船。'.repeat(48), summary: '海面', variableGuide: [] });
  await press('🫧 呼噜呼噜顺毛急救');
  expect(execute.mock.calls.map(([command]) => command)).toEqual([
    '/send 查看港口。 | /trigger', '/send 继续推进当前场景。 | /trigger', '/preset-retry-force',
  ]);
  expect(transport).not.toHaveBeenCalled();
});

it('125 的指定连接和同源副请求均使用游戏渠道，分别只发送一次', async () => {
  const { api, config, models, transport } = await mount();
  for (const [subMode, via] of [['st_profile', 'connection_manager'], ['same_source', 'same_source_backend']]) {
    const target = api.resolveSubApiTarget({ ...api.getConfig(), subMode, subProfileId: config.channels[0].id });
    expect(target).toMatchObject({ ok: true, via });
    const result = await api.sendSubApiRequest(target, [{ role: 'user', content: action }]);
    expect(result).toMatchObject({ ok: true, text: scanned });
  }
  expect(models()).toEqual([api.getConfig().subModel, api.getConfig().subModel]);
  for (const [url] of transport.mock.calls) expect(String(url)).toBe(config.channels[0].baseUrl + '/chat/completions');
});

// The source script runs in a separate copy of the same VM environment. Its
// inputs are synthetic and independent of the production assembly functions.
it.each(['braille-output-mask', 'director-mandate', 'bottom-compliance-note'])(
  '%s 空项启用、填写、关闭和移除时的实际准备结果与原脚本逐字节一致', async id => {
    const { page, runtime, transport } = await mount();
    const bus = new TavernEvents();
    const user = page.state.protagonist.name;
    const header = { role: 'system' as const, content: 'HEADER-125' };
    const input = { role: 'user' as const, content: 'ACTION-125' };
    const edit = { role: id === 'bottom-compliance-note' ? 'user' as const : 'system' as const, content: 'EDIT-125' };
    const settings = { prompts: [{ identifier: id, content: '' }], prompt_order: [{ character_id: 100001,
      order: [{ identifier: id, enabled: true }] }] };
    const realm = {
      Math: scriptMath(), localStorage: storage(), tavern_events: tavernEventTypes, eventOn: bus.on.bind(bus),
      SillyTavern: { getContext: () => ({ name1: user, chat: [], chatCompletionSettings: settings }) },
    };
    Object.assign(realm, { window: realm });
    runInNewContext(JSON.parse(raw).extensions.tavern_helper.scripts[0].content, realm);
    const signatures = new Set<string>();
    for (const mode of ['空项', '填写', '关闭', '移除']) {
      const filled = mode === '填写';
      const enabled = mode !== '关闭';
      const deleted = mode === '移除';
      const content = filled ? edit.content : '';
      settings.prompts = deleted ? [] : [{ identifier: id, content }];
      settings.prompt_order[0].order = deleted ? [] : [{ identifier: id, enabled }];
      const chat = [header, input];
      if (filled) chat.splice(edit.role === 'system' ? 0 : chat.length, 0, edit);
      const event = { chat: structuredClone(chat), dryRun: false };
      await bus.emit('chat_completion_prompt_ready', event);
      const expected = digest(event.chat);
      signatures.add(expected);

      const order = ['slot-top', 'chatHistory'];
      if (!deleted) order.splice(edit.role === 'system' ? 0 : order.length, 0, id);
      const overrides: PackageOverride = {
        version: latest.version, entryOrder: order, scripts: {},
        entries: { 'slot-top': { enabled: true, content: header.content }, chatHistory: { enabled: true },
          ...(!deleted && { [id]: mode === '空项' ? {} : { enabled, content } }) },
      };
      runtime.syncSaved(overrides);
      const preset = await resolveStoryPreset({ definition: latest, overrides });
      const { messages } = assemblePreset(preset, { user, char: '旁白', markers: {}, history: [input] }, fixedRandom);
      const ready = await withTavernRequest(page, 'openai', 'normal', overrides, () => promptReady(messages, false));
      expect(digest(ready), mode).toBe(expected);
      expect(ready.filter(m => m.content.includes(edit.content)).length).toBe(Number(filled));
    }
    // Enabled dynamic text, player text, and no text. Disabled and deleted agree.
    expect(signatures.size).toBe(3);
    expect(transport).not.toHaveBeenCalled();
  },
);

it('仅 125 的响应桥接处理当前回复，缝合预览不启动自愈或修改原消息', async () => {
  const { api, transport, execute } = await mount();
  const messages = [{ role: 'system' as const, content: '<slot_style>合成样式</slot_style>' },
    { role: 'system' as const, content: '<builtin_daily_style>合成旧样式</builtin_daily_style>' }];
  const before = structuredClone(api.getState());
  const preview = (await promptReady(messages, true)).map(m => m.content).join('');
  expect(preview).toContain('合成样式');
  expect(preview).not.toContain('合成旧样式');
  expect(messages[1].content).toBe('<builtin_daily_style>合成旧样式</builtin_daily_style>');
  expect(api.getState()).toEqual(before);
  const text = '<slot_style>甲\u2800乙</slot_style>';
  expect(presetResponseText(latest.id, text)).toBe('甲乙');
  expect(presetResponseText(previous.id, text)).toBe(text);
  expect(transport).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
});

async function rejectTurn(page: StoryContext, error: AiError, cancel = false) {
  const controller = new AbortController();
  const task = withTavernRequest(page, 'openai', 'normal', undefined,
    () => tavernGeneration('normal', controller.signal, false, 1, async () => {
      await promptReady([{ role: 'user', content: action }], false);
      if (cancel) controller.abort();
      throw error;
    }));
  await expect(task).rejects.toMatchObject({ code: error.code });
}

it.each(['取消', '供应商限流'] as const)('%s 后无诊断和自愈补发', async reason => {
  const { page, execute, transport, api } = await mount();
  const cancel = reason === '取消';
  await rejectTurn(page, cancel ? new AiError('cancelled') : new AiError('rate_limit', 429), cancel);
  await vi.advanceTimersByTimeAsync(180);
  expect(transport).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
  expect(api.getLexicon()).toEqual([]);
});

it.each(['切档', '换回合', '切版', '取消重试'] as const)('空回复后%s，迟到诊断不能触发补发或写回', async change => {
  const { page, execute, transport, api } = await mount();
  let release!: (reply: Response) => void;
  const pending = new Promise<Response>(resolve => { release = resolve; });
  transport.mockReturnValueOnce(pending);
  await rejectTurn(page, new AiError('empty'));
  expect(transport).toHaveBeenCalledTimes(1);
  if (change === '切档') {
    page.state = game('save-b');
    enterTavernChat(page.state.saveId, page.saveInstance);
  } else if (change === '换回合') {
    page.draft = { ...page.draft!, turnId: 'turn-b' };
  } else if (change === '切版') {
    savePresetSettings({ ...readPresetSettings(), selected: previous.id });
  } else invalidatePresetRetry();
  release(talentJson('openai', scanned));
  await vi.advanceTimersByTimeAsync(180);
  expect(transport).toHaveBeenCalledTimes(1);
  expect(execute).not.toHaveBeenCalled();
  expect(api.getState().trialTerms).toEqual([]);
  expect(api.getLexicon()).toEqual([]);
});

it.each(['正常正文', '自愈成功', '自愈后草稿保存失败'] as const)('%s 时核对真实请求、候选写入及词库', async scenario => {
  const { page, config, vault, settings, execute, models, transport, api } = await mount();
  const repository = await SaveRepository.open('hulu-125', new IDBFactory());
  const stage = new StoryStage(repository);
  const saved = vi.fn();
  const handle = tavernEvents.on('story_saved', saved);
  onTestFinished(() => { handle.stop(); stage.dispose(); repository.close(); });
  await repository.create(page.state);
  let draft = page.draft!;
  await repository.saveDraft(draft, null);
  const generate = (presetRetry: boolean) => stage.generate({ draft, config, settings, vault, presetRetry,
    onFailureSaved: failed => { page.draft = draft = failed; } });
  const retry = scenario !== '正常正文';
  const fail = scenario === '自愈后草稿保存失败';
  if (retry) {
    transport.mockResolvedValueOnce(talentJson('openai', '')).mockResolvedValueOnce(talentJson('openai', scanned));
    await expect(generate(false)).rejects.toMatchObject({ code: 'empty' });
    expect(draft.stageStatus.story).toBe('failed');
    expect(saved).not.toHaveBeenCalled();
    expect(models()).toEqual(['story', api.getConfig().subModel]);
  }
  transport.mockResolvedValueOnce(talentJson('openai', response));
  const write = repository.saveDraft.bind(repository);
  const save = vi.spyOn(repository, 'saveDraft').mockImplementation(async (...args) => {
    expect(api.getLexicon()).toEqual([]);
    if (retry) expect(api.getState()).toMatchObject({ trialTerms: [sample], turnState: { awaitingSave: true } });
    if (fail) throw new Error('模拟草稿写入失败');
    return write(...args);
  });
  let candidate: Promise<TurnDraft> | undefined;
  if (retry) {
    execute.mockImplementation(async () => { candidate = generate(true); await candidate; });
    await vi.advanceTimersByTimeAsync(180);
    expect(execute).toHaveBeenCalledExactlyOnceWith('/trigger', expect.objectContaining({
      saveId: draft.saveId, turnId: draft.turnId, saveInstance: page.saveInstance, presetId: latest.id,
    }));
  } else candidate = generate(false);
  if (fail) {
    await expect(candidate).rejects.toThrow('模拟草稿写入失败');
    expect(await repository.loadDraft(draft.saveId)).toEqual(draft);
    expect(saved).not.toHaveBeenCalled();
    expect(api.getLexicon()).toEqual([]);
  } else {
    const persisted = await candidate!;
    expect(persisted.storyWriting).toMatchObject({ source: 'preset', id: latest.id });
    expect(persisted.story?.narrative).toContain('船只靠岸');
    expect(await repository.loadDraft(draft.saveId)).toEqual(persisted);
    expect(saved).toHaveBeenCalledExactlyOnceWith({ saveId: draft.saveId, turnId: draft.turnId });
    if (retry) {
      const learned = [{ term: sample, source: 'learned', hits: 1 }];
      expect(api.getLexicon()).toMatchObject(learned);
      await tavernEvents.emit('story_saved', { saveId: draft.saveId, turnId: draft.turnId });
      expect(api.getLexicon()).toMatchObject(learned);
    } else expect(api.getLexicon()).toEqual([]);
  }
  await vi.advanceTimersByTimeAsync(180);
  expect(save).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledTimes(Number(retry));
  expect(models()).toEqual(retry ? ['story', api.getConfig().subModel, 'story'] : ['story']);
  expect((await repository.load(draft.saveId)).journal).toHaveLength(0);
});
