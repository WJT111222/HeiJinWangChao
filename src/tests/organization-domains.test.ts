import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DomainCommand } from '../domain/commands';
import { createTurnDraft, rerollStory } from '../domain/drafts';
import type { Organization } from '../domain/organizations/schema';
import { GameStateSchema } from '../domain/state';
import { projectTurn } from '../domain/turnProjection';
import { selectVariableDomains } from '../prompts/variableDomains';
import { assertWorldCoverage, selectWorldDomains } from '../prompts/worldDomains';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import type { Protocol } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { payloadMessages } from '../services/ai/inspection';
import { stageResponses } from '../services/ai/stageResponses';
import { defaultSettings } from '../ui/settings/model';
import { npc, organizations, story } from './fixtures/game';
import { historyState } from './fixtures/history';
import { requestFixtureStage } from './fixtures/stageRequest';

type Kind = Organization['kind'];
type Mode = 'exploration' | 'adventure';
const kinds = ['civil', 'business', 'gang', 'government'] as const;
const stages = ['entities', 'variables', 'world'] as const;
const protocols = ['openai', 'deepseek', 'anthropic', 'gemini'] as const;
const evidence = '在城内核对既有组织登记';
const settings = defaultSettings();
// Captured on dc94c84a with the original selectors. Compression preserves the complete payloads.
const baselineFile = new URL('./fixtures/organization-domains-baseline.json.br', import.meta.url);
let baseline: Record<string, unknown> | undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-18T00:00:00.000Z'));
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('7a79229c-0628-438b-a9d7-c6ea66ac83d2');
});
afterEach(() => {
  stageResponses.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function compareBytes(name: string, value: unknown) {
  baseline ??= JSON.parse(brotliDecompressSync(readFileSync(baselineFile)).toString('utf8')) as Record<string, unknown>;
  expect(baseline, name).toHaveProperty([name]);
  const actual = Buffer.from(JSON.stringify(value));
  const expected = Buffer.from(JSON.stringify(baseline[name]));
  const prefix = commonPrefix(actual, expected);
  expect(actual.equals(expected), `${name} diverges at UTF-8 byte ${prefix.length} (before ${expected.length}, after ${actual.length})`).toBe(true);
}

function organization(kind: Kind, id: string) {
  const template = organizations.find(org => org.kind === kind)!;
  return { ...structuredClone(template), id, name: id, description: '虚构的组织档案' };
}
function createOrganization(kind: Kind, id: string): Extract<DomainCommand, { type: 'CreateOrganization' }> {
  return { type: 'CreateOrganization', commandId: `create-${id}`, evidence, organization: organization(kind, id) };
}
function fixture(mode: Mode, turns: number, saved: readonly Kind[], candidate: readonly Kind[]) {
  const state = historyState(turns);
  const turnKind = turns ? 'regular' : 'opening';
  state.playMode = mode === 'adventure' ? { kind: mode, cityWorldview: '这座城市的社区档案对公众开放。' } : { kind: mode };
  state.openingCityId = 'chongqing';
  state.worldClock = new Date(Date.parse(state.worldClock) + turns * 600_000).toISOString();
  state.npc['scene-person'] = npc('scene-person');
  for (const [i, kind] of saved.entries()) {
    const id = `formal-${kind}-${i}`;
    state.organizations[id] = organization(kind, id);
  }
  const draft = rerollStory(createTurnDraft(state.saveId, state.revision, `next-${turns}`, turnKind, `第 ${turns + 1} 回合记录\n  核对登记。`),
    { ...story, turnKind, narrative: '主角查看组织的公开登记，没有改动现有记录。' });
  if (candidate.length) {
    draft.entities = {
      storyRevision: draft.storyRevision, candidateRevision: 1, requestRevision: 0, validation: 'structural',
      contactedNpcIds: [],
      result: { commands: candidate.map((kind, i) => createOrganization(kind, `candidate-${kind}-${i}`)), unresolved: [], rejectedSuggestions: [] },
    };
    draft.stageStatus.entities = 'ready';
  }
  return { state: GameStateSchema.parse(state), draft };
}

const selectionCases = [
  { name: 'empty', saved: [], candidate: [] },
  ...kinds.map(kind => ({ name: `formal-${kind}`, saved: [kind], candidate: [] })),
  ...kinds.map(kind => ({ name: `candidate-${kind}`, saved: [], candidate: [kind] })),
  { name: 'all-formal', saved: kinds, candidate: [] },
  { name: 'all-candidate', saved: [], candidate: kinds },
  { name: 'duplicates', saved: ['gang', 'gang'], candidate: ['gang', 'gang'] },
  { name: 'overlap-and-new', saved: ['business', 'civil'], candidate: ['government', 'business', 'gang'] },
] as const satisfies readonly { name: string; saved: readonly Kind[]; candidate: readonly Kind[] }[];

describe.each(['exploration', 'adventure'] as const)('%s 组织域选择', mode => {
  it.each([0, 2])('已结算 %i 回合时保留完整顺序、覆盖理由及去重', turns => {
    const output = selectionCases.map(({ name, saved, candidate }) => {
      const { state, draft } = fixture(mode, turns, saved, candidate);
      return {
        name,
        entities: selectVariableDomains(state, draft, 'entities'),
        variables: selectVariableDomains(state, draft, 'variables'),
        unspecified: selectVariableDomains(state, draft),
        world: selectWorldDomains(state, draft),
      };
    });
    compareBytes(`selection/${mode}/${turns}`, output);
  });
});

describe('World 组织权限边界', () => {
  it.each(kinds)('已有 %s 的更新及关系变化仅允许对应类型域', kind => {
    const { state } = fixture('exploration', 2, [kind], []);
    const organizationId = `formal-${kind}-0`;
    const update: DomainCommand = { type: 'UpdateOrganization', commandId: 'update', organizationId, evidence, expectedRevision: 2, changes: { description: '只记确认信息' } };
    const relation: DomainCommand = { type: 'RecordOrgRelation', commandId: 'relation', organizationId, evidence, relation: '接洽', reason: evidence };
    const wrongDomain = kind === 'gang' ? 'org_civil' : 'org_gang';
    for (const command of [update, relation]) {
      expect(() => assertWorldCoverage([`org_${kind}`], state, [command])).not.toThrow();
      expect(() => assertWorldCoverage([], state, [command])).toThrow(expect.objectContaining({ code: 'permission' }));
      expect(() => assertWorldCoverage([wrongDomain], state, [command])).toThrow(expect.objectContaining({ code: 'permission' }));
      const missing = { ...command, organizationId: 'missing-org' };
      expect(() => assertWorldCoverage([], state, [missing])).not.toThrow();
      expect(() => assertWorldCoverage([], state, [createOrganization(kind, 'missing-org'), missing])).not.toThrow();
    }
    expect(() => assertWorldCoverage([], state, [createOrganization(kind, 'new-org')])).not.toThrow();
    expect(() => assertWorldCoverage([], state, [createOrganization(kind, 'new-org'), update])).toThrow(expect.objectContaining({ code: 'permission' }));
  });
});

function commonPrefix(left: Buffer, right: Buffer) {
  let end = 0;
  const limit = Math.min(left.length, right.length);
  while (end < limit && left[end] === right[end]) end++;
  return right.subarray(0, end);
}

function cacheMarks(value: unknown, path = ''): { path: string; mark: unknown }[] {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]: [string, unknown]) => {
    const childPath = `${path}/${key}`;
    return key === 'cache_control' ? [{ path: childPath, mark: child }] : cacheMarks(child, childPath);
  });
}

async function captureRequest(input: Parameters<typeof requestFixtureStage>[0], protocol: Protocol) {
  const config = defaultAiConfig();
  const channel = { ...newChannel(protocol), id: `fixture-${protocol}`, defaultModel: 'fixture-model' };
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: channel.defaultModel };
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) };
  const vault = new CredentialVault(storage, storage);
  vault.set(channel.id, 'synthetic-org-domain-key');

  // Stop at the provider boundary after collecting the actual serialized request.
  const transport = vi.fn<typeof fetch>(async () => Response.json({}, { status: 401 }));
  const client = new AiClient(transport);
  const generate = vi.spyOn(client, 'generate');
  await expect(requestFixtureStage(input, config, vault, { stream: false, recordInspection: false }, client))
    .rejects.toMatchObject({ code: 'authorization' });
  expect(generate).toHaveBeenCalledTimes(1);
  expect(transport).toHaveBeenCalledTimes(1);

  const [, messages, options] = generate.mock.calls[0];
  const [url, init] = transport.mock.calls[0];
  const modules = options?.inspection?.modules.map(({ id, role, order }) => ({ id, role, order }));
  expect(modules?.length).toBeGreaterThan(0);
  if (typeof init?.body !== 'string') throw new Error('Expected a serialized request body');
  const { body: rawBody, method, headers, credentials, redirect, cache, referrerPolicy } = init;
  const marks = cacheMarks(JSON.parse(rawBody));
  if (protocol === 'anthropic') {
    expect(String(url)).toMatch(/^https:\/\/api\.anthropic\.com\//);
    expect(marks.length).toBeGreaterThan(0);
  } else expect(marks).toEqual([]);
  return { protocol, modules, messages, request: { url, method, headers, credentials, redirect, cache, referrerPolicy, body: rawBody }, marks };
}

const requestCases = [
  { name: 'exploration-opening-empty', mode: 'exploration', turns: [0], saved: [], candidate: [] },
  { name: 'adventure-opening-candidate', mode: 'adventure', turns: [0], saved: [], candidate: ['gang', 'government'] },
  { name: 'exploration-regular-all', mode: 'exploration', turns: [2, 3], saved: kinds, candidate: [] },
  { name: 'adventure-regular-mixed', mode: 'adventure', turns: [2, 3], saved: ['business', 'civil'], candidate: ['business', 'gang', 'gang'] },
] as const satisfies readonly { name: string; mode: Mode; turns: readonly number[]; saved: readonly Kind[]; candidate: readonly Kind[] }[];

function prefix(previous: string, next: string) {
  const bytes = commonPrefix(Buffer.from(previous), Buffer.from(next));
  expect(bytes.length).toBeGreaterThan(0);
  expect(bytes.length).toBeLessThan(Buffer.byteLength(next));
  return bytes.toString('base64');
}

it.each(requestCases)('$name 的完整组装、四协议请求和相邻回合缓存前缀按字节一致', async sample => {
  for (const stage of stages) {
    let previous: Awaited<ReturnType<typeof captureRequest>>[] | undefined;
    for (const turns of sample.turns) {
      const { state, draft } = fixture(sample.mode, turns, sample.saved, sample.candidate);
      const selection = stage === 'world' ? selectWorldDomains(projectTurn(state, draft), draft) : selectVariableDomains(state, draft, stage);
      const input = { stage, state, draft, mode: draft.turnKind, settings, userInput: stage === 'world' ? '' : draft.userInput, domains: selection.domains };
      const current = [];
      for (const protocol of protocols) current.push(await captureRequest(input, protocol));
      compareBytes(`request/${sample.name}/${stage}/${turns}`, { selection, protocols: current });
      if (previous) {
        const earlier = previous;
        const prefixes = current.map(({ protocol, messages, request }, i) => {
          const last = earlier[i];
          return {
            protocol,
            messages: prefix(JSON.stringify(last.messages), JSON.stringify(messages)),
            wire: prefix(last.request.body, request.body),
            providerMessages: prefix(JSON.stringify(payloadMessages(JSON.parse(last.request.body), protocol)),
              JSON.stringify(payloadMessages(JSON.parse(request.body), protocol))),
          };
        });
        compareBytes(`prefix/${sample.name}/${stage}`, prefixes);
      }
      previous = current;
    }
  }
});
