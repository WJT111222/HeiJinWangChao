import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { expectBaselineBytes, readBaseline } from './fixtures/promptBaselineBytes';
import { capturePromptRequestCase, promptRequestCases, promptRequestClock, promptRequestUUID } from './fixtures/promptRequestScenarios';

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
