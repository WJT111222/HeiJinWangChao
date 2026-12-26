import { incidentFromLog, previewIncidents } from '../services/feedback/incidents';
import { expect, it } from 'vitest';
import { planNpcSummary, parseNpcSummary, applyNpcSummary, npcSummaryCandidates } from '../domain/memories/npcMemory';
import { planCompression } from '../domain/memories/compression';
import { npcMemoryState, npcSummaryOutput } from './fixtures/npcMemory';
import { compressionState } from './fixtures/compression';
it('NPC在20条触发，准确处理15条且保留全部原始来源和5条活跃记忆', () => {
  const state = npcMemoryState(20), batch = planNpcSummary(state, 'npc-a');
  expect(batch?.entries).toHaveLength(15);
  const result = parseNpcSummary(JSON.stringify(npcSummaryOutput(batch!)), batch!, 'v2');
  const after = applyNpcSummary(state, batch!, result);
  expect(after.npc).toEqual(state.npc);
  expect(npcSummaryCandidates(after, 'npc-a')).toHaveLength(5);
});
it('完整公共批次超预算时整批失败，不能默默改小', () => {
  const state = compressionState();
  state.memories.short.forEach(entry => { entry.text = '完整的真实历史'.repeat(300); });
  expect(() => planCompression(state)).toThrow();
});

import { defaultSettings, SettingsSchema } from '../ui/settings/model';
import { defaultSummaryConfig, SummaryConfigSchema } from '../domain/memories/configuration';
import { MemorySummaryQueue } from '../workflows/memorySummaryQueue';
import { MemoryMaintenance } from '../workflows/memoryMaintenance';
import { SummaryRecords, summaryAttemptKey, summaryRecordsKey } from '../workflows/memorySummaryRecords';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel, type Protocol } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { applyCompression, parseCompression } from '../domain/memories/compression';
import { describe, vi } from 'vitest';
import { stageResponses } from '../services/ai/stageResponses';
import { linkMemoryFeedback, prepareErrorPayload } from '../services/feedback/report';
import { feedbackSchema } from '../services/feedback/contract';
import type { MemoryFailureObservation } from '../services/ai/memoryObservation';
import { memoryRuntimeLogEvent, currentRuntimeLogs } from '../ui/game/runtimeLog';
import { DataError } from '../domain/common';
import { createHash } from 'node:crypto';
import { fingerprint } from '../domain/commands';
import { failureDiagnosticSummary, readFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { memoryClaudePrivateFrames, memoryClaudeStop, memoryClaudeText, memoryClaudeThinking,
  memorySseMarkers, memorySseText, memorySseThought } from './fixtures/memorySse';
const store = () => { const values = new Map<string, string>(); return { getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => { values.set(key, value); } }; };
const publicOutput = { summary: '这段时期的经历与关系发生了变化。', importantEvents: ['游戏内记录的一个重要约定及其后续。'] };
function setupRuntime(state = compressionState('short', 100),
  response: () => Response | Promise<Response> = () => Response.json({ choices: [{ message: { content: JSON.stringify(publicOutput) } }] }),
  protocol: Protocol = 'openai') {
  let current = structuredClone(state);
  const storage = store(), config = defaultAiConfig(), channel = newChannel(protocol);
  channel.defaultModel = 'memory-only'; config.channels = [channel]; config.routes.story = { channelId: channel.id, modelId: 'story' };
  config.routes.memory = { mode: 'independent', channelId: channel.id, modelId: 'memory-only' };
  const session = { ...storage, removeItem: (key: string) => storage.setItem(key, '') }, vault = new CredentialVault(session, session); vault.set(channel.id, 'mock-secret-v2');
  const transport = vi.fn<typeof fetch>(async () => response());
  const repository = { load: async () => structuredClone(current),
    loadMemoryContext: async () => ({ state: structuredClone(current), lineage: { saveId: current.saveId, epoch: 'mock-epoch' }, paused: false }),
    checkMemoryLineage: async () => {},
    saveMemoryCompression: async (batch: Parameters<typeof applyCompression>[1], result: Parameters<typeof applyCompression>[2]) => { current = applyCompression(current, batch, result); return current; },
    saveNpcSummary: async (batch: Parameters<typeof applyNpcSummary>[1], result: Parameters<typeof applyNpcSummary>[2]) => { current = applyNpcSummary(current, batch, result); return current; } };
  const runner = new MemoryMaintenance(repository, new AiClient(transport), async (_id, work) => work());
  return { transport, config, vault, storage, runner, repository, current: () => current };
}
describe('独立配置与冻结动态批次', () => {
  it('默认三类自动开启、旧自动关闭安全延续、旧总开关关闭迁移且不再保存 enabled', () => {
    const settings = defaultSettings();
    expect(Object.values(settings.memory.summaries).every(value => value.automatic)).toBe(true);
    const old = SettingsSchema.parse({ ...settings, memory: { immediateWindowSize: 7, automaticMaintenance: false } });
    expect(Object.values(old.memory.summaries).every(value => !value.automatic)).toBe(true);
    expect(old.memory.immediateWindowSize).toBe(7);
    const untouched = SettingsSchema.parse({ ...settings, memory: { immediateWindowSize: 7 } });
    expect(untouched.memory.summaries.npc).toEqual(defaultSummaryConfig('npc'));
    const oldSwitch = SettingsSchema.parse({ ...settings, memory: { ...settings.memory, summaries: {
      ...settings.memory.summaries,
      npc: { ...settings.memory.summaries.npc, enabled: false, automatic: true },
      medium: { ...settings.memory.summaries.medium, enabled: true, automatic: false },
    } } });
    expect(oldSwitch.memory.summaries.short.automatic).toBe(true);
    expect(oldSwitch.memory.summaries.npc.automatic).toBe(false);
    expect(oldSwitch.memory.summaries.medium.automatic).toBe(false);
    expect(Object.hasOwn(oldSwitch.memory.summaries.npc, 'enabled')).toBe(false);
    const restored = SettingsSchema.parse(JSON.parse(JSON.stringify(oldSwitch)));
    expect(restored.memory.summaries.npc.automatic).toBe(false);
    expect(SummaryConfigSchema.safeParse({ ...defaultSummaryConfig('short'), minimumEvents: 5 }).success).toBe(false);
  });
  it('NPC25/18及下一轮20/15，配置变更不使旧总结非法', () => {
    const state = npcMemoryState(25), config = { ...defaultSummaryConfig('npc'), threshold: 25, batchSize: 18 };
    const batch = planNpcSummary(state, 'npc-a', { config })!;
    expect(batch.entries).toHaveLength(18);
    const after = applyNpcSummary(state, batch, parseNpcSummary(JSON.stringify(npcSummaryOutput(batch)), batch, 'eighteen'));
    expect(npcSummaryCandidates(after, 'npc-a')).toHaveLength(7);
    expect(planNpcSummary(after, 'npc-a', { config: defaultSummaryConfig('npc') })).toBeUndefined();
    expect(() => applyNpcSummary(after, batch, parseNpcSummary(JSON.stringify(npcSummaryOutput(batch)), batch, 'replay'))).toThrow();
    const twenty = npcMemoryState(20), first = planNpcSummary(twenty, 'npc-a')!;
    const saved = applyNpcSummary(twenty, first, parseNpcSummary(JSON.stringify(npcSummaryOutput(first)), first, 'first'));
    for (let index = 0; index < 15; index++) saved.npc['npc-a'].memories.push({ ...twenty.npc['npc-a'].memories[19], id: `new-${index}`, createdAtGameTime: saved.worldClock });
    const next = planNpcSummary(saved, 'npc-a')!;
    expect(next.entries).toHaveLength(15); expect(next.entries.some(entry => first.entries.some(old => old.id === entry.id))).toBe(false);
  });
  it('公共18条完整批次、结构必需但不审查提示词所写的字数或事件数', () => {
    const state = compressionState('short', 40), config = { ...defaultSummaryConfig('short'), batchSize: 18, prompt: '至少9000字，至少99条重要事件。' };
    const batch = planCompression(state, { layer: 'short', config })!;
    expect(batch.entries).toHaveLength(18);
    const result = parseCompression(JSON.stringify(publicOutput), batch, 'structured');
    expect(result.text).toContain('阶段概括'); expect(result.text).toContain('重要事件');
    for (const text of ['{}', '{', ' ', JSON.stringify({ summary: '概括' }), JSON.stringify({ summary: '', importantEvents: ['事'] }), JSON.stringify({ summary: '概括', importantEvents: [] })])
      expect(() => parseCompression(text, batch, 'bad')).toThrow();
    expect(applyCompression(state, batch, result).revision).toBe(state.revision);
  });
  it('立即模式只绕过阈值，自动关闭仍能完整手动总结', () => {
    expect(planCompression(compressionState('short', 18), { layer: 'short', config: defaultSummaryConfig('short'), immediate: true })!.entries).toHaveLength(10);
    expect(planCompression(compressionState('short', 7), { layer: 'short', config: defaultSummaryConfig('short'), immediate: true })).toBeUndefined();
    expect(planNpcSummary(npcMemoryState(18), 'npc-a', { immediate: true })!.entries).toHaveLength(15);
    expect(planNpcSummary(npcMemoryState(12), 'npc-a', { immediate: true })).toBeUndefined();
    expect(planNpcSummary(npcMemoryState(18), 'npc-a', { config: { ...defaultSummaryConfig('npc'), automatic: false }, immediate: true })!.entries).toHaveLength(15);
    expect(planCompression(compressionState('short', 18), { layer: 'short', config: { ...defaultSummaryConfig('short'), automatic: false }, immediate: true })!.entries).toHaveLength(10);
  });
});
describe('真实Memory请求与节流、失败持久化', () => {
  it('使用冻结的独立玩家提示词和固定机器协议，按18条生成保存', async () => {
    const a = setupRuntime(); const config = { ...defaultSummaryConfig('short'), batchSize: 18, prompt: '独立玩家提示词标记，不解析字数12345。' };
    await a.runner.run({ saveId: 'save-a', ...a, kind: 'short', summaryConfig: config, timeoutSeconds: 10, attempts: a.storage });
    const body = String(a.transport.mock.calls[0][1]?.body);
    expect(body).toContain(config.prompt); expect(body).toContain('importantEvents'); expect(body).not.toContain('mock-secret-v2');
    expect(a.current().memories.medium[0].sourceTurnIds).toHaveLength(18);
    expect(a.current().revision).toBe(100);
  });
  it('自动最多3次/分钟，手动一次可明确授权；不重复已覆盖来源', async () => {
    const a = setupRuntime(), input = { saveId: 'save-a', ...a, kind: 'short' as const, summaryConfig: defaultSummaryConfig('short'), timeoutSeconds: 10, attempts: a.storage, automatic: true };
    for (let i = 0; i < 3; i++) await a.runner.run(input);
    await expect(a.runner.run(input)).rejects.toMatchObject({ code: 'MEMORY_THROTTLED' });
    expect(a.transport).toHaveBeenCalledTimes(3);
    await a.runner.run({ ...input, automatic: false, immediate: true });
    expect(a.transport).toHaveBeenCalledTimes(4);
    const sources = a.current().memories.medium.flatMap(entry => entry.sourceTurnIds);
    expect(new Set(sources).size).toBe(40);
  });
  it.each([401, 429, 503])('HTTP%s失败后刷新仍不自动重发，原始状态不变，手动重试恰一次', async status => {
    let failed = true; const state = compressionState('short', 40);
    const a = setupRuntime(state, () => failed ? new Response('', { status }) : Response.json({ choices: [{ message: { content: JSON.stringify(publicOutput) } }] }));
    const input = { saveId: 'save-a', ...a, kind: 'short' as const, summaryConfig: defaultSummaryConfig('short'), timeoutSeconds: 10, attempts: a.storage, automatic: true };
    await expect(a.runner.run(input)).rejects.toBeDefined();
    await expect(a.runner.run(input)).rejects.toMatchObject({ code: 'MEMORY_PREVIOUS' });
    expect(a.transport).toHaveBeenCalledTimes(1); expect(a.current()).toEqual(state);
    failed = false; await a.runner.run({ ...input, automatic: false, immediate: true, retryId: new SummaryRecords(a.storage, a.current()).pending[0].retryId }); expect(a.transport).toHaveBeenCalledTimes(2);
  });
});
it('三类队列独立失败、串行公平调度、刷新阻止失败类；明确NPC目标', async () => {
  const state = compressionState('short', 90);
  state.memories.medium = state.memories.short.slice(31, 82).map(entry => ({ ...entry, id: `medium-${entry.id}` })); state.memories.short = state.memories.short.slice(0, 31);
  state.npc['npc-a'] = npcMemoryState(20).npc['npc-a'];
  const settings = defaultSettings(), storage = store(), calls: string[] = [];
  let active = 0, maximum = 0;
  const options = { saveId: 'save-a', storage, settings: () => settings, load: async () => ({ state, paused: false }),
    execute: async (kind: string) => { active++; maximum = Math.max(maximum, active); calls.push(kind); await Promise.resolve(); active--; if (kind === 'short') {
      new SummaryRecords(storage, state).begin({ kind: 'short', status: 'pending', retryId: 'send-a', code: 'server', resultId: 'failed', sourceIds: [state.memories.short[0].id] });
      throw new Error('private provider response should not escape');
    } }, changed: vi.fn() };
  const queue = new MemorySummaryQueue(options);
  await Promise.all([queue.wake(), queue.wake()]); expect(calls).toEqual(['short', 'medium', 'npc']); expect(maximum).toBe(1);
  const again = new MemorySummaryQueue(options); await again.wake(); expect(calls.filter(kind => kind === 'short')).toHaveLength(1);
  settings.memory.summaries.npc.automatic = false;
  await again.wake(); expect(calls.filter(kind => kind === 'medium')).toHaveLength(3);
  await queue.immediate('npc'); expect(options.changed).toHaveBeenLastCalledWith(expect.objectContaining({ failures: expect.arrayContaining([expect.objectContaining({ kind: 'short', code: 'server' })]) }));
});

it('三类自动全部关闭时后台静默跳过，但仍可各自立即总结一次', async () => {
  const state = compressionState('short', 90);
  state.memories.medium = state.memories.short.slice(31, 82).map(entry => ({ ...entry, id: `medium-${entry.id}` }));
  state.memories.short = state.memories.short.slice(0, 31);
  state.npc['npc-a'] = npcMemoryState(20).npc['npc-a'];
  const settings = defaultSettings(), storage = store();
  for (const config of Object.values(settings.memory.summaries)) config.automatic = false;
  const execute = vi.fn<(kind: string, immediate: boolean, npcId?: string) => Promise<void>>(async () => {});
  const queue = new MemorySummaryQueue({ saveId: 'save-a', storage, settings: () => settings,
    load: async () => ({ state, paused: false }), execute, changed: vi.fn() });
  await queue.wake();
  expect(execute).not.toHaveBeenCalled();
  await queue.immediate('short');
  await queue.immediate('medium');
  await queue.immediate('npc', 'npc-a');
  expect(execute.mock.calls.map(args => args[0])).toEqual(['short', 'medium', 'npc']);
  expect(execute.mock.calls.every(args => args[1] === true)).toBe(true);
});

it('请求开始前冻结配置；任务期间修改设置不改变已经选择的批次和提示词', async () => {
  const a = setupRuntime(), config = { ...defaultSummaryConfig('short'), prompt: '已冻结的内容提示词' };
  const pending = a.runner.run({ saveId: 'save-a', ...a, kind: 'short', summaryConfig: config, timeoutSeconds: 10 });
  config.batchSize = 18; config.prompt = '进行中的任务不可使用新提示词';
  await pending; expect(a.current().memories.medium[0].sourceTurnIds).toHaveLength(10);
  expect(String(a.transport.mock.calls[0][1]?.body)).toContain('已冻结的内容提示词');
  expect(String(a.transport.mock.calls[0][1]?.body)).not.toContain('进行中的任务不可使用新提示词');
});
it('NPC25/18通过真实请求和保存链路，固定协议使用当前阈值', async () => {
  const state = compressionState('short', 40); state.npc['npc-a'] = npcMemoryState(25).npc['npc-a'];
  const a = setupRuntime(state, () => Response.json({ choices: [{ message: { content: JSON.stringify({ summaries: [{ groupId: 'observed:npc_private', text: '他逐渐理解这些经历对自己的影响，并保留未完成的约定。' }], unresolved: [], contradictions: [] }) } }] }));
  const config = { ...defaultSummaryConfig('npc'), threshold: 25, batchSize: 18, prompt: '自定义 NPC 心理叙述提示词' };
  await a.runner.run({ saveId: 'save-a', ...a, kind: 'npc', npcId: 'npc-a', summaryConfig: config, timeoutSeconds: 10 });
  const body = String(a.transport.mock.calls[0][1]?.body); expect(body).toContain('自定义 NPC 心理叙述提示词'); expect(body).toContain('阈值 25');
  expect(a.current().memories.npcSummaries['npc-a'][0].npcProvenance!.sourceMemoryIds).toHaveLength(18);
  expect(a.current().npc).toEqual(state.npc);
});
it.each(['', ' ', '{', '{"summary":"截断', JSON.stringify({ summary: '概括存在但无事件清单' })])('不完整真实响应失败不写入、不自动重发：%s', async text => {
  const state = compressionState('short', 40), a = setupRuntime(state, () => Response.json({ choices: [{ message: { content: text } }] }));
  const input = { ...a, saveId: 'save-a', kind: 'short' as const, summaryConfig: defaultSummaryConfig('short'), attempts: a.storage, timeoutSeconds: 10, automatic: true };
  await expect(a.runner.run(input)).rejects.toBeDefined(); expect(a.current()).toEqual(state);
  await expect(a.runner.run(input)).rejects.toMatchObject({ code: 'MEMORY_PREVIOUS' }); expect(a.transport).toHaveBeenCalledTimes(1);
});

it('已完成IDB保存但确认标记清除前中断：刷新识别已有结果，不为旧来源再次付费', async () => {
  const a = setupRuntime();
  const key = summaryRecordsKey(a.current());
  let savedId = '';
  const ledger = { getItem: a.storage.getItem, setItem: (name: string, value: string) => {
    if (name === key && value === '[]' && savedId) throw new Error('模拟确认标记写入失败');
    if (name === key) savedId = JSON.parse(value)[0]?.resultId ?? '';
    a.storage.setItem(name, value);
  } };
  const input = { ...a, saveId: 'save-a', kind: 'short' as const, summaryConfig: defaultSummaryConfig('short'), timeoutSeconds: 10, attempts: ledger, automatic: true };
  await expect(a.runner.run(input)).rejects.toThrow();
  expect(a.current().memories.medium[0].id).toBe(savedId);
  expect(a.transport).toHaveBeenCalledTimes(1);
  await a.runner.reconcile('save-a', a.storage);
  expect(a.storage.getItem(key)).toBe('[]');
  await a.runner.run({ ...input, attempts: a.storage });
  expect(a.transport).toHaveBeenCalledTimes(2);
  const ids = a.current().memories.medium.flatMap(entry => entry.sourceTurnIds);
  expect(new Set(ids).size).toBe(20);
});
it('每小时12次上限独立于分钟窗口，失败来源与正式状态不因节流改变', async () => {
  const a = setupRuntime(), state = a.current();
  a.storage.setItem(`heijin.summary.rate:save-a:${state.createdAt}`, JSON.stringify(Array.from({ length: 12 }, (_, i) => Date.now() - 120000 - i * 1000)));
  await expect(a.runner.run({ ...a, saveId: 'save-a', kind: 'short', summaryConfig: defaultSummaryConfig('short'), timeoutSeconds: 10, automatic: true, attempts: a.storage })).rejects.toMatchObject({ code: 'MEMORY_THROTTLED' });
  expect(a.transport).not.toHaveBeenCalled(); expect(a.current()).toEqual(state);
});
it.each(['network', 'storage'] as const)('%s失败保留所有来源并阻止刷新后自动付费重试', async kind => {
  const a = setupRuntime(), before = structuredClone(a.current());
  if (kind === 'network') a.transport.mockRejectedValue(new TypeError('mock network failure'));
  else a.repository.saveMemoryCompression = async () => { throw new DOMException('mock quota', 'QuotaExceededError'); };
  const input = { ...a, saveId: 'save-a', kind: 'short' as const, summaryConfig: defaultSummaryConfig('short'), timeoutSeconds: 10, automatic: true, attempts: a.storage };
  await expect(a.runner.run(input)).rejects.toBeDefined(); expect(a.current()).toEqual(before);
  await expect(a.runner.run(input)).rejects.toMatchObject({ code: 'MEMORY_PREVIOUS' }); expect(a.transport).toHaveBeenCalledTimes(1);
});
it('切档或暂停发生在异步读档期间，旧队列不得启动新请求', async () => {
  for (const stop of [true, false]) {
    const settings = defaultSettings(), execute = vi.fn(); let release: ((state: { state: ReturnType<typeof compressionState>; paused: boolean }) => void) | undefined;
    const queue = new MemorySummaryQueue({ saveId: 'save-a', storage: store(), settings: () => settings,
      load: () => release ? Promise.resolve({ state: compressionState(), paused: false }) : new Promise(resolve => { release = resolve; }), execute, changed: vi.fn() });
    const pending = queue.wake(); await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    if (stop) queue.stop(); else for (const value of Object.values(settings.memory.summaries)) value.automatic = false;
    release!({ state: compressionState(), paused: false }); await pending; expect(execute).not.toHaveBeenCalled();
  }
});
it('旧版无法确定来源的NPC账本继续阻断，手动选择另一人物不构成授权', async () => {
  const state = npcMemoryState(20), settings = defaultSettings(), storage = store();
  settings.memory.summaries.short.automatic = false; settings.memory.summaries.medium.automatic = false;
  state.npc['npc-b'].memories = state.npc['npc-a'].memories.map(entry => ({ ...entry, id: `b-${entry.id}`, affectedEntityRefs: [{ kind: 'npc' as const, id: 'npc-b' }] }));
  storage.setItem(summaryAttemptKey(state, 'npc'), 'legacy-result');
  storage.setItem('heijin.summary.failures:save-a', JSON.stringify([{ kind: 'npc', code: 'server', npcId: 'npc-a' }]));
  const a = setupRuntime(state);
  const execute = vi.fn(async (kind: 'short' | 'medium' | 'npc', immediate: boolean, npcId?: string, retryId?: string) => {
    await a.runner.run({ ...a, saveId: state.saveId, kind, immediate, npcId, retryId, automatic: !immediate, attempts: storage, timeoutSeconds: 10 });
  });
  const queue = new MemorySummaryQueue({ saveId: state.saveId, storage, settings: () => settings,
    load: async () => ({ state, paused: false }), execute, changed: vi.fn() });
  await queue.wake(); expect(execute).not.toHaveBeenCalled();
  await queue.immediate('npc', 'npc-b', new SummaryRecords(storage, state).pending[0].retryId);
  expect(a.transport).not.toHaveBeenCalled();
  expect(storage.getItem(summaryAttemptKey(state, 'npc'))).toBe('legacy-result');
});

describe.each(['short', 'medium', 'npc'] as const)('%s 旧账本授权', kind => {
  const npcId = kind === 'npc' ? 'npc-a' : undefined;
  function fixture() {
    const state = kind === 'npc' ? npcMemoryState(20) : compressionState(kind);
    const config = defaultSummaryConfig(kind);
    const batch = kind === 'npc' ? planNpcSummary(state, npcId, { config })! : planCompression(state, { layer: kind, config })!;
    const output = 'npcId' in batch ? npcSummaryOutput(batch) : publicOutput;
    return { state, config, batch, response: () => Response.json({ choices: [{ message: { content: JSON.stringify(output) } }] }) };
  }
  const legacyId = (batch: unknown) => 'memory-' + createHash('sha256').update(fingerprint(batch)).digest('hex');

  it.each([
    ['调整批次数', 'MEMORY_LEGACY_BATCH_MISMATCH'],
    ['原来源内容改变', 'MEMORY_LEGACY_BATCH_MISMATCH'],
    ['缺少结果 ID', 'MEMORY_LEGACY_BATCH_UNVERIFIABLE'],
    ['结果 ID 不是旧格式指纹', 'MEMORY_LEGACY_BATCH_UNVERIFIABLE'],
  ] as const)('%s时拒绝已提交的重试授权，保留旧账', async (change, code) => {
    const { state, config, batch, response } = fixture();
    const resultId = change === '缺少结果 ID' ? null : change === '结果 ID 不是旧格式指纹' ? 'unverified-legacy-id' : legacyId(batch);
    if (change === '调整批次数') config.batchSize--;
    if (change === '原来源内容改变') {
      const entries = kind === 'npc' ? state.npc['npc-a'].memories : state.memories[kind];
      entries.find(entry => entry.id === batch.entries[0].id)!.text += '原始来源已修订。';
    }
    const a = setupRuntime(state, response);
    const key = summaryAttemptKey(state, kind);
    const failureKey = `heijin.summary.failures:${state.saveId}`;
    const originalFailure = JSON.stringify([{ kind, code: 'server', npcId }]);
    a.storage.setItem(failureKey, originalFailure);
    if (resultId !== null) a.storage.setItem(key, resultId);
    const [old] = new SummaryRecords(a.storage, state).pending;
    expect(old.sourceIds).toBeUndefined();
    const input = { ...a, saveId: state.saveId, kind, npcId, summaryConfig: config, attempts: a.storage, timeoutSeconds: 10 };
    await expect(a.runner.run({ ...input, immediate: true, retryId: old.retryId })).rejects.toMatchObject({ code });
    await expect(a.runner.run({ ...input, immediate: true })).rejects.toMatchObject({ code: 'MEMORY_PREVIOUS' });
    expect(a.transport).not.toHaveBeenCalled();
    expect(a.current()).toEqual(state);
    expect(a.storage.getItem(key)).toBe(resultId);
    expect(a.storage.getItem(failureKey)).toBe(originalFailure);
    expect(new SummaryRecords(a.storage, state).pending).toEqual([old]);
    if (resultId === null || change === '结果 ID 不是旧格式指纹')
      expect(new SummaryRecords(a.storage, state).issues.find(item => item.pending)?.retryId).toBeUndefined();
  });

  it('只重试指纹完全匹配的原批，沿用原结果 ID 并拒绝过期授权', async () => {
    const { state, config, batch, response } = fixture();
    const a = setupRuntime(state, response);
    const id = legacyId(batch), key = summaryAttemptKey(state, kind);
    a.storage.setItem(key, id);
    const retryId = new SummaryRecords(a.storage, state).issues[0].retryId;
    expect(retryId).toBeTruthy();
    const input = { ...a, saveId: state.saveId, kind, npcId, summaryConfig: config, attempts: a.storage, timeoutSeconds: 10, immediate: true, retryId };
    const saved = await a.runner.run(input);
    expect(saved).toBeDefined();
    const wire = JSON.parse(String(a.transport.mock.calls[0][1]?.body)).messages as { role: string; content: string }[];
    const { MEMORY_TASK: task } = JSON.parse(wire.find(message => message.role === 'user')!.content.slice('<GAME_CONTEXT>\n'.length, -'\n</GAME_CONTEXT>'.length));
    const ids = (task.entries ?? task.groups.flatMap((group: { entries: unknown[] }) => group.entries)).map((entry: { id: string }) => entry.id);
    expect(ids.sort()).toEqual(batch.entries.map(entry => entry.id).sort());
    const savedEntries = kind === 'npc' ? saved!.memories.npcSummaries['npc-a'] : saved!.memories[kind === 'short' ? 'medium' : 'long'];
    const expectedIds = 'npcId' in batch ? npcSummaryOutput(batch).summaries.map((_, index) => `${id}-${index}`) : [id];
    expect(savedEntries.map(entry => entry.id)).toEqual(expectedIds);
    expect(a.storage.getItem(key)).toBe('');
    expect(new SummaryRecords(a.storage, saved!).pending).toEqual([]);
    await expect(a.runner.run(input)).rejects.toMatchObject({ code: 'MEMORY_RETRY_CHANGED' });
    expect(a.transport).toHaveBeenCalledTimes(1);
  });
});

it('锁内二次读取识别准备期间关闭自动或变更来源，均不发请求', async () => {
  for (const change of ['disable', 'source'] as const) {
    const a = setupRuntime(), settings = defaultSummaryConfig('short');
    const load = a.repository.loadMemoryContext;
    let reads = 0;
    a.repository.loadMemoryContext = async () => {
      const current = await load();
      if (++reads === 2) {
        if (change === 'disable') settings.automatic = false;
        else current.state.memories.short[0].text += '来源已更正';
      }
      return current;
    };
    const run = a.runner.run({ ...a, saveId: 'save-a', kind: 'short', timeoutSeconds: 10, attempts: a.storage, automatic: true,
      readSettings: () => ({ summaryConfig: structuredClone(settings), timeoutSeconds: 10 }) });
    if (change === 'disable') expect(await run).toBeUndefined();
    else await expect(run).rejects.toMatchObject({ code: 'MEMORY_CHANGED' });
    expect(a.transport).not.toHaveBeenCalled();
    expect(new SummaryRecords(a.storage, a.current()).pending).toEqual([]);
  }
});

it('账本无法读取或写入时停止付费请求', async () => {
  const a = setupRuntime(), key = summaryRecordsKey(a.current());
  a.storage.setItem(key, '{');
  const input = { ...a, saveId: 'save-a', kind: 'short' as const, timeoutSeconds: 10, attempts: a.storage, automatic: true };
  await expect(a.runner.run(input)).rejects.toMatchObject({ code: 'MEMORY_STORAGE' });
  a.storage.setItem(key, '[]');
  const storage = { ...a.storage, setItem(name: string, value: string) {
    if (name === key) throw new Error('mock unavailable');
    a.storage.setItem(name, value);
  } };
  await expect(a.runner.run({ ...input, attempts: storage })).rejects.toMatchObject({ code: 'MEMORY_STORAGE' });
  expect(a.transport).not.toHaveBeenCalled();
  expect(a.current().memories.medium).toHaveLength(0);
});
it('明确授权按钮与当前请求绑定，并发确认和已过期按钮不能发出额外请求', async () => {
  let fail = true;
  const a = setupRuntime(compressionState('short', 45), () => fail
    ? new Response('', { status: 503 })
    : Response.json({ choices: [{ message: { content: JSON.stringify(publicOutput) } }] }));
  let held = false;
  const lock = async <T>(_saveId: string, work: () => Promise<T>) => {
    if (held) throw new DataError('MEMORY_BUSY', 'mock lock held');
    held = true;
    try { return await work(); } finally { held = false; }
  };
  const runners = [0, 1].map(() => new MemoryMaintenance(a.repository, new AiClient(a.transport), lock));
  const input = { ...a, saveId: 'save-a', kind: 'short' as const, timeoutSeconds: 10, attempts: a.storage, automatic: true };
  await expect(runners[0].run(input)).rejects.toMatchObject({ code: 'server' });
  const [pending] = new SummaryRecords(a.storage, a.current()).pending;
  fail = false;
  const authorized = { ...input, automatic: false, immediate: true, retryId: pending.retryId };
  const request = runners[0].run(authorized);
  await expect(runners[1].run(authorized)).rejects.toMatchObject({ code: 'MEMORY_BUSY' });
  await request;
  await expect(runners[1].run(authorized)).rejects.toMatchObject({ code: 'MEMORY_RETRY_CHANGED' });
  expect(a.transport).toHaveBeenCalledTimes(2);
  const sourceIds = (body: unknown) => {
    const messages = JSON.parse(String(body)).messages as { role: string; content: string }[];
    const context = messages.find(message => message.role === 'user')!.content;
    return JSON.parse(context.slice('<GAME_CONTEXT>\n'.length, -'\n</GAME_CONTEXT>'.length))
      .MEMORY_TASK.entries.map((entry: { id: string }) => entry.id);
  };
  expect(a.transport.mock.calls.map(([, init]) => sourceIds(init?.body))).toEqual([pending.sourceIds, pending.sourceIds]);
  expect(a.current().memories.medium).toHaveLength(1);
  expect(new SummaryRecords(a.storage, a.current()).pending).toEqual([]);
});
it('NPC25/18未编辑默认提示词：真实完整请求包含精确18条来源且没有固定十五条要求', async () => {
  const state = npcMemoryState(25);
  const a = setupRuntime(state, () => Response.json({ choices: [{ message: { content: JSON.stringify({ summaries: [{ groupId: 'observed:npc_private', text: '他回顾这些经历及其对心态的影响。' }], unresolved: [], contradictions: [] }) } }] }));
  const config = { ...defaultSummaryConfig('npc'), threshold: 25, batchSize: 18 };
  await a.runner.run({ ...a, saveId: 'save-a', kind: 'npc', npcId: 'npc-a', summaryConfig: config, timeoutSeconds: 10 });
  const body = JSON.parse(String(a.transport.mock.calls[0][1]?.body)) as { messages: { content: string }[] };
  const full = body.messages.map(message => message.content).join('\n');
  expect(full).not.toMatch(/十五条|15\s*条/);
  expect(full).toContain(config.prompt); expect(full).toContain('第三人称'); expect(full).toContain('心理');
  const context = JSON.parse(full.match(/<GAME_CONTEXT>\n([\s\S]*?)\n<\/GAME_CONTEXT>/)![1]);
  const entries = context.MEMORY_TASK.groups.flatMap((group: { entries: { id: string }[] }) => group.entries);
  expect(entries.map((entry: { id: string }) => entry.id)).toEqual(state.npc['npc-a'].memories.slice(0, 18).map(entry => entry.id));
  expect(a.current().memories.npcSummaries['npc-a'][0].npcProvenance!.sourceMemoryIds).toHaveLength(18);
});
it('旧默认false迁移及序列化后不自动收费，手动逐项开启不会影响另外两类', () => {
  const old = { ...defaultSettings(), memory: { immediateWindowSize: 7, automaticMaintenance: false } };
  const migrated = SettingsSchema.parse(old);
  expect(migrated.memory.automaticMaintenance).toBe(false);
  expect(Object.values(migrated.memory.summaries).every(config => !config.automatic)).toBe(true);
  migrated.memory.summaries.npc.automatic = true;
  const refreshed = SettingsSchema.parse(JSON.parse(JSON.stringify(migrated)));
  expect(refreshed.memory.automaticMaintenance).toBe(false);
  expect(refreshed.memory.immediateWindowSize).toBe(7);
  expect(refreshed.memory.summaries.npc.automatic).toBe(true);
  expect(refreshed.memory.summaries.short.automatic).toBe(false);
  expect(refreshed.memory.summaries.medium.automatic).toBe(false);
  expect(Object.values(defaultSettings().memory.summaries).every(config => config.automatic)).toBe(true);
});

it.each(['{broken', 'null', '[]'])('损坏的轮询游标 %s 可恢复，旧付费记录仍有效', async raw => {
  const state = compressionState('short', 31), settings = defaultSettings(), storage = store();
  const cursor = `heijin.summary.schedule:${state.saveId}`;
  storage.setItem(cursor, raw);
  const previous = new SummaryRecords(storage, state);
  previous.begin({ kind: 'short', status: 'pending', retryId: 'previous-short', code: 'server',
    resultId: 'failed-result', sourceIds: [state.memories.short[0].id] });
  state.npc['npc-a'] = npcMemoryState(20).npc['npc-a'];
  const execute = vi.fn(async () => {});
  const queue = new MemorySummaryQueue({ saveId: state.saveId, storage, settings: () => settings,
    load: async () => ({ state, paused: false }), execute, changed: vi.fn() });
  await queue.wake();
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledWith('npc', false, 'npc-a', undefined);
  expect(JSON.parse(storage.getItem(cursor)!)).toMatchObject({ cursor: 1, npcCursor: 'npc-a' });
  expect(new SummaryRecords(storage, state).pending).toMatchObject([{ retryId: 'previous-short' }]);
});

function diagnosticWire(content: unknown, reasoning_content = '仅供测试的公开思考', finish_reason = 'stop') {
  return Response.json({ choices: [{ message: { content, reasoning_content }, finish_reason }] });
}

describe('记忆总结的安全诊断与原文', () => {
  it.each(['short', 'medium', 'npc'] as const)('%s 原文保留、旧待确认逻辑和显式重试仍按原批保存', async kind => {
    stageResponses.clear();
    const initial = kind === 'npc' ? npcMemoryState(20) : compressionState(kind, 60);
    const raw = '{合成文本包含 save-a';
    const good = kind === 'npc' ? npcSummaryOutput(planNpcSummary(initial, 'npc-a')!) : publicOutput;
    let answer = raw;
    const a = setupRuntime(initial, () => diagnosticWire(answer, '仅供测试的公开思考 mock-secret-v2'));
    const onFailure = vi.fn<(failure: MemoryFailureObservation) => void>();
    const input = { ...a, saveId: initial.saveId, kind, npcId: kind === 'npc' ? 'npc-a' : undefined,
      timeoutSeconds: 10, attempts: a.storage, onFailure };
    await expect(a.runner.run(input)).rejects.toMatchObject({ code: 'MEMORY_OUTPUT' });
    expect(a.transport).toHaveBeenCalledTimes(1);
    expect(a.current()).toEqual(initial);
    const failure = onFailure.mock.calls[0][0];
    expect(failure.diagnostic).toMatchObject({ task: kind, step: 'output', reason: 'invalid_json', protocol: 'openai',
      model: 'memory-only', httpStatus: 200, outputLength: raw.length, build: 'development' });
    const issues = new SummaryRecords(a.storage, initial).issues;
    expect(issues[0].diagnostic).toEqual(JSON.parse(JSON.stringify(failure.diagnostic)));
    expect(a.storage.getItem(summaryRecordsKey(initial))).not.toContain('合成文本');
    expect(a.storage.getItem(summaryRecordsKey(initial))).not.toContain(failure.responseId);
    const record = stageResponses.getSnapshot().find(item => item.id === failure.responseId)!;
    expect(record).toMatchObject({ text: raw, nativeReasoning: '仅供测试的公开思考 [密钥已隐藏]',
      memoryTask: kind, status: 'failed' });
    const entry = memoryRuntimeLogEvent(1, 'anonymous-save-ref', failure);
    expect(currentRuntimeLogs([entry], { saveRef: 'anonymous-save-ref', turnRef: 'a-new-turn' })).toEqual([entry]);
    linkMemoryFeedback(entry, failure.responseId);
    expect(previewIncidents([incidentFromLog(entry)!]).attachments)
      .toEqual([{ errorRef: 1, content: '{合成文本包含 [本地标识已隐藏]' }]);
    const report = (content: boolean, reasoning: boolean) => feedbackSchema.parse(
      prepareErrorPayload([entry], stageResponses.getSnapshot(), { content, reasoning })(''));
    expect(report(false, false)).not.toHaveProperty('attachments');
    expect(report(true, false)).toMatchObject({ attachments: [{ errorRef: 1, content: '{合成文本包含 [本地标识已隐藏]' }] });
    const contentOnly = report(true, false);
    expect(JSON.stringify(contentOnly)).not.toContain('仅供测试的公开思考');
    expect(JSON.stringify(contentOnly)).not.toContain('mock-secret');
    if (contentOnly.kind === 'error') expect(contentOnly.attachments?.[0]?.reasoning).toBeUndefined();
    expect(report(false, true)).toMatchObject({ attachments: [{ errorRef: 1, reasoning: '仅供测试的公开思考 [密钥已隐藏]' }] });
    const reasoningOnly = report(false, true);
    expect(JSON.stringify(reasoningOnly)).not.toContain('合成文本');
    expect(JSON.stringify(reasoningOnly)).not.toContain('mock-secret');
    if (reasoningOnly.kind === 'error') expect(reasoningOnly.attachments?.[0]?.content).toBeUndefined();
    stageResponses.clear();
    expect(report(true, true)).not.toHaveProperty('attachments');
    expect(new SummaryRecords(a.storage, initial).issues[0].diagnostic?.reason).toBe('invalid_json');

    answer = JSON.stringify(good);
    await a.runner.run({ ...input, immediate: true, retryId: issues[0].retryId });
    expect(a.transport).toHaveBeenCalledTimes(2);
    expect(new SummaryRecords(a.storage, a.current()).pending).toHaveLength(0);
    expect(stageResponses.getSnapshot()[0]).toMatchObject({ stage: 'memory', memoryTask: kind, status: 'validated', text: answer });
    expect(a.current().journal).toEqual(initial.journal);
    expect(a.current().revision).toBe(initial.revision);
  });

  it('只按真实 Schema 错误和分组校验生成原因，不记录未知字段名和分组 ID', () => {
    const short = planCompression(compressionState('short', 32))!;
    const shortCases = [
      [{ importantEvents: ['事件'] }, 'required_field', 'summary'],
      [{ summary: 4, importantEvents: ['事件'] }, 'field_type', 'summary'],
      [{ summary: ' ', importantEvents: ['事件'] }, 'empty_summary', 'summary'],
      [{ ...publicOutput, PRIVATE_FIELD_FROM_MODEL: '不能上传' }, 'unknown_field', undefined],
      [{ ...publicOutput, summary: '长'.repeat(64001) }, 'output_capacity', 'summary'],
    ] as const;
    for (const [raw, reason, fieldPath] of shortCases) {
      expect(() => parseCompression(JSON.stringify(raw), short, 'public-test')).toThrow(expect.objectContaining({
        code: 'MEMORY_OUTPUT', diagnostic: expect.objectContaining({ reason, fieldPath }),
      }));
    }
    const state = npcMemoryState(20);
    state.npc['npc-a'].memories[0].knowledgeKind = 'reported';
    state.npc['npc-a'].memories[0].text = '[转述]合成经历';
    const batch = planNpcSummary(state, 'npc-a')!;
    const good = npcSummaryOutput(batch);
    expect(good.summaries).toHaveLength(2);
    const npcCases = [
      [{ ...good, summaries: [] }, 'missing_groups', 0],
      [{ ...good, summaries: good.summaries.slice(0, 1) }, 'missing_groups', 1],
      [{ ...good, summaries: [good.summaries[0], good.summaries[0]] }, 'duplicate_groups', 2],
      [{ ...good, summaries: [good.summaries[0], { groupId: 'private-id', text: '另一个摘要' }] }, 'group_id_mismatch', 2],
      [{ ...good, unresolved: ['未解决私密文本'] }, 'unresolved', 2],
      [{ ...good, contradictions: ['矛盾私密文本'] }, 'contradictions', 2],
      [{ ...good, summaries: good.summaries.map(group => ({ ...group, text: '字'.repeat(40000) })) }, 'output_capacity', 2],
    ] as const;
    for (const [raw, reason, actualGroups] of npcCases) {
      expect(() => parseNpcSummary(JSON.stringify(raw), batch, 'npc-test')).toThrow(expect.objectContaining({
        code: 'MEMORY_OUTPUT', diagnostic: expect.objectContaining({ reason, expectedGroups: 2, actualGroups }),
      }));
    }
  });

  it.each([
    ['empty', 'empty_response', () => diagnosticWire(''), ''],
    ['output_limit', 'output_truncated', () => diagnosticWire('{部分总结', '公开思考', 'length'), '{部分总结'],
    ['invalid_json', 'stream_interrupted', () => {
      const frame = new TextEncoder().encode('data: {"choices":[{"delta":{"content":"{流式片段","reasoning_content":"公开思考"}}]}\n\n');
      let count = 0;
      return new Response(new ReadableStream({ pull(controller) {
        if (count++ === 0) controller.enqueue(frame);
        else controller.error(new TypeError('private provider details'));
      } }, { highWaterMark: 0 }), { headers: { 'Content-Type': 'text/event-stream' } });
    }, '{流式片段'],
    ['invalid_json', 'unexpected_transport', () => new Response(
      'data: {"choices":[{"delta":{"content":"合成内容"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } }), '合成内容'],
  ] as const)('请求失败 %s 保留可取得的响应并区分 %s', async (code, reason, respond, text) => {
    stageResponses.clear();
    const initial = compressionState('short', 40);
    const a = setupRuntime(initial, respond), onFailure = vi.fn<(failure: MemoryFailureObservation) => void>();
    await expect(a.runner.run({ ...a, saveId: initial.saveId, kind: 'short', timeoutSeconds: 10, attempts: a.storage, onFailure }))
      .rejects.toMatchObject({ code });
    expect(a.transport).toHaveBeenCalledTimes(1);
    expect(a.current()).toEqual(initial);
    const record = stageResponses.getSnapshot()[0];
    expect(record.text).toBe(text);
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      diagnostic: expect.objectContaining({ code, reason, step: 'request', httpStatus: 200, outputLength: text.length }),
    }));
    if (code === 'output_limit') expect(record.memoryDiagnostic?.outputTruncated).toBe(true);
    if (reason === 'stream_interrupted') expect(JSON.parse(String(a.transport.mock.calls[0][1]?.body)).stream).toBe(false);
  });

  it('意外 SSE 的本地摘要、诊断片段和反馈各授权组合只使用安全数据', async () => {
    stageResponses.clear();
    const initial = compressionState('short', 40);
    const a = setupRuntime(initial, () => new Response(
      memoryClaudeThinking + memoryClaudeText + memoryClaudePrivateFrames + memoryClaudeStop,
      { headers: { 'content-type': 'text/event-stream' } }), 'anthropic');
    const onFailure = vi.fn<(failure: MemoryFailureObservation) => void>();
    const error: unknown = await a.runner.run({
      ...a, saveId: initial.saveId, kind: 'short', timeoutSeconds: 10, attempts: a.storage, onFailure,
    }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'invalid_json' });
    expect(a.transport).toHaveBeenCalledOnce();
    expect(a.current()).toEqual(initial);
    const failure = onFailure.mock.calls[0][0];
    expect(failure.diagnostic).toMatchObject({ code: 'invalid_json', reason: 'unexpected_transport', httpStatus: 200,
      outputLength: memorySseText.length });
    expect(failure.request).toEqual(readFailureDiagnostic(error));
    const responses = stageResponses.getSnapshot();
    expect(responses[0]).toMatchObject({ status: 'failed', text: memorySseText, nativeReasoning: memorySseThought });
    const entry = memoryRuntimeLogEvent(1, 'synthetic-save-ref', failure);
    expect(entry).toMatchObject({ message: '非流式请求收到 SSE', code: 'invalid_json' });
    const summary = failureDiagnosticSummary(entry.diagnostic!);
    expect(summary).toContain('HTTP 200');
    linkMemoryFeedback(entry, failure.responseId);
    expect(previewIncidents([incidentFromLog(entry)!]).attachments)
      .toEqual([{ errorRef: 1, content: '合成的公开记忆正文' }]);
    for (const samples of [false, true]) {
      for (const content of [false, true]) {
        for (const reasoning of [false, true]) {
          const preview = prepareErrorPayload([entry], responses, { content, reasoning, samples })('');
          const serialized = JSON.stringify(feedbackSchema.parse(preview));
          for (const marker of Object.values(memorySseMarkers)) expect(serialized).not.toContain(marker);
          expect(preview).toMatchObject({ errors: [{ stage: 'memory',
            diagnostic: { complete: true, httpStatus: 200 }, memory: { reason: 'unexpected_transport' } }] });
          const expectedAttachment = { errorRef: 1, ...(content ? { content: memorySseText } : {}),
            ...(reasoning ? { reasoning: memorySseThought } : {}) };
          expect(preview.attachments).toEqual(content || reasoning ? [expectedAttachment] : undefined);
        }
      }
    }
    for (const marker of Object.values(memorySseMarkers)) {
      expect(JSON.stringify({ entry, responses, summary, issues: new SummaryRecords(a.storage, initial).issues })).not.toContain(marker);
    }
    stageResponses.clear();
  });

  it('输入预算超限无传输，超时只发送一次且不会再次自动购买', async () => {
    const initial = compressionState('short', 40);
    const a = setupRuntime(initial, () => new Promise(() => {}));
    const onFailure = vi.fn<(failure: MemoryFailureObservation) => void>();
    const input = { ...a, saveId: initial.saveId, kind: 'short' as const, timeoutSeconds: 0.03, attempts: a.storage, onFailure };
    await expect(a.runner.run({ ...input, summaryConfig: { ...defaultSummaryConfig('short'), prompt: '长'.repeat(30000) } }))
      .rejects.toMatchObject({ code: 'MEMORY_BUDGET' });
    expect(a.transport).not.toHaveBeenCalled();
    expect(onFailure.mock.calls[0][0].diagnostic).toMatchObject({ step: 'preparation', reason: 'input_budget' });
    await expect(a.runner.run(input)).rejects.toMatchObject({ code: 'timeout' });
    expect(onFailure.mock.calls[1][0].diagnostic).toMatchObject({ step: 'request', reason: 'request_timeout' });
    await expect(a.runner.run({ ...input, automatic: true })).rejects.toMatchObject({ code: 'MEMORY_PREVIOUS' });
    expect(a.transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    [new DataError('MEMORY_TIMELINE_CHANGED', '私密旧时间线'), 'timeline_conflict'],
    [new Error('私密存档异常'), 'save_failed'],
  ] as const)('保存阶段按实际失败给出 %s 的安全诊断', async (error, reason) => {
    stageResponses.clear();
    const initial = compressionState('short', 40);
    const a = setupRuntime(initial, () => diagnosticWire(JSON.stringify(publicOutput)));
    vi.spyOn(a.repository, 'saveMemoryCompression').mockRejectedValue(error);
    const onFailure = vi.fn<(failure: MemoryFailureObservation) => void>();
    await expect(a.runner.run({ ...a, saveId: initial.saveId, kind: 'short', timeoutSeconds: 10, attempts: a.storage, onFailure }))
      .rejects.toBe(error);
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      diagnostic: expect.objectContaining({ step: 'save', reason, httpStatus: 200 }),
    }));
    expect(stageResponses.getSnapshot()[0]).toMatchObject({ status: 'failed', text: JSON.stringify(publicOutput) });
    expect(a.storage.getItem(summaryRecordsKey(initial))).not.toContain('私密');
    expect(a.transport).toHaveBeenCalledTimes(1);
    expect(a.current()).toEqual(initial);
  });

  it('合法 JSON 的媒体类型误标为 SSE 时仍使用原有 JSON 保存路径', async () => {
    const a = setupRuntime(compressionState('short', 40), () => Response.json({
      choices: [{ message: { content: JSON.stringify(publicOutput) }, finish_reason: 'stop' }],
    }, { headers: { 'Content-Type': 'text/event-stream' } }));
    const saved = await a.runner.run({ ...a, saveId: 'save-a', kind: 'short', timeoutSeconds: 10 });
    expect(saved?.memories.medium).toHaveLength(1);
    expect(a.transport).toHaveBeenCalledTimes(1);
  });
});

it.each(['fence', 'prose'])('%s 包装不改变公共总结或 NPC 总结的正文、来源和内容要求', format => {
  function wrap(value: unknown) {
    const json = JSON.stringify(value);
    return format === 'fence' ? ['```json', json, '```'].join('\n') : '整理如下。\n' + json + '\n以上。';
  }
  const batch = planCompression(compressionState())!;
  expect(parseCompression(wrap(publicOutput), batch, 'test')).toEqual(parseCompression(JSON.stringify(publicOutput), batch, 'test'));
  for (const bad of [{...publicOutput, summary: ' '}, {...publicOutput, importantEvents: []}, {...publicOutput, summary: '字'.repeat(64001)}])
    expect(() => parseCompression(wrap(bad), batch, 'test')).toThrow();
  const npc = planNpcSummary(npcMemoryState())!, output = npcSummaryOutput(npc);
  expect(parseNpcSummary(wrap(output), npc, 'test')).toEqual(parseNpcSummary(JSON.stringify(output), npc, 'test'));
  expect(() => parseNpcSummary(wrap({...output, summaries: []}), npc, 'test')).toThrow();
});
