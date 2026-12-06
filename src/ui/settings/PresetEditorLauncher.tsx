import { isOracleId } from '../../presets/meowssiah/versions';
import { lazy, Suspense, useEffect, useState } from 'react';
import type { GameState } from '../../domain/state';
import { isPeinture } from '../../presets/peintureSettings';
import huluhulu from '../../presets/huluhulu/manifest.json';
import { builtInPresets, captureStoryPreset } from '../../presets/library';
const Editor = lazy(() => import('./PeintureSettings'));
const OracleConsole = lazy(() => import('./meowssiah/OracleConsole'));
const HuluSettings = lazy(() => import('./HuluSettings'));
export function PresetEditorLauncher({ state }: { state?: GameState }) {
  const [definition, setDefinition] = useState<(typeof builtInPresets)[number]>();
  const [clock, setClock] = useState(false);
  useEffect(() => {
    const show = (event: Event) => {
      let selected;
      try { selected = captureStoryPreset(); } catch { return; }
      const target = builtInPresets.find(preset => preset.id === selected?.definition.id);
      if (target && (isPeinture(target.id) || isOracleId(target.id) || target.id === huluhulu.id)) { setClock(event.type === 'heijin:open-preset-clock'); setDefinition(target); }
    };
    window.addEventListener('heijin:open-preset-settings', show);
    window.addEventListener('heijin:open-preset-clock', show);
    return () => {
      window.removeEventListener('heijin:open-preset-settings', show);
      window.removeEventListener('heijin:open-preset-clock', show);
    };
  }, []);
  return definition ? (
    <Suspense fallback={null}>
      {isOracleId(definition.id) ? <OracleConsole key={definition.id + state?.saveId} definition={definition} saveId={state?.saveId} close={() => setDefinition(undefined)}/>
        : definition.id === huluhulu.id ? <HuluSettings definition={definition} close={() => setDefinition(undefined)} />
          : <Editor definition={definition} state={state} showClock={clock} close={() => setDefinition(undefined)} />}
    </Suspense>
  ) : null;
}
