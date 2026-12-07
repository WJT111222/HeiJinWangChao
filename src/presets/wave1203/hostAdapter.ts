import type { AiMessage } from '../../services/ai/protocols';
import { setHistoryTransform } from '../history';
import { setPresetResponseTransform } from '../tavern/responsePostprocess';
import { currentStoryContext } from '../tavern/hostState';
import { wave1203ResponseText } from './response';
import manifest from '../resources/peinture-1203-manifest.json';

type ContinuityRealm = Window & { wave1203History?: (messages: AiMessage[], parallel: boolean) => AiMessage[] };

export const wave1203HostAdapter = {
  id: manifest.id,
  context: () => ({}),
  install() {},
  ready(realm: Window) {
    const transform = (realm as ContinuityRealm).wave1203History;
    if (transform) setHistoryTransform(manifest.id, (messages, preset) => transform(messages,
      preset.entries.some(entry => entry.identifier === 'wave-extra-parallel' && entry.enabled)));
    setPresetResponseTransform(manifest.id, text => wave1203ResponseText(text, currentStoryContext()?.settings.prompts.actionOptions ?? false));
  },
  dispose() { setHistoryTransform(manifest.id); setPresetResponseTransform(manifest.id); },
};
