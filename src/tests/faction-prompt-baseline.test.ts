import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { composePrompt } from '../prompts/composer';
import { readPromptResource } from '../prompts/loader';
import { parsePromptScheme, promptOverrides, savePromptOverrides } from '../prompts/overrides';
import { selectVariableDomains } from '../prompts/variableDomains';
import { defaultSettings } from '../ui/settings/model';
import { organizationDomainFixture } from './fixtures/organizationDomainScenarios';
import { promptRequestClock, promptRequestUUID } from './fixtures/promptRequestScenarios';

// Complete raw files from a3e87690, including the final LF. Intentional prompt edits
// update the affected entries as part of the existing prompt baseline review.
const baseline = {
  gang: 'f9e348ea7762981a95785969d253e3a5a7152f6126dc3419d4846e126e53b0ba',
  government: '8319a33cfedd457d5bcf16fe0eda62527f4c6160600c4625d854e2b97ea67299',
  civil: '59f3950c77444876d376d68de16c73e3adbad163c71db6b26dde946d8151b403',
  business: '6104f93905f5b28b02e740680686c7b37507e0c2fee459fee94baee5f1148b9b',
} as const;
type Kind = keyof typeof baseline;
const kinds: readonly Kind[] = ['gang', 'government', 'civil', 'business'];
const idFor = (kind: Kind) => `variableGroups.org_${kind}.update`;
const raw = (kind: Kind) => readFileSync(new URL(`../../prompts/variableGroups/org_${kind}/update.md`, import.meta.url));
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const rule = raw('gang').toString('utf8').split('\n')[4] + '\n';

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
  });
  vi.stubGlobal('window', new EventTarget());
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(promptRequestClock));
  vi.spyOn(crypto, 'randomUUID').mockReturnValue(promptRequestUUID);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(kinds)('%s 成品、所属模块和共享行保留原始字节及文件末尾换行', async kind => {
  const bytes = raw(kind);
  expect(sha256(bytes)).toBe(baseline[kind]);
  expect(bytes.at(-1)).toBe(10);
  const row = bytes.toString('utf8').split('\n')[4] + '\n';
  expect(Buffer.from(row)).toEqual(Buffer.from(rule));
  expect(sha256(Buffer.from(row))).toBe('425a0fdfdaee9603d9801bea8163644d403bf4b8a3d2cfd981ae8b61df0e36c3');
  expect(Buffer.from(await readPromptResource(idFor(kind)))).toEqual(bytes);
  expect(bytes.toString('utf8').split(rule)).toHaveLength(2);
});

const subsets = Array.from({ length: 2 ** kinds.length }, (_unused, mask) =>
  [kinds.filter((_kind, index) => mask & (1 << index))] as const);
const compose = async (selection: readonly Kind[]) => {
  // Saved and candidate organizations contribute to the same published selection.
  const present = [...selection].reverse();
  const { state, draft } = organizationDomainFixture('exploration', 2, present.slice(0, 2), present.slice(2));
  const domains = selectVariableDomains(state, draft, 'variables');
  const prompt = await composePrompt({ state, draft, stage: 'variables', mode: draft.turnKind,
    settings: defaultSettings(), userInput: draft.userInput, domains: domains.domains }, null);
  return { domains, prompt };
};
const isOrganizationUpdate = (id: string) => kinds.some(kind => id === idFor(kind));
const occurrences = (messages: readonly { content: string }[]) =>
  messages.reduce((total, message) => total + message.content.split(rule).length - 1, 0);

it.each(subsets)('现场选择 %j 保留顺序、角色、专属正文和共享规则数量', async selection => {
  const { domains, prompt } = await compose(selection);
  const ids = selection.map(idFor);
  expect(domains.reasons.filter(({ domain }) => domain.startsWith('org_'))).toEqual(selection.map(kind => ({
    domain: 'org_' + kind, reason: '存档或前段候选包含该类组织',
  })));
  expect(prompt.modules.filter(({ id }) => isOrganizationUpdate(id)).map(({ id, role, order }) => ({ id, role, order })))
    .toEqual(selection.map(kind => ({ id: idFor(kind), role: 'system', order: 551 + kinds.indexOf(kind) * 10 })));
  expect(prompt.messageSources.filter(sources => sources.some(isOrganizationUpdate))).toEqual(ids.map(id => [id]));
  for (const kind of selection) {
    const at = prompt.messageSources.findIndex(sources => sources.includes(idFor(kind)));
    expect(prompt.messages[at]).toEqual({ role: 'system', content: raw(kind).toString('utf8') });
  }
  expect(occurrences(prompt.messages)).toBe(selection.length);
});

it.each([[['business']], [['civil', 'government']]] as const)('导入覆盖 %j 仅替换对应消息，恢复默认重现完整组装', async selected => {
  const { prompt: original } = await compose(kinds);
  const overrides = Object.fromEntries(selected.map(kind => [idFor(kind), `  玩家独立方案 ${kind} {{external}}\n\n`]));
  savePromptOverrides(parsePromptScheme(JSON.parse(JSON.stringify({ overrides }))));
  expect(promptOverrides()).toEqual(overrides);

  const { prompt: customized } = await compose(kinds);
  const content = original.messages.map((message, index) => {
    const id = original.messageSources[index][0];
    return Object.hasOwn(overrides, id) ? { ...message, content: overrides[id] } : message;
  });
  expect(customized.messages).toEqual(content);
  expect(customized.messageSources).toEqual(original.messageSources);
  expect(customized.modules.filter(module => module.customized).map(module => module.id))
    .toEqual(kinds.map(idFor).filter(id => Object.hasOwn(overrides, id)));
  expect(occurrences(customized.messages)).toBe(kinds.length - selected.length);
  for (const kind of kinds) expect(await readPromptResource(idFor(kind))).toBe(raw(kind).toString('utf8'));
  savePromptOverrides({});
  expect((await compose(kinds)).prompt).toEqual(original);
});
