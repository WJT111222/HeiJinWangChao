import { usesSpreset } from '../spreset/definition';
import type { ComposeInput } from '../../prompts/context';
import isEqual from 'lodash/isEqual';
import type { PackageOverride } from '../package';
import type { Protocol } from '../../services/ai/configuration';
import { AiError } from '../../services/ai/errors';
import { builtInPresets, captureAssistantSelection, type AssistantSelection } from '../library';
import { enableNativeDelivery, nativeDeliveryId, readPresetSettings, savePresetSettings, storyMode } from '../settings';
import type { GenerationType } from './events';
import { tavernEvents } from './events';
import type { OfficialEdition } from '../../domain/worldbook/mainWorldbook';

export type StoryContext = ComposeInput & { readEdition?: () => Promise<OfficialEdition>; stage: 'story'; saveInstance?: string };
export interface ScriptButton { name: string; visible: boolean }
export interface ScriptInstance {
  id: string;
  name: string;
  status: '加载中' | '已初始化' | '已停用' | '出错';
  buttons: ScriptButton[];
  phases: Record<string, string>;
  /** Latest safe diagnostic. A ready instance can report runtime errors. */
  error?: string;
  edition?: string;
}
const listeners = new Set<() => void>();
let instances: ScriptInstance[] = [];
export const assistantView = {
  subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  snapshot: () => instances,
  publish() { instances = [...instances]; for (const fn of listeners) fn(); },
  add(instance: ScriptInstance) { instances.push(instance); this.publish(); },
};
export const buttonEvent = (id: string, name: string) => JSON.stringify(['script_button', id, name]);
export function pressScriptButton(id: string, name: string) {
  return tavernEvents.emit(buttonEvent(id, name));
}

let lastChat: string | undefined;
let retryEpoch = 0;
export function enterTavernChat(saveId: string, instance?: string) {
  const key = JSON.stringify([saveId, instance]);
  if (lastChat === key) return;
  retryEpoch++;
  lastChat = key;
  void tavernEvents.emit('chat_id_changed', saveId).catch(() => console.warn('酒馆聊天切换监听失败'));
}
let pageContext: (() => StoryContext | undefined) | undefined;
let preparePageRefresh: (() => void | (() => void)) | undefined;
export interface PresetRetryLease { epoch: number; presetId?: string; saveId: string; saveInstance?: string; turnId: string }
export function invalidatePresetRetry() { retryEpoch++; }
export function capturePresetRetryLease(presetId = pageMode ?? undefined): PresetRetryLease | undefined {
  const input = request?.input;
  if (!input?.draft) return undefined;
  return { epoch: retryEpoch, presetId, saveId: input.state.saveId, saveInstance: input.saveInstance, turnId: input.draft.turnId };
}
export function isPresetRetryLeaseCurrent(lease: PresetRetryLease | undefined) {
  const page = pageContext?.();
  if (lease?.presetId && (hostNeedsRefresh(lease.presetId) || storyMode(readPresetSettings()) !== lease.presetId)) return false;
  return !!lease && lease.epoch === retryEpoch && page?.state.saveId === lease.saveId
    && page.saveInstance === lease.saveInstance && page.draft?.turnId === lease.turnId;
}
let pagePresetAction: ((command: string, lease?: PresetRetryLease) => Promise<void>) | undefined;
export function bindTavernPage(context: () => StoryContext | undefined, prepare: () => void | (() => void),
  presetAction?: (command: string, lease?: PresetRetryLease) => Promise<void>) {
  pageContext = context;
  preparePageRefresh = prepare;
  pagePresetAction = presetAction;
  return () => { if (pageContext === context) { pageContext = undefined; preparePageRefresh = undefined; pagePresetAction = undefined; } };
}
export function runPresetAction(command: string, lease?: PresetRetryLease) {
  if (lease && !isPresetRetryLeaseCurrent(lease)) return Promise.resolve();
  return pagePresetAction?.(command, lease) ?? Promise.reject(new Error('当前游戏页面不可执行预设操作'));
}
type GenerationSettings = { function_calling: boolean; squash_system_messages: boolean };
// An independent theater realm supplies only the author and the current literary turn.
// No mainline draft, journal or page bindings are reachable through this context.
export interface TheaterChat { id: string; author: string; task: string }
let runtimePresetId: string | undefined;
let request: { presetId?: string; input?: StoryContext; chat?: TheaterChat; protocol: Protocol; type: GenerationType; settings: GenerationSettings; variables: PackageOverride['scriptVariables'] } | undefined;
export const currentStoryContext = () => request?.input ?? pageContext?.();
export const currentTavernRequest = () => request;
export async function withTheaterChat<T>(chat: TheaterChat, protocol: Protocol, overrides: PackageOverride | undefined, work: () => Promise<T>) {
  request = { presetId: runtimePresetId, chat, protocol, type: 'normal',
    settings: { function_calling: false, squash_system_messages: false, ...baseSettings, ...overrides?.assistant },
    variables: overrides?.scriptVariables };
  try { return await work(); } finally { request = undefined; }
}
export async function withTavernRequest<T>(input: StoryContext, protocol: Protocol, type: GenerationType, overrides: PackageOverride | undefined, work: () => Promise<T>) {
  if (!baseSettings) return work();
  if (request) throw new AiError('configuration', undefined, { fieldPath: 'tavern.busy' });
  const page = pageContext?.();
  const saveInstance = page?.state.saveId === input.state.saveId ? page.saveInstance : undefined;
  request = { presetId: runtimePresetId, input: { ...input, saveInstance }, protocol, type, settings: Object.freeze({ ...baseSettings, ...overrides?.assistant }), variables: overrides?.scriptVariables };
  try { return await work(); } finally { request = undefined; }
}
let baseSettings: GenerationSettings | undefined;
let savePending: (() => boolean) | undefined;
let snapshotChanges: ((override: PackageOverride) => void) | undefined;
let syncSaved: ((override?: PackageOverride) => void) | undefined;
export function readEditorOverride(id: string) {
  savePending?.();
  return readPresetSettings().packages[id];
}
export function storeEditorOverride(id: string, expected: PackageOverride | undefined, next?: PackageOverride) {
  savePending?.();
  const saved = readPresetSettings();
  if (!isEqual(saved.packages[id], expected)) throw new Error('配置已在另一处更新，请重新打开后编辑。');
  const active = saved.enabled && saved.selected === id;
  const reload = active && !isEqual(expected?.scripts ?? {}, next?.scripts ?? {});
  if (reload && request) throw new Error('恢复脚本启动偏好前，请完成或取消当前生成。');
  const rollback = reload ? preparePageRefresh?.() : undefined;
  try {
    if (next) saved.packages[id] = next;
    else delete saved.packages[id];
    savePresetSettings(saved);
  } catch (error) {
    rollback?.();
    throw error;
  }
  if (active) syncSaved?.(next);
  return reload;
}
export function registerRuntimeSettings(flush: () => boolean, apply: (override: PackageOverride) => void, defaults: GenerationSettings, sync: (override?: PackageOverride) => void, presetId?: string) {
  runtimePresetId = presetId;
  syncSaved = sync;
  savePending = flush; snapshotChanges = apply; baseSettings = defaults;
}
// Two tabs may confirm different choices from the same displayed state.
export function withStoryModeLock<T>(apply: () => T) {
  return globalThis.navigator?.locks ? navigator.locks.request('heijin.story-presets.mode', apply) : apply();
}
export function switchPreset(id: string | null, resetCorrupt = false, expectedMode?: string | null) {
  return withStoryModeLock(() => applyMode(id, resetCorrupt, expectedMode));
}
interface DeferredEdit { expected?: PackageOverride; next?: PackageOverride }
// Called under the editor lock. Keep the current page and store mode + entry edits in one document write.
export function selectPresetOnRefresh(id: string | null, expectedMode: string | null, edit: DeferredEdit) {
  applyMode(id, false, expectedMode, edit);
}
function applyMode(id: string | null, resetCorrupt: boolean, expectedMode?: string | null, deferred?: DeferredEdit) {
  if (request) throw new Error('请先完成或取消当前生成。');
  if (id && id !== nativeDeliveryId && !builtInPresets.some(p => p.id === id)) throw new Error('所选内置预设不存在。');
  const rollbackInput = deferred ? undefined : preparePageRefresh?.();
  try {
    savePending?.();
    const settings = resetCorrupt && new URLSearchParams(location.search).get('safe') === '1' ? { enabled: false, selected: null, packages: {} } : readPresetSettings();
    if (expectedMode !== undefined && storyMode(settings) !== expectedMode) throw new Error('设置已在其他页面更改，请刷新后重试。');
    if (id === nativeDeliveryId && settings.enabled) throw new Error('请先关闭文学预设。');
    if (deferred && id) {
      if (!isEqual(settings.packages[id], deferred.expected)) throw new Error('词条配置已在另一处更新，请重新读取。');
      if (deferred.next) settings.packages[id] = deferred.next;
    }
    const native = id === nativeDeliveryId;
    if (native) enableNativeDelivery(settings);
    else delete settings.packages[nativeDeliveryId];
    savePresetSettings({ ...settings, enabled: !!id && !native, selected: native ? null : id });
    if (id !== pageMode) invalidatePresetRetry();
  } catch (error) {
    rollbackInput?.();
    throw error;
  }
  if (!deferred) location.reload();
  else if (id && id === pageMode) syncSaved?.(deferred.next);
}
let initialized = false;
let startup: Promise<void> | undefined;
function modeOf(selected: AssistantSelection) {
  return typeof selected === 'string' ? selected : selected?.definition.id ?? null;
}
let pageMode: string | null | undefined;
export function hostNeedsRefresh(mode: string | null) {
  return pageMode !== undefined && mode !== pageMode;
}
export function startAssistant() {
  if (startup) return startup;
  startup = (async () => {
    if (new URLSearchParams(location.search).get('safe') === '1') return;
    const selected = captureAssistantSelection();
    pageMode = modeOf(selected);
    if (!selected || usesSpreset(selected)) return;
    const { loadAssistant } = await import('./scriptHost');
    await loadAssistant(selected);
  })().then(() => { initialized = true; }).catch(error => {
    if (!instances.some(i => i.status === '出错')) assistantView.add({ id: 'loader', name: '酒馆助手', status: '出错', buttons: [], phases: {}, error: '酒馆助手 · 初始化失败：预设资源或脚本宿主未能加载。' });
    throw error;
  });
  void startup.catch(() => undefined); // Startup errors stay visible, and are rethrown at the generation gate.
  return startup;
}
export async function ensureNativeDeliveryHost(signal?: AbortSignal) {
  if (!startup || pageMode !== nativeDeliveryId)
    throw new AiError('configuration', undefined, { fieldPath: 'tavern.initialization' });
  if (!initialized) await awaitAssistant(signal ?? new AbortController().signal);
}
export function assistantStarting() { return startup && !initialized; }
export function captureAssistantPreferences(allowNativeDelivery = true): AssistantSelection {
  const selected = captureAssistantSelection();
  if (hostNeedsRefresh(modeOf(selected))) throw new AiError('configuration', undefined, { fieldPath: 'tavern.refresh_required' });
  if (selected === nativeDeliveryId && !allowNativeDelivery) return null;
  if (!selected) return null;
  if (assistantView.snapshot().some(row => row.status === '出错')) throw new AiError('configuration', undefined, { fieldPath: 'tavern.initialization' });
  if (selected === nativeDeliveryId) return nativeDeliveryId;
  if (initialized && snapshotChanges) {
    const override = selected.overrides ??= { version: selected.definition.version, entries: {}, scripts: {} };
    snapshotChanges(override); // Apply live edits to this request copy; only an explicit save persists them.
  }
  return selected;
}
export async function awaitAssistant(signal: AbortSignal) {
  if (!startup) return;
  signal.throwIfAborted();
  const cancelled = () => new AiError('cancelled');
  let abort!: () => void;
  const stop = new Promise<never>((_, reject) => { abort = () => reject(cancelled()); signal.addEventListener('abort', abort, { once: true }); });
  try { await Promise.race([startup, stop]); savePending?.(); }
  catch { throw signal.aborted ? cancelled() : new AiError('configuration', undefined, { fieldPath: 'tavern.initialization' }); }
  finally { signal.removeEventListener('abort', abort); }
}
