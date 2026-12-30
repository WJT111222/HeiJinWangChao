import type { AiMessage } from '../../services/ai/protocols';
import { setHistoryTransform } from '../history';
import { setPresetResponseTransform } from '../tavern/responsePostprocess';
import { currentStoryContext } from '../tavern/hostState';
import { wave1203ResponseText } from './response';
import { waveExecutionSource } from './compat';
import { waveFormatIds } from './versions';

type ContinuityRealm = Window & { wave1203History?: (messages: AiMessage[], parallel: boolean) => AiMessage[] };

export const waveHostAdapters = waveFormatIds.map(id => ({
  id,
  executionSource: waveExecutionSource,
  context: () => ({}),
  install() {},
  ready(realm: Window) {
    const transform = (realm as ContinuityRealm).wave1203History;
    if (transform) setHistoryTransform(id, (messages, preset) => transform(messages,
      preset.entries.some(entry => entry.identifier === 'wave-extra-parallel' && entry.enabled)));
    setPresetResponseTransform(id, text => wave1203ResponseText(text, currentStoryContext()?.settings.prompts.actionOptions ?? false));
  },
  dispose() { setHistoryTransform(id); setPresetResponseTransform(id); },
}));
