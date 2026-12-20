import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emptyPureLove } from '../domain/pureLove/schema';
import { GameStateSchema } from '../domain/state';
import { createSystemConfig, initializeSystem } from '../domain/systemFlow/templates';
import { projectTurn } from '../domain/turnProjection';
import { officialIds, globalOfficialIds, officialResources, type OfficialEdition } from '../domain/worldbook/mainWorldbook';
import { readPromptResource } from '../prompts/loader';
import { buildStagePreviews } from '../prompts/preview';
import { characterCount, estimateTokens } from '../prompts/statistics';
import { selectVariableDomains } from '../prompts/variableDomains';
import { selectWorldDomains } from '../prompts/worldDomains';
import { AiClient } from '../services/ai/client';
import { ProtocolSchema, type Protocol } from '../services/ai/configuration';
import { completeCreation, type CreationCompletionInput } from '../services/ai/creationCompletion';
import { credentialId } from '../services/ai/credentials';
import { requestInspections } from '../services/ai/inspection';
import { runStageRequest } from '../services/ai/runtime';
import { stageResponses } from '../services/ai/stageResponses';
import { loadMainWorldview } from '../services/worldbook/mainWorldview';
import { organizationDomainFixture } from './fixtures/organizationDomainScenarios';
import { promptRequestClock, promptRequestUUID } from './fixtures/promptRequestScenarios';
import { talentAi } from './fixtures/talentAi';

const editions = ['v2', 'v3'] as const;
const stages = ['story', 'entities', 'variables', 'world'] as const;
const modes = ['opening', 'regular'] as const;
const captures: Array<{ protocol: Protocol; mode: string; stage: string; version: OfficialEdition; body: string; promptTokens: number }> = [];

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(promptRequestClock));
  vi.spyOn(crypto, 'randomUUID').mockReturnValue(promptRequestUUID);
});
afterEach(() => {
  stageResponses.clear();
  requestInspections.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
afterAll(() => {
  if (process.env.GLOBAL_WORLDBOOK_CAPTURE)
    writeFileSync(process.env.GLOBAL_WORLDBOOK_CAPTURE, gzipSync(JSON.stringify(captures)));
});

function setup(protocol: Protocol) {
  const { config, vault, settings } = talentAi(protocol);
  const [channel] = config.channels;
  if (channel.vertex) channel.vertex.projectId = 'test-project';
  vault.set(credentialId(channel), 'synthetic-worldbook-key');

  async function capture(mode: string, stage: string, version: OfficialEdition, send: (client: AiClient) => Promise<unknown>) {
    const sent: string[] = [];
    const client = new AiClient(async (_, init) => {
      sent.push(String(init?.body));
      return Response.json({}, { status: 401 });
    });
    requestInspections.clear();
    await expect(send(client)).rejects.toMatchObject({ code: 'authorization' });
    expect(sent).toHaveLength(1);
    const [body] = sent;
    const [record] = requestInspections.getSnapshot();
    expect(record.route.protocol).toBe(protocol);
    expect(record.body).toEqual(JSON.parse(body));
    if (process.env.GLOBAL_WORLDBOOK_CAPTURE) captures.push({ protocol, mode, stage, version, body, promptTokens: record.statistics.estimatedTokens });
    return { body, record };
  }
  return { config, vault, settings, capture };
}

it('官方双本 Unicode 长度、Token 预算及 V2、V3 原文哈希', async () => {
  const china = await Promise.all(officialIds.map(readPromptResource));
  const global = await Promise.all(globalOfficialIds.map(readPromptResource));
  const hashes = [
    'e7df81630ac6a085ef46bae9daeb47bb316f0ccf0594e8b410969498b781b4b1',
    '6654a1c2aba68aef34789e4b9934130e81703c63a46688e7f9ad8252619b011f',
    '808bf514346393bae690423ff596c76a7477973471ac01954e200cc5f379ad51',
    'f1746f6b95ba27d825b9c6b4b1494aa6a6f9e560b5577c14b92ed3ef732e8201',
  ];
  for (const [slot, book] of global.entries()) {
    expect(createHash('sha256').update(china[slot]).digest('hex')).toBe(hashes[slot]);
    expect(createHash('sha256').update(book).digest('hex')).toBe(hashes[china.length + slot]);
    const length = characterCount(book);
    expect(length).toBeGreaterThanOrEqual([2500, 4100][slot]);
    expect(length).toBeLessThanOrEqual([2900, 4700][slot]);
    expect(Math.abs(length / characterCount(china[slot]) - 1)).toBeLessThanOrEqual(0.1);
  }
  const tokens = (texts: string[]) => estimateTokens(texts.join('\n\n')).estimatedTokens;
  expect(tokens(global)).toBeLessThanOrEqual(tokens(china) * 1.1);
});

for (const mode of modes) {
  it.each(ProtocolSchema.options)(mode + ' %s 对照四阶段预览、检查器和传输层最终请求', async protocol => {
    const { config, vault, settings, capture } = setup(protocol);
    const { state: base, draft } = mode === 'opening'
      ? organizationDomainFixture('exploration', 0, [], [])
      : organizationDomainFixture('adventure', 3, ['business'], []);
    const state = mode === 'opening' ? base : GameStateSchema.parse({
      ...base, relationshipMode: 'pureLove', pureLove: emptyPureLove(), system: initializeSystem(createSystemConfig('faction')),
    });
    const originals = await Promise.all(officialIds.map(readPromptResource));
    const originalBodies = new Map<string, string>();
    for (const version of editions) {
      const worldview = await loadMainWorldview(version);
      const ids = officialResources(version);
      const books = await Promise.all(ids.map(readPromptResource));
      const common = { state, draft, settings, mode, userInput: draft.userInput, worldview };
      const previews = await buildStagePreviews(common, config);
      for (const stage of stages) {
        const domains = stage === 'story' ? undefined : stage === 'world'
          ? selectWorldDomains(projectTurn(state, draft), draft).domains
          : selectVariableDomains(state, draft, stage).domains;
        const input = { ...common, stage, domains, userInput: stage === 'world' ? '' : draft.userInput };
        const { body, record } = await capture(mode, stage, version, client =>
          runStageRequest(input, config, vault, { stream: false, presetSelection: null }, client));
        // Compare the entire serialized request, preserving even role ordering and cache markers.
        if (version === 'v2') originalBodies.set(stage, body);
        else {
          const escaped = (text: string) => JSON.stringify(text).slice(1, -1);
          const expected = originals.reduce((raw, text, i) =>
            raw.replace(escaped(text), () => escaped(books[i])), originalBodies.get(stage)!);
          expect(body).toBe(expected);
        }
        const preview = previews[stage];
        if (!preview.ok) throw Error(preview.reason);
        const title = version === 'v2' ? 'V2.0' : 'V3.0';
        expect(preview.injection?.slots).toEqual([expect.stringContaining(title), expect.stringContaining(title)]);
        for (const prompt of [preview.prompt, record]) {
          const text = prompt.messages.map(m => m.content).join('\n');
          for (const book of books) expect(text.split(book.trim()).length - 1).toBe(1);
          expect(text.indexOf(books[0].trim())).toBeLessThan(text.indexOf(books[1].trim()));
        }
        for (const modules of [preview.prompt.modules, record.scope!.modules])
          expect(modules.filter(m => m.id.startsWith('worldbooks.heijin.')).map(m => m.id)).toEqual(ids);
      }
    }
  });
}

it.each(ProtocolSchema.options)('%s 九类创角补全共用选择，双本各入包一次', async protocol => {
  const { config, vault, capture } = setup(protocol);
  const person = { name: '林舟', age: '30', gender: '女性' };
  const context = { person, profession: '文员', city: '港城', background: '' };
  const jobs: CreationCompletionInput[] = [
    { ...context, kind: 'background', personality: '' },
    { person, kind: 'appearance', appearance: '' },
    { person, kind: 'personality', personality: '' },
    { person, kind: 'city', cityName: '港城', cityRegion: '沿海', cityIntro: '' },
    { ...context, kind: 'worldview', action: 'draft', cityName: '港城', cityDescription: '', era: '',
      opening: '', companion: '', brief: '' },
    { ...context, kind: 'system', config: createSystemConfig('faction') },
    { person, kind: 'profession', profession: '文员', professionDescription: '', professionSkills: '', professionLongTermImpact: '' },
    { ...context, kind: 'companion', brief: '旧识',
      companion: { name: '', age: '', identity: '', relationship: '', appearance: '', personality: '', skills: '', background: '' } },
    { ...context, kind: 'talent', action: 'fill', idea: '整理', era: '', worldview: '',
      draft: { name: '', coreDomain: '', mechanismName: '', introduction: '', mechanism: '', longTermImpact: '', boundary: '' } },
  ];
  for (const version of editions) {
    const books = await Promise.all(officialResources(version).map(readPromptResource));
    for (const job of jobs) {
      const { record } = await capture('creation', job.kind, version, client =>
        completeCreation(job, config, vault, { signal: new AbortController().signal, officialEdition: version }, client));
      const data = JSON.parse(record.messages.find(m => m.role === 'user')!.content);
      expect(data.foundation.official).toEqual(books);
      expect(record.scope?.creationKind).toBe(job.kind);
    }
  }
});
