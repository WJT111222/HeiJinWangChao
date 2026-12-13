import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { expectBaselineBytes, readBaseline } from './fixtures/promptBaselineBytes';
import { capturePromptRequestCase, captureRequest, promptRequestCases, promptRequestClock, promptRequestUUID } from './fixtures/promptRequestScenarios';
import { organizationDomainFixture } from './fixtures/organizationDomainScenarios';
import { defaultSettings } from '../ui/settings/model';

const baseline = readBaseline(new URL('./fixtures/prompt-request-baseline.json.br', import.meta.url));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(promptRequestClock));
  vi.spyOn(crypto, 'randomUUID').mockReturnValue(promptRequestUUID);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('基线与运行中的场景一一对应', () => {
  const cases = new Set(Object.keys(baseline).map(key => key.split('/')[1]));
  expect(cases).toEqual(new Set(promptRequestCases.map(sample => sample.name)));
});

it.each(promptRequestCases)('$name 的完整组装、四协议请求和相邻回合缓存前缀按字节一致', async sample => {
  const actual = await capturePromptRequestCase(sample);
  const expectedKeys = Object.keys(baseline).filter(name => name.split('/')[1] === sample.name);
  expect(Object.keys(actual)).toEqual(expectedKeys);
  for (const [name, value] of Object.entries(actual)) expectBaselineBytes(baseline, name, value);
});

it.each(['story', 'entities', 'variables', 'world'] as const)('已结算的玩家行动原文不改变任何 %s 请求字节', async stage => {
  const { state, draft } = organizationDomainFixture('exploration', 2, ['civil'], []);
  const withActions = structuredClone(state);
  const displayOnly = '历史显示专用行动A497C\n  只留在玩家存档。';
  for (const entry of withActions.journal) entry.playerAction = displayOnly;
  const input = { stage, mode: 'regular' as const, state, draft, userInput: draft.userInput, settings: defaultSettings() };
  const before = await captureRequest(input, 'openai');
  const after = await captureRequest({ ...input, state: withActions }, 'openai');
  expect(after.request.body).toBe(before.request.body);
  expect(after.request.body).not.toMatch(/playerAction|A497C/);
});
