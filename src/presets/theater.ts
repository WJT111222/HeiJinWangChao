import { xiajinStreamTags } from './xiajinLiangyuan/streaming';
import { xiajinId } from './xiajinLiangyuan/config';
import { xiajinPartial } from './xiajinLiangyuan/response';
import type { TheaterRecord } from '../domain/theater/record';
import type { AiClient, AiResponse, RequestOptions } from '../services/ai/client';
import { AiError } from '../services/ai/errors';
import type { AiMessage } from '../services/ai/protocols';
import type { RequestSnapshot } from '../services/ai/snapshot';
import { builtInPresets, resolveStoryPreset } from './library';
import { readPresetSettings } from './settings';
import { assemblePreset } from './messages';
import { isOracleId } from './meowssiah/versions';
import { commentEntry } from './meowssiah/config';
import { oracle219Id } from './meowssiah219/definition';
import { isPeinture } from './peintureSettings';
import { nativeOutputTool } from './nativeDelivery';
import { corridorTool } from './corridor/config';
import { isCorridor } from './corridor/versions';
import type { TheaterWindow } from './theaterHost';

/** Resolve “follow” once. A work owns its preference copy, never the global selection or a live editor. */
export function captureTheaterPreset(choice = 'native') {
  if (choice === 'native') return;
  const settings = readPresetSettings();
  const id = choice === 'follow' ? settings.enabled && settings.selected : choice;
  if (!id) return;
  const definition = builtInPresets.find(p => p.id === id);
  if (!definition) throw new AiError('configuration');
  const overrides = settings.packages[id];
  return { id, version: definition.version, ...(overrides && { overrides }) };
}

// Literary envelopes are optional here. Only project the novel, without routing
// the reply through the game's Story parser, memory or command handlers.
export function theaterProse(text: string) {
  // Remove planning first: a plan can quote the literal body tags.
  const prose = text.replace(/<(thinking|think|think_nya|report_nya|wave_plan|draft|短期记忆|变量规划|行动选项|wave_summary|wave_options|scene_time|scene_status)\s*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '');
  // A literal tag quoted in otherwise unwrapped prose is not its envelope.
  const bodies = [...prose.matchAll(/<(正文|game|now_plot|content)\s*>([\s\S]*?)(?:<\/\1\s*>|$)/gi)];
  if (!bodies.length || prose.slice(0, bodies[0].index).trim()) return prose;
  return bodies.map(match => match[2]).join('\n');
}

// Only for interrupted literary output. Keep the novel before a game command,
// never a serialized delivery object or a half-written envelope tag.
export function partialTheaterProse(text: string) {
  const visible = text.replace(/<(think|thinking|think_nya|wave_plan|draft)\s[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '');
  const prose = theaterProse(visible);
  const boundary = /[<＜]\s*(?:说明|命令|世界命令|工具调用|tool_call)(?=[\s>＞]|$)|(?:```(?:json)?\s*)?(?:\[\s*)?\{\s*"/iu;
  return prose.split(boundary, 1)[0].replace(/<\/?[\w\p{Script=Han}]*$/u, '');
}

async function isolatedScripts(signal: AbortSignal, generate: (run: TheaterWindow['runTheaterScripts']) => Promise<AiResponse>,
  onInterrupted: () => void) {
  signal.throwIfAborted();
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.title = '小剧场独立文学预设';
  frame.src = '/theater-host.html';
  let cancel: () => void;
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => reject(new AiError('cancelled'));
    signal.addEventListener('abort', cancel, { once: true });
  });
  const loaded = new Promise<void>(resolve => frame.addEventListener('load', () => resolve(), { once: true }));
  document.body.append(frame);
  try {
    await Promise.race([loaded, aborted]);
    const run = (frame.contentWindow as TheaterWindow).runTheaterScripts;
    if (!run) throw new AiError('configuration', undefined, { fieldPath: 'tavern.initialization' });
    return await Promise.race([generate(run), aborted]);
  } catch (error) {
    // pagehide disposes the preset's inverse substitutions along with the frame.
    if (signal.aborted || (error instanceof AiError && ['cancelled', 'stream_interrupted', 'timeout', 'output_limit'].includes(error.code)))
      onInterrupted();
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel!);
    frame.remove();
  }
}

export async function generateTheaterLiterature(client: AiClient, snapshot: RequestSnapshot, record: TheaterRecord,
  messages: AiMessage[], options: RequestOptions): Promise<AiResponse> {
  const saved = record.config.preset;
  if (!saved) return client.generate(snapshot, messages, options);
  const { id, overrides } = saved;
  const definition = builtInPresets.find(p => p.id === id);
  if (!definition) throw new AiError('configuration');
  const preset = await resolveStoryPreset({ definition, overrides });
  const signal = options.signal ?? new AbortController().signal;
  const author = record.background.protagonist;
  const { messages: assembled } = assemblePreset(preset, {
    user: author, char: '小说人物', history: messages, markers: {},
  }, undefined, overrides);
  const delivery = '只按本篇创作单交付小说正文，题材、人物、视角、目标字数及续写要求以创作单为准。'
    + '预设中的游戏与世界设定仅供取材，本篇不进行游戏结算。使用交付工具时仅在正文字段写小说，无需另行索取资料。';
  // Without a mainline chat floor, 2.1.9 would put its default game action in
  // context.user_input. Supply only the instruction here, not a second copy of the task.
  assembled.push({ role: 'user', content: id === oracle219Id ? '<<<|catgodml|setLastMessage:' + delivery + '>>>' : delivery });
  // A tool preview can replace earlier text. Keep the interrupted plain-text
  // reader separate from both the preview and the final onDelta delivery.
  let toolPreview = false;
  let reader = id === xiajinId ? xiajinStreamTags.reader?.() : undefined;
  function preview(delta: string, replace?: boolean) {
    if (reader && replace) reader = xiajinStreamTags.reader?.();
    if (reader) options.onLiteraryPreview?.(reader.push(delta), true);
    else options.onLiteraryPreview?.(delta, replace);
  }
  const base: RequestOptions = { ...options, presetSampling: preset.sampling, singleTransport: true, recordInspection: false,
    onLiteraryPreview(delta, replace) { toolPreview = true; preview(delta, replace); },
    onDelta(delta) { if (!toolPreview) preview(delta); },
  };
  let readRestored: (() => string) | undefined;
  const response = isOracleId(id)
    ? await client.generate(snapshot, assembled, { ...base, oracleStory: true,
      oracleEdition: id === oracle219Id ? '2.1.9-3' : undefined,
      oracleComment: preset.entries.some(e => e.identifier === commentEntry && e.enabled) })
    : await isolatedScripts(signal, run => run({
      preset, overrides, messages: assembled, protocol: snapshot.channel.protocol,
      chat: { id: record.id, author, task: record.theme },
    }, signal, (outbound, theaterHost, restore) => client.generate(snapshot, outbound, {
      ...base, theaterHost,
      onTheaterPlain: read => {
        readRestored = () => {
          const text = read();
          return text && restore(text);
        };
      },
      tavernType: 'normal',
      storyDeliveryTool: isCorridor(id) ? corridorTool : isPeinture(id) ? nativeOutputTool : undefined,
    })), () => {
      const partial = readRestored?.();
      if (partial) options.onTheaterPlain?.(() => id === xiajinId ? xiajinPartial(partial) : partial);
    });
  const text = theaterProse(id === xiajinId ? xiajinPartial(response.text) : response.text);
  if (text && !signal.aborted) options.onDelta?.(text);
  return { ...response, text };
}
