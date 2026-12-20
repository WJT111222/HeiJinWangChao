import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { readSession } from '../assistant/session';
import { runTask } from '../assistant/task';
import type { AssistantModel } from '../assistant/taskTypes';
import { presetSettingsKey, readPresetSettings, storyMode } from '../presets/settings';
import { hostNeedsRefresh, startAssistant } from '../presets/tavern/hostState';
import { defaultAiConfig, newChannel, readAiConfig, saveAiConfig } from '../services/ai/configuration';
import { resolveModelRoute } from '../services/ai/snapshot';
import { SaveRepository } from '../services/storage/saveRepository';
import type { GenerationReceipt } from '../ui/game/generationReceipt';
import { defaultSettings, settingsKey } from '../ui/settings/model';
import { completeDraft, submission } from './fixtures/turn';
import { worldState } from './fixtures/world';

const route = 'model_route_set', resume = 'workflow_resume';
const world = { stage: 'world', modelId: 'world-v2' };
const story = { stage: 'story', modelId: 'story-v2' };
const ordered = '请先把场外模型改为 world-v2，再恢复未完成阶段并结算。';
const timeout = '请先把生成超时调整到300秒，然后继续未完成阶段并结算。';
const preset = '请先切换文学预设到 peinture-1118，再继续未完成阶段并结算。';
const signal = new AbortController().signal;

afterEach(() => vi.unstubAllGlobals());

async function setup(question: string) {
  const docs = new Map<string, string>();
  const storage = {
    getItem: (key: string) => docs.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => { docs.set(key, value); }),
    removeItem: (key: string) => docs.delete(key),
  };
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('location', { search: '', reload: vi.fn() });
  await startAssistant();
  const config = defaultAiConfig();
  config.channels = [{ ...newChannel(), id: 'primary', defaultModel: 'story-v1' }];
  config.routes.story = { channelId: 'primary', modelId: '' };
  config.routes.world = { mode: 'independent', channelId: 'primary', modelId: 'world-v1' };
  saveAiConfig(storage, config);
  const repository = await SaveRepository.open('order', indexedDB);
  onTestFinished(() => repository.close());
  const state = worldState();
  await repository.create(state);
  const draft = await completeDraft(repository);
  const basis = await repository.loadGame(state.saveId);
  const scope = { saveId: state.saveId, createdAt: state.createdAt, instance: basis.instance };
  let current = defaultSettings();
  const saveSettings = vi.fn((next: typeof current) => {
    storage.setItem(settingsKey, JSON.stringify(next));
    return current = next;
  });
  const requests: { world: string; story: string; timeout: number }[] = [];
  const start = vi.fn(async (receipt: GenerationReceipt) => {
    const actual = readAiConfig(storage);
    requests.push({ world: resolveModelRoute(actual, 'world').model,
      story: resolveModelRoute(actual, 'story').model, timeout: current.runtime.timeoutSeconds });
    receipt.committed = await repository.commitTurn(submission(draft, ''));
  });
  const session = readSession({
    scope, repository, settings: () => current, actions: { onVariablesSaved: vi.fn(), saveSettings },
    workflow: {
      entries: [], diagnosticScope: { saveRef: state.saveId, turnRef: draft.turnId },
      workflowLabel: '', diagnosticRecovery: '', busy: false,
      actions: { ...basis, stages: {}, resume: { start, cancel: vi.fn() } },
    },
  }, [], question, []);
  await session.beforeModel();
  const call = async (name: string, args = {}) => (await session.tools.find(name)!.run(args, signal)).evidence.operation!;
  async function blocked() {
    const result = await call(resume);
    expect(start).not.toHaveBeenCalled();
    expect(requests).toEqual([]);
    expect(result).toMatchObject({ status: 'skipped', changes: [] });
    expect(await repository.loadGame(state.saveId)).toEqual(basis);
  }
  return { session, start, requests, call, blocked, saveSettings, storage, docs };
}

it('明确要求先切换场外模型时，未调用前置工具不发起恢复', async () => {
  const { blocked } = await setup('请先切换场外模型，再恢复未完成阶段并结算。');
  await blocked();
});

it('模型在同批次排反次序，跳过早到的恢复，修正后只用新配置发起一次', async () => {
  const { session, requests, start } = await setup(ordered);
  const model = vi.fn<AssistantModel>()
    .mockResolvedValueOnce({ text: '', calls: [
      { id: 'early', name: resume, args: {} }, { id: 'change', name: route, args: world },
    ] })
    .mockResolvedValueOnce({ text: '', calls: [{ id: 'after', name: resume, args: {} }] })
    .mockResolvedValueOnce({ text: '已处理' });
  const result = await runTask({ ...session, question: ordered, previous: [], native: true, inGame: true,
    secrets: [], label: 'mock', model, signal, update: vi.fn() });
  expect(requests).toEqual([{ world: 'world-v2', story: 'story-v1', timeout: 120 }]);
  expect(start).toHaveBeenCalledOnce();
  expect(result.receipts.map(row => row.evidence.operation?.status)).toEqual(['skipped', 'applied', 'applied']);
});

it('被拒绝的正文路由操作不能代替已经指定的场外路由', async () => {
  const { call, blocked } = await setup(ordered);
  expect((await call(route, story)).status).toBe('failed');
  await blocked();
});

it('前置参数校验失败后可更正，核实保存后才发起工作流', async () => {
  const { call, blocked, requests } = await setup(timeout);
  expect((await call('settings_update', { runtime: { timeoutSeconds: -1 } })).status).toBe('failed');
  await blocked();
  expect((await call('settings_update', { runtime: { timeoutSeconds: 300 } })).status).toBe('applied');
  expect((await call(resume)).status).toBe('applied');
  expect(requests).toMatchObject([{ timeout: 300 }]);
});

it('前置设置结果未知时不使用旧设置继续', async () => {
  const { call, blocked, saveSettings } = await setup(timeout);
  saveSettings.mockImplementationOnce(next => next);
  expect((await call('settings_update', { runtime: { timeoutSeconds: 300 } })).status).toBe('unknown');
  await blocked();
});

it.each(['partial', 'applied'] as const)('预设磁盘写入 %s 但页面尚未生效时不发起恢复', async status => {
  const { call, blocked, storage, docs } = await setup(preset);
  if (status === 'partial') storage.setItem.mockImplementationOnce((key, value) => {
    docs.set(key, value);
    if (key === presetSettingsKey) throw Error('模拟落盘后的宿主同步异常');
  });
  expect((await call('preset_edit', { id: 'peinture-1118', select: true })).status).toBe(status);
  expect(storyMode(readPresetSettings())).toBe('peinture-1118');
  expect(hostNeedsRefresh('peinture-1118')).toBe(true);
  await blocked();
});

it('同一工具的正文分配成功不代替另一项场外分配', async () => {
  const { call, blocked, requests } = await setup('先把场外模型改为 world-v2，同时把正文模型改为 story-v2，再继续未完成阶段并结算。');
  expect((await call(route, story)).status).toBe('applied');
  await blocked();
  expect((await call(route, world)).status).toBe('applied');
  expect((await call(resume)).status).toBe('applied');
  expect(requests).toMatchObject([{ world: 'world-v2', story: 'story-v2' }]);
});

it('目的相互独立，显示设置失败不阻止玩家要求的恢复', async () => {
  const { call, requests, storage } = await setup('请把阅读字号改为大号。另请继续未完成阶段并结算。');
  const other = defaultSettings();
  other.display.readingSize = 'small';
  storage.setItem(settingsKey, JSON.stringify(other));
  expect(await call('settings_update', { display: { readingSize: 'large' } })).toMatchObject({
    status: 'failed', detail: expect.stringContaining('未覆盖'),
  });
  expect((await call(resume)).status).toBe('applied');
  expect(requests).toMatchObject([{ world: 'world-v1' }]);
});

it('指定的模型已经生效并核实无须更改也可以继续', async () => {
  const { call, requests } = await setup('请先把场外模型改为 world-v1，再恢复未完成阶段并结算。');
  expect((await call(route, { stage: 'world', modelId: 'world-v1' })).status).toBe('unchanged');
  expect((await call(resume)).status).toBe('applied');
  expect(requests).toMatchObject([{ world: 'world-v1' }]);
});

it('场外模型切换并复读成功后，恢复入口实际观察到新模型', async () => {
  const { session, call, requests } = await setup(ordered);
  expect((await call(route, world)).status).toBe('applied');
  await session.beforeModel();
  await session.refresh();
  expect((await call(resume)).status).toBe('applied');
  expect(requests).toEqual([{ world: 'world-v2', story: 'story-v1', timeout: 120 }]);
});

it('玩家先要求恢复，另委托切换模型，不倒置成先修改再恢复', async () => {
  const { call, requests } = await setup('请继续未完成阶段并结算。另请把场外模型改为 world-v2。');
  expect((await call(resume)).status).toBe('applied');
  expect(requests).toMatchObject([{ world: 'world-v1' }]);
  expect((await call(route, world)).status).toBe('applied');
  expect(resolveModelRoute(readAiConfig(localStorage), 'world').model).toBe('world-v2');
});

it('一个补丁可以满足两项前置，空补丁和只改一项都不能继续', async () => {
  const { call, blocked, requests } = await setup('先把生成超时调整至300秒，关闭正文流式，再恢复未完成阶段并结算。');
  await call('settings_update', { runtime: {} });
  await blocked();
  expect((await call('settings_update', { runtime: { timeoutSeconds: 300 } })).status).toBe('applied');
  await blocked();
  expect((await call('settings_update', { runtime: { timeoutSeconds: 300, streamStory: false } })).status).toBe('applied');
  expect((await call(resume)).status).toBe('applied');
  expect(requests).toMatchObject([{ timeout: 300 }]);
});

it('没有指定目标的切换需要真正切换，空操作不能带着旧配置继续', async () => {
  const { call, blocked } = await setup('先切换场外模型再恢复未完成阶段并结算。');
  expect((await call(route, { stage: 'world', modelId: 'world-v1' })).status).toBe('unchanged');
  await blocked();
  expect((await call(route, world)).status).toBe('applied');
  expect((await call(resume)).status).toBe('applied');
});

it('“切换到…后再继续”也须核实指定路由，不能把顺序词当作模型名', async () => {
  const { call, requests, blocked } = await setup('把场外模型切换到 world-v2 后再继续未完成阶段并结算。');
  await blocked();
  expect((await call(route, world)).status).toBe('applied');
  expect((await call(resume)).status).toBe('applied');
  expect(requests).toMatchObject([{ world: 'world-v2' }]);
});

it.each([
  '先切换场外模型再重新生成场外并结算。',
  '先把场外模型切换到 world-v2 后再重新请求场外并结算。',
  '先切换场外模型然后重跑场外并结算。',
  '先将场外模型改为 world-v2 然后再重新生成场外并结算。',
])('无标点连续委托先核实新路由，早到的恢复不计费 · %s', async question => {
  const { call, blocked, requests, start } = await setup(question);
  await blocked();
  expect((await call(route, world)).status).toBe('applied');
  expect((await call(resume)).status).toBe('applied');
  expect(start).toHaveBeenCalledOnce();
  expect(requests).toMatchObject([{ world: 'world-v2' }]);
});

it('无标点的否定请求未委托恢复，不能拆出单独的正向委托', async () => {
  const { session, requests } = await setup('请切换场外模型，不要再重新生成场外并结算。');
  expect(session.tools.find(resume)).toBeUndefined();
  expect(requests).toEqual([]);
});
