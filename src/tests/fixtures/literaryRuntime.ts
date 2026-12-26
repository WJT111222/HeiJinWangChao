import { createTurnDraft } from '../../domain/drafts';
import { officialResources } from '../../domain/worldbook/mainWorldbook';
import { sha256Hex } from '../../domain/worldbook/canonical';
import { loadNativeDeliveryScript, resolveStoryPreset } from '../../presets/library';
import { installTavernFetch } from '../../presets/tavern/fetch';
import { clearGenerationRelayProbe } from '../../services/ai/generationRelayProbe';
import { requestInspections } from '../../services/ai/inspection';
import { stageResponses } from '../../services/ai/stageResponses';
import { tavernEvents } from '../../presets/tavern/events';
import { assistantView, captureAssistantPreferences, startAssistant } from '../../presets/tavern/hostState';
import { readPromptResource } from '../../prompts/loader';
import { AiClient } from '../../services/ai/client';
import { defaultUrls } from '../../services/ai/configuration';
import { credentialId } from '../../services/ai/credentials';
import { runStageRequest } from '../../services/ai/runtime';
import { WorldbookLibrary } from '../../services/storage/worldbookLibrary';
import { defaultSettings } from '../../ui/settings/model';
import type { LiteraryCase } from './literaryRequestScenarios';
import { replyCases, runReplyCase } from './literaryReplies';
import { talentAi } from './talentAi';
import { talentPromptInput } from './talentPrompt';

export async function boot(preset: string) {
  installTavernFetch();
  await startAssistant();
  const selection = captureAssistantPreferences();
  const id = typeof selection === 'string' ? selection : selection?.definition.id ?? 'native';
  if (id !== preset) throw Error(`Expected ${preset}, loaded ${id}`);
  const pack = typeof selection === 'string' ? await loadNativeDeliveryScript()
    : selection ? await resolveStoryPreset(selection) : undefined;
  return {
    id, version: pack?.definition.version ?? 'native', definition: pack?.definition,
    resource: pack && await sha256Hex(pack.raw),
    entries: pack?.entries.map(({ identifier, role, enabled }) => ({ identifier, role, enabled })),
    scripts: pack?.scripts.map(({ id, enabled }) => ({ id, enabled })),
    host: assistantView.snapshot().map(({ name, status }) => ({ name, status })),
  };
}

type Generation = Parameters<AiClient['generate']>;
function observe() {
  const events: { event: string; data: unknown }[] = [];
  const listeners = (['chat_completion_prompt_ready', 'generate_after_data', 'chat_completion_settings_ready'] as const)
    .map(event => tavernEvents.on(event, (...[data]) => { events.push({ event, data: structuredClone(data) }); }, 'first'));
  const generations: { model: string; stage: string; messages: Generation[1]; modules: import('../../prompts/composer').ModuleRecord[] | undefined }[] = [];
  const probes: { beforeCall: number; method: string; path: string; status: number }[] = [];
  const calls: { generation: number; method?: string; path: string; body: string; status: number; reply: string }[] = [];
  const client = (transport: typeof fetch) => {
    let generation = -1;
    class TraceClient extends AiClient {
      override generate(...args: Generation) {
        const [snapshot, messages, options] = args;
        generation = generations.push({ model: snapshot.model, stage: snapshot.stage,
          messages: structuredClone(messages), modules: options?.inspection?.modules }) - 1;
        return super.generate(...args);
      }
    }
    return new TraceClient(async (url, init) => {
      if (init?.method === 'GET' && !init.body) {
        probes.push({ beforeCall: calls.length, method: init.method, path: new URL(String(url)).pathname, status: 200 });
        return Response.json({ data: [] });
      }
      if (typeof init?.body !== 'string') throw Error('Expected serialized HTTP body');
      const call = { generation, method: init.method, path: new URL(String(url)).pathname,
        body: init.body, status: 0, reply: '' };
      calls.push(call);
      const response = await transport(url, init);
      call.status = response.status;
      call.reply = await response.clone().text();
      return response;
    });
  };
  return { events, generations, probes, calls, client, stop: () => listeners.forEach(l => l.stop()) };
}

export async function capture(sample: LiteraryCase) {
  const { kind, mode, edition, protocol, name } = sample;
  const opened = await WorldbookLibrary.open();
  if (!opened.ok) throw Error(opened.code);
  const lib = opened.library;
  const { events, generations, probes, calls, client, stop } = observe();
  try {
    const input = talentPromptInput('story', mode, undefined, name.startsWith('layered-') ? 24 : name === 'hulu-depth' ? 4 : 1);
    input.settings = defaultSettings();
    const reply = replyCases.find(row => row.name === name);
    let player: { id: string; text: string }[] = [];
    let continuation: { partial: string } | undefined;
    if (name.startsWith(sample.preset + '_') || reply) {
      input.state.playMode = kind === 'adventure' ? { kind, cityWorldview: '虚构港城' } : { kind };
      input.draft = createTurnDraft(input.state.saveId, input.state.revision, 'wire', mode, input.userInput);
      input.worldview = await lib.worldview(edition);
    } else {
      const { applyContext } = await import('./literaryContexts');
      ({ player, continuation } = await applyContext(input, sample, lib));
    }
    const { config, vault } = talentAi(protocol);
    const [channel] = config.channels;
    clearGenerationRelayProbe(channel.id);
    channel.baseUrl = defaultUrls[protocol];
    channel.compatibility.cotMode = 'confirmation';
    if (channel.vertex) channel.vertex.projectId = 'test-project';
    vault.set(credentialId(channel), 'synthetic-literary-key');
    const view = input.worldview!;
    const books: { id: string; text: string }[] = await Promise.all(officialResources(edition).map(async id =>
      ({ id, text: view.officialOverrides?.[id] ?? await readPromptResource(id) })));
    books.push(...player);
    const result = reply ? await runReplyCase(reply, input, config, vault, client)
      : await runStageRequest(input, config, vault, { stream: input.settings.runtime.streamStory, continuation },
        client(async () => Response.json({}, { status: 401 }))).catch((error: { code?: string }) => {
          if (error.code !== 'authorization') throw error;
          return error.code;
        });
    if (!reply && (result !== 'authorization' || calls.length !== 1)) throw Error(`${name} × ${calls.length}`);
    return { sample, books, events, generations, probes, calls, result };
  } finally {
    stop();
    stageResponses.clear();
    requestInspections.clear();
    lib.close();
  }
}
