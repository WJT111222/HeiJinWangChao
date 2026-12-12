import assert from 'node:assert/strict';
import { projectTurn } from '../../domain/turnProjection';
import { selectVariableDomains } from '../../prompts/variableDomains';
import { selectWorldDomains } from '../../prompts/worldDomains';
import { AiClient } from '../../services/ai/client';
import { defaultAiConfig, newChannel } from '../../services/ai/configuration';
import type { Protocol } from '../../services/ai/configuration';
import { CredentialVault } from '../../services/ai/credentials';
import { payloadMessages } from '../../services/ai/inspection';
import { stageResponses } from '../../services/ai/stageResponses';
import { defaultSettings } from '../../ui/settings/model';
import { organizationDomainFixture, organizationKinds } from './organizationDomainScenarios';
import type { OrganizationKind, OrganizationMode } from './organizationDomainScenarios';
import { requestFixtureStage } from './stageRequest';

export const promptRequestClock = '2026-10-18T00:00:00.000Z';
export const promptRequestUUID = '7a79229c-0628-438b-a9d7-c6ea66ac83d2';

const stages = ['entities', 'variables', 'world'] as const;
const protocols = ['openai', 'deepseek', 'anthropic', 'gemini'] as const;
const settings = defaultSettings();

export const promptRequestCases = [
  { name: 'exploration-opening-empty', mode: 'exploration', turns: [0], saved: [], candidate: [] },
  { name: 'adventure-opening-candidate', mode: 'adventure', turns: [0], saved: [], candidate: ['gang', 'government'] },
  { name: 'exploration-regular-all', mode: 'exploration', turns: [2, 3], saved: organizationKinds, candidate: [] },
  { name: 'adventure-regular-mixed', mode: 'adventure', turns: [2, 3], saved: ['business', 'civil'], candidate: ['business', 'gang', 'gang'] },
] as const satisfies readonly {
  name: string; mode: OrganizationMode; turns: readonly number[];
  saved: readonly OrganizationKind[]; candidate: readonly OrganizationKind[];
}[];

function cacheMarks(value: unknown, path = ''): { path: string; mark: unknown }[] {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]: [string, unknown]) => {
    const childPath = `${path}/${key}`;
    return key === 'cache_control' ? [{ path: childPath, mark: child }] : cacheMarks(child, childPath);
  });
}

class CapturingClient extends AiClient {
  readonly generations: Parameters<AiClient['generate']>[] = [];

  override generate(...args: Parameters<AiClient['generate']>) {
    this.generations.push(args);
    return super.generate(...args);
  }
}

export async function captureRequest(input: Parameters<typeof requestFixtureStage>[0], protocol: Protocol) {
  const config = defaultAiConfig();
  // Keep the capture's configured channel independent of new-channel defaults.
  const channel = { ...newChannel(protocol), id: `fixture-${protocol}`, defaultModel: 'fixture-model',
    parameters: { maxOutputTokens: 8192 } };
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: channel.defaultModel };
  const values = new Map<string, string>();
  const storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: key => { values.delete(key); },
  };
  const vault = new CredentialVault(storage, storage);
  vault.set(channel.id, 'synthetic-org-domain-key');

  // Use the real serializers and stop at an injected transport.
  const requests: Parameters<typeof fetch>[] = [];
  const client = new CapturingClient(async (...args) => {
    requests.push(args);
    return Response.json({}, { status: 401 });
  });
  await assert.rejects(requestFixtureStage(input, config, vault, { stream: false, recordInspection: false }, client),
    { code: 'authorization' });
  assert.equal(client.generations.length, 1);
  assert.equal(requests.length, 1);

  const [, messages, options] = client.generations[0];
  const [url, init] = requests[0];
  const modules = options?.inspection?.modules.map(({ id, role, order }) => ({ id, role, order }));
  assert.ok(modules?.length, 'Expected prompt module inspection');
  if (typeof init?.body !== 'string') throw new Error('Expected a serialized request body');
  const { body: rawBody, method, headers, credentials, redirect, cache, referrerPolicy } = init;
  const marks = cacheMarks(JSON.parse(rawBody));
  if (protocol === 'anthropic') {
    assert.match(String(url), /^https:\/\/api\.anthropic\.com\//);
    assert.ok(marks.length > 0);
  } else assert.deepEqual(marks, []);

  return { protocol, modules, messages, request: { url, method, headers, credentials, redirect, cache, referrerPolicy, body: rawBody }, marks };
}

function prefix(previous: string, next: string) {
  const left = Buffer.from(previous);
  const right = Buffer.from(next);
  let end = 0;
  const limit = Math.min(left.length, right.length);
  while (end < limit && left[end] === right[end]) end++;
  assert.ok(end > 0 && end < right.length, 'Expected a shared prefix and a changing suffix');
  return right.subarray(0, end).toString('base64');
}

export async function capturePromptRequestCase(sample: (typeof promptRequestCases)[number]) {
  const records: Record<string, unknown> = {};
  try {
    for (const stage of stages) {
      let previous: Awaited<ReturnType<typeof captureRequest>>[] | undefined;
      for (const turns of sample.turns) {
        const { state, draft } = organizationDomainFixture(sample.mode, turns, sample.saved, sample.candidate);
        const selection = stage === 'world' ? selectWorldDomains(projectTurn(state, draft), draft) : selectVariableDomains(state, draft, stage);
        const input = { stage, state, draft, mode: draft.turnKind, settings, userInput: stage === 'world' ? '' : draft.userInput, domains: selection.domains };
        const current = [];
        for (const protocol of protocols) current.push(await captureRequest(input, protocol));
        records[`request/${sample.name}/${stage}/${turns}`] = { selection, protocols: current };
        if (previous) {
          const earlier = previous;
          records[`prefix/${sample.name}/${stage}`] = current.map(({ protocol, messages, request }, i) => {
            const last = earlier[i];
            return {
              protocol,
              messages: prefix(JSON.stringify(last.messages), JSON.stringify(messages)),
              wire: prefix(last.request.body, request.body),
              providerMessages: prefix(JSON.stringify(payloadMessages(JSON.parse(last.request.body), protocol)),
                JSON.stringify(payloadMessages(JSON.parse(request.body), protocol))),
            };
          });
        }
        previous = current;
      }
    }
    return records;
  } finally { stageResponses.clear(); }
}
