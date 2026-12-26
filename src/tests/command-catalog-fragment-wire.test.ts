import { readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { readPromptResource } from '../prompts/loader';
import { movePromptOrder, savePromptOrder } from '../prompts/order';
import { parsePromptScheme, savePromptOverrides } from '../prompts/overrides';
import { buildStagePreviews } from '../prompts/preview';
import { captureNative, type Capture } from './fixtures/nativeCapture';
import { nativeSamples, syntheticStorage, type Sample } from './fixtures/nativeScenarios';
import { readBaseline } from './fixtures/promptBaselineBytes';
import { promptRequestClock, promptRequestUUID } from './fixtures/promptRequestScenarios';
import { talentAi } from './fixtures/talentAi';

const rule = readFileSync('scripts/prompt-fragments/command-catalog.md', 'utf8').slice(0, -1);
const archive = readBaseline(new URL('./fixtures/native-request-baseline.json.br', import.meta.url));
const records = archive.records as Record<string, Capture>;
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

it('五协议档案中的 L002 仍各自出站，不在同一阶段去重', () => {
  for (const [name, { body, stage }] of Object.entries(records))
    expect(body.split(rule).length - 1, name).toBe(stage === 'entities' || stage === 'variables' ? 2 : 0);
});

const cases = ['protagonist', 'items', 'npc_ordinary', 'npc_special'].flatMap(domain =>
  ['init', 'update'].flatMap(part => ['exploration', 'adventure'].map(kind => ({
    kind, id: `variableGroups.${domain}.${part}`, mode: part === 'init' ? 'opening' : 'regular',
    stage: domain.startsWith('npc_') ? 'entities' as const : 'variables' as const,
  }))));

it.each(cases)('$kind $id 只改变该模块的预览和完整 HTTP 原始字节', async ({ kind, id, mode, stage }) => {
  const key = `core/${kind}/${mode}/v2/${stage}/openai`;
  const sample = samples.get(key)!;
  const base = records[key];
  const raw = await readPromptResource(id);
  const original = base.messages.filter(m => m.role !== 'user')[base.modules.findIndex(m => m.id === id)];
  expect(original.content).toContain(rule);
  const slot = JSON.stringify(original) + ',';
  expect(base.body.split(slot)).toHaveLength(2);
  const edited = raw.replace(rule, '玩家自定。');
  const inputs: Record<string, string | undefined> = {
    default: undefined, equal: raw, edited, independent: '保留独立段落。\n' + raw,
    deleted: raw.replace(rule, ''), blank: ' \n', restore: undefined, imported: edited, reorder: undefined,
  };

  for (const [label, saved] of Object.entries(inputs)) {
    if (label === 'restore') {
      savePromptOverrides({ [id]: edited });
      savePromptOverrides({});
    } else if (label === 'imported') {
      savePromptOverrides(parsePromptScheme({ overrides: { [id]: edited, 'old.removed': '旧项' } }));
    } else if (label === 'reorder') {
      expect(() => movePromptOrder({}, id, 'writing.no_control')).toThrow();
      savePromptOrder(localStorage, movePromptOrder({}, 'writing.no_control', 'writing.real_world'));
    } else if (saved !== undefined) savePromptOverrides({ [id]: saved });

    // An equal override still sends the player's literal text in adventure mode.
    // Change only one serialized slot in the pre-refactor POST, including its separator.
    const replacement = saved === undefined ? slot
      : saved.trim() ? JSON.stringify({ role: 'system', content: saved }) + ',' : '';
    const expected = base.body.replace(slot, () => replacement);
    const previews = await buildStagePreviews(sample.input, talentAi('openai').config);
    const preview = previews[stage];
    if (!preview.ok) throw Error(preview.reason);
    const actual = await captureNative(sample);
    expect(actual.requests).toEqual([stage]);
    expect(Buffer.from(actual.body).equals(Buffer.from(expected)), label).toBe(true);
    expect(JSON.stringify(preview.prompt.messages) === JSON.stringify(actual.messages), label).toBe(true);
    expect(actual.modules.filter(m => m.customized).map(m => m.id)).toEqual(saved?.trim() ? [id] : []);
  }
});
