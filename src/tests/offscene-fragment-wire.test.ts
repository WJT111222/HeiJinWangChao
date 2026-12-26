import { readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { readPromptResource } from '../prompts/loader';
import { promptManifest } from '../prompts/manifest';
import { movePromptOrder, savePromptOrder } from '../prompts/order';
import { parsePromptScheme, savePromptOverrides } from '../prompts/overrides';
import { buildStagePreviews } from '../prompts/preview';
import { AiClient } from '../services/ai/client';
import { captureNative, type Capture } from './fixtures/nativeCapture';
import { nativeSamples, syntheticStorage, type Sample } from './fixtures/nativeScenarios';
import { readBaseline } from './fixtures/promptBaselineBytes';
import { promptRequestClock, promptRequestUUID } from './fixtures/promptRequestScenarios';
import { requestFixtureStage } from './fixtures/stageRequest';
import { talentAi } from './fixtures/talentAi';

const rule = readFileSync('scripts/prompt-fragments/offscene.md', 'utf8').slice(0, -1);
const archive = readBaseline(new URL('./fixtures/native-request-baseline.json.br', import.meta.url));
const records = archive.records as Record<string, Capture>;
const modules = promptManifest.modules.filter(m => /^variableGroups\.\w+\.(offscreen|init\.world)$/u.test(m.id));
const domains = [...new Set(modules.map(m => m.domain!))];
let samples: Map<string, Sample>;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(promptRequestClock));
  vi.spyOn(crypto, 'randomUUID').mockReturnValue(promptRequestUUID);
  const localStorage = syntheticStorage();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('localStorage', localStorage);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage }));
  samples = new Map((await nativeSamples()).map(s => [s.name, s]));
});
afterAll(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('五协议原始请求保留 World 各模块的 L001，不扩大选域或去重', () => {
  const counts: Record<string, number> = {};
  for (const [key, record] of Object.entries(records)) {
    const occurrences = record.body.split(rule).length - 1;
    const selected = record.modules.filter(m => modules.some(item => item.id === m.id));
    expect(occurrences, key).toBe(record.stage === 'world' ? selected.length : 0);
    if (record.stage === 'world') {
      expect(selected.some(m => /^variableGroups\.(protagonist|economy|items)\./u.test(m.id))).toBe(false);
      counts[record.protocol] = (counts[record.protocol] ?? 0) + occurrences;
    }
  }
  expect(counts).toEqual({ openai: 62, deepseek: 44, anthropic: 47, gemini: 42, vertex: 42 });
});

// Explicitly select every domain in this fixture only. The normal workflow never
// selects protagonist, items or economy here. Test its unmodified selection too.
async function explicitWorld(sample: Sample) {
  const { config, vault } = talentAi('openai');
  const input = { ...sample.input, domains };
  const sent: string[] = [];
  const client = new AiClient(async (_, init) => {
    sent.push(String(init?.body));
    return Response.json({}, { status: 401 });
  });
  await expect(requestFixtureStage(input, config, vault,
    { stream: false, presetSelection: null, recordInspection: false }, client)).rejects.toMatchObject({ code: 'authorization' });
  expect(sent).toHaveLength(1);
  const { world } = await buildStagePreviews(input, config);
  if (!world.ok) throw Error(world.reason);
  expect(JSON.stringify(world.prompt.messages)).toBe(JSON.stringify(JSON.parse(sent[0]).messages));
  return sent[0];
}

it('同时保存同一人物域的 L001 和 L002 覆盖时，两阶段各取自己的原文', async () => {
  const changes = [
    { stage: 'entities', id: 'variableGroups.npc_ordinary.init', source: 'command-catalog' },
    { stage: 'world', id: 'variableGroups.npc_ordinary.offscreen', source: 'offscene' },
  ];
  const overrides: Record<string, string> = {};
  for (const { id, source } of changes) {
    const line = readFileSync(`scripts/prompt-fragments/${source}.md`, 'utf8').slice(0, -1);
    overrides[id] = (await readPromptResource(id)).replace(line, `独立覆盖 ${id}`);
  }
  for (const { stage, id } of changes) {
    const key = `core/exploration/opening/v2/${stage}/openai`;
    const original = JSON.stringify(await readPromptResource(id));
    expect(records[key].body.split(original)).toHaveLength(2);
    const expected = records[key].body.replace(original, () => JSON.stringify(overrides[id]));
    savePromptOverrides(overrides);
    const actual = await captureNative(samples.get(key)!);
    expect(actual.requests).toEqual([stage]);
    expect(Buffer.from(actual.body).equals(Buffer.from(expected))).toBe(true);
  }
});

const cases = modules.flatMap(({ id }) => ['exploration', 'adventure'].map(kind => ({ kind, id })));
it.each(cases)('$kind $id 的独立覆盖只影响选中该模块的完整请求', async ({ kind, id }) => {
  const key = `core/${kind}/opening/v2/world/openai`;
  const sample = samples.get(key)!;
  const base = records[key];
  const selected = base.modules.some(m => m.id === id);
  const raw = await readPromptResource(id);
  const message = (content: string) => JSON.stringify({ role: 'system', content }) + ',';
  const slot = message(raw);
  const explicit = await explicitWorld(sample);
  expect(explicit.split(rule)).toHaveLength(14);
  expect(explicit.split(slot)).toHaveLength(2);
  expect(base.body.split(slot)).toHaveLength(selected ? 2 : 1);

  const edited = raw.replace(rule, '玩家自定。');
  const inputs = { original: undefined, equal: raw, edited, independent: '自定义段落。\n' + raw,
    deleted: raw.replace(rule, ''), blank: ' \n', restore: undefined, imported: edited, reorder: undefined };
  for (const [label, saved] of Object.entries(inputs)) {
    if (label === 'restore') {
      savePromptOverrides({ [id]: edited });
      savePromptOverrides({});
    } else if (label === 'imported') {
      savePromptOverrides(parsePromptScheme({ overrides: { [id]: edited, 'old.removed': '旧版项' } }));
    } else if (label === 'reorder') {
      expect(() => movePromptOrder({}, id, 'writing.no_control')).toThrow();
      savePromptOrder(localStorage, movePromptOrder({}, 'writing.no_control', 'writing.real_world'));
    } else if (saved !== undefined) savePromptOverrides({ [id]: saved });

    const replacement = saved === undefined ? slot : saved.trim() ? message(saved) : '';
    const expected = (body: string) => Buffer.from(body.replace(slot, () => replacement));
    expect(Buffer.from(await explicitWorld(sample)).equals(expected(explicit)), label).toBe(true);
    const { world } = await buildStagePreviews(sample.input, talentAi('openai').config);
    if (!world.ok) throw Error(world.reason);
    const actual = await captureNative(sample);
    expect(actual.requests).toEqual(['world']);
    expect(Buffer.from(actual.body).equals(expected(base.body)), label).toBe(true);
    expect(JSON.stringify(world.prompt.messages) === JSON.stringify(actual.messages), label).toBe(true);
    expect(actual.modules.filter(m => m.customized).map(m => m.id)).toEqual(selected && saved?.trim() ? [id] : []);
  }
});
