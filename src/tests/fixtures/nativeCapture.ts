import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { projectTurn } from '../../domain/turnProjection';
import { activeOfficialIds, type MainWorldview } from '../../domain/worldbook/mainWorldbook';
import { readPromptResource } from '../../prompts/loader';
import { promptManifest } from '../../prompts/manifest';
import { moduleActivation } from '../../prompts/selection';
import { selectVariableDomains } from '../../prompts/variableDomains';
import { selectWorldDomains } from '../../prompts/worldDomains';
import { AiClient } from '../../services/ai/client';
import { defaultUrls } from '../../services/ai/configuration';
import { credentialId } from '../../services/ai/credentials';
import { payloadMessages } from '../../services/ai/inspection';
import { stageResponses } from '../../services/ai/stageResponses';
import { commonBytes, wireStats } from './nativeBytes';
import type { Sample } from './nativeScenarios';
import { requestFixtureStage } from './stageRequest';
import { talentAi } from './talentAi';

class NativeClient extends AiClient {
  readonly generations: Parameters<AiClient['generate']>[] = [];
  override generate(...args: Parameters<AiClient['generate']>) {
    this.generations.push(args);
    return super.generate(...args);
  }
}

function marks(value: unknown, path = ''): { path: string; value: unknown }[] {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) => {
    const next = path + '/' + key;
    return key === 'cache_control' ? [{ path: next, value: child }] : marks(child, next);
  });
}

async function books(view: MainWorldview, body: string, protocol: Sample['protocol']) {
  const sources: { id: string; text: string }[] = await Promise.all(activeOfficialIds(view).map(async id =>
    ({ id, text: view.officialOverrides?.[id] ?? await readPromptResource(id) })));
  for (const book of view.books)
    for (const entry of book.entries) sources.push({ id: book.bookId + '/' + entry.entryId, text: entry.content });
  for (const message of payloadMessages(JSON.parse(body), protocol)) {
    if (!message.content.startsWith('<PLAYER_WORLDBOOK>')) continue;
    const entries: string[] = JSON.parse(message.content.split('\n')[1]).entries;
    entries.forEach((text, index) => sources.push({ id: 'PLAYER_WORLDBOOK/' + index, text }));
  }
  const bytes = Buffer.from(body);
  return sources.map(({ id, text }) => {
    const needle = Buffer.from(JSON.stringify(text.trim()).slice(1, -1));
    const offsets = [];
    for (let i = 0; needle.length && (i = bytes.indexOf(needle, i)) >= 0; i += needle.length) offsets.push(i);
    return { id, offsets };
  });
}

// The only transport is injected here. Never persist headers, credentials or query strings.
async function send({ input, protocol, stage, options }: Sample) {
  const { state, draft, worldview } = input;
  assert.ok(draft && worldview);
  assert.equal(input.stage, stage);
  const selection = stage === 'story' ? undefined : stage === 'world'
    ? selectWorldDomains(projectTurn(state, draft), draft) : selectVariableDomains(state, draft, stage);
  const selected = { ...input, domains: selection?.domains };
  const { config, vault } = talentAi(protocol);
  const [channel] = config.channels;
  channel.baseUrl = defaultUrls[protocol];
  channel.parameters = { temperature: 0.7, maxOutputTokens: 8192 };
  channel.compatibility.cotMode = 'confirmation';
  if (channel.vertex) channel.vertex.projectId = 'test-project';
  vault.set(credentialId(channel), 'synthetic-native-key');

  const sent: { method?: string; path: string; body: string }[] = [];
  const client = new NativeClient(async (url, init) => {
    assert.equal(typeof init?.body, 'string');
    sent.push({ method: init?.method, path: new URL(String(url)).pathname, body: String(init?.body) });
    return Response.json({}, { status: 401 });
  });
  await assert.rejects(requestFixtureStage(selected, config, vault, {
    stream: false, presetSelection: null, recordInspection: false, ...options,
  }, client), { code: 'authorization' });
  assert.equal(client.generations.length, 1);
  assert.equal(sent.length, 1);
  const [[snapshot, messages, request]] = client.generations;
  const modules = request?.inspection?.modules;
  assert.ok(modules?.length);
  assert.equal(snapshot.channel.protocol, protocol);
  const activation = promptManifest.modules.filter(m => m.applicableStages.includes(stage) && m.modes.includes(input.mode))
    .map(m => ({ id: m.id, condition: m.activation, ...moduleActivation(m, { ...selected, cotAllowed: snapshot.useCot }) }));
  const [{ body, method, path }] = sent;
  const cache = marks(JSON.parse(body));
  assert.equal(cache.length > 0, protocol === 'anthropic');
  assert.ok(!body.includes('synthetic-native-key'));
  return {
    kind: state.playMode?.kind ?? 'exploration', mode: input.mode, edition: worldview.edition ?? 'v2',
    stage, stageStatus: draft.stageStatus, protocol, method, path, model: snapshot.model, stream: request?.stream, requests: sent.map(() => snapshot.stage),
    activation, selection, modules, messages, books: await books(worldview, body, protocol), cache, ...wireStats(body), body,
  };
}

export type Capture = Awaited<ReturnType<typeof send>>;
export async function captureNative(sample: Sample) {
  const cleanup = await sample.beforeCapture?.();
  try {
    sample.setup?.();
    return await send(sample);
  } catch (cause) {
    throw new Error(`Capture failed: ${sample.name}`, { cause });
  } finally {
    stageResponses.clear();
    localStorage.clear();
    await cleanup?.();
  }
}

// Both inputs remain in the archive. A prefix may split a multi-byte code point.
export function prefixes(a: Capture, b: Capture) {
  function shared(left: string, right: string) {
    const bytes = Buffer.from(left);
    const length = commonBytes(bytes, Buffer.from(right));
    return { length, sha256: createHash('sha256').update(bytes.subarray(0, length)).digest('hex') };
  }
  const converted = (r: Capture) => JSON.stringify(payloadMessages(JSON.parse(r.body), r.protocol));
  return { body: shared(a.body, b.body), messages: shared(JSON.stringify(a.messages), JSON.stringify(b.messages)),
    provider: shared(converted(a), converted(b)) };
}
