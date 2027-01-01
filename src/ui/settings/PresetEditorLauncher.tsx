import { lazy, Suspense, useEffect, useState } from 'react';
import type { GameState } from '../../domain/state';
import { corridorOpenEvent } from '../../presets/corridor/config';
import { builtInPresets, captureStoryPreset, presetConsole } from '../../presets/library';

const PeintureSettings = lazy(() => import('./PeintureSettings'));
const OracleConsole = lazy(() => import('./meowssiah/OracleConsole'));
const LiteraryPresetEditor = lazy(() => import('./LiteraryPresetEditor'));
const XiajinSettings = lazy(() => import('./XiajinSettings'));
const CorridorSettings = lazy(() => import('./CorridorSettings'));

export function PresetEditorLauncher({ state }: { state?: GameState }) {
  const [editor, setEditor] = useState<{ definition: (typeof builtInPresets)[number]; event: string }>();
  const [corridorPanel, setCorridorPanel] = useState(0);
  useEffect(() => {
    const show = (event: Event) => {
      let selected;
      try { selected = captureStoryPreset(); } catch { return; }
      const definition = builtInPresets.find(preset => preset.id === selected?.definition.id);
      if (!definition) return;
      if (event.type === corridorOpenEvent && (presetConsole(definition.id) !== 'corridor'
        || !(event instanceof CustomEvent) || event.detail !== definition.id)) return;
      setCorridorPanel(count => event.type === corridorOpenEvent ? count + 1 : 0);
      setEditor({ definition, event: event.type });
    };
    const events = ['heijin:open-preset-settings', 'heijin:open-preset-entries', 'heijin:open-preset-clock', corridorOpenEvent];
    for (const name of events) window.addEventListener(name, show);
    return () => { for (const name of events) window.removeEventListener(name, show); };
  }, []);
  if (!editor) return null;
  const { definition, event } = editor;
  const props = { definition, showEntries: event === 'heijin:open-preset-entries', close: () => setEditor(undefined) };
  function panel() {
    switch (presetConsole(definition.id)) {
      case 'wave': return <PeintureSettings {...props} state={state} showClock={event === 'heijin:open-preset-clock'}/>;
      case 'oracle': return <OracleConsole {...props} key={definition.id + state?.saveId} saveId={state?.saveId}/>;
      case 'corridor': return <CorridorSettings {...props} openControls={corridorPanel}/>;
      case 'xiajin': return <XiajinSettings {...props} key={definition.id}/>;
      case 'hulu': return <LiteraryPresetEditor {...props} key={definition.id} grouped eyebrow="HULUHULU" subtitle={definition.title.replace('呼噜呼噜', '内置正文预设')}/>;
      default: return <LiteraryPresetEditor {...props}/>;
    }
  }
  return <Suspense fallback={null}>{panel()}</Suspense>;
}
