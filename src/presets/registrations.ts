import { oracleDefinition } from './meowssiah/definition';
import { oracle219Definition } from './meowssiah219/definition';
import { peintureWritingVariables } from './peintureSettings';
import peinture1124 from './resources/peinture-1124-manifest.json';
import peinture from './resources/peinture-manifest.json';
import huluhulu from './huluhulu/manifest.json';
import huluhulu125 from './huluhulu/manifest-125.json';
import { adaptHuluPreset } from './huluhulu/compat';
import peinture1203 from './resources/peinture-1203-manifest.json';
import peinture1228 from './resources/peinture-1228-manifest.json';
import { adaptWave1203Preset } from './wave1203/compat';
import { wave1203WritingVariables } from './wave1203/settings';
import corridor from './corridor/manifest.json';
import corridor091 from './corridor/manifest-091-3.json';
import { adaptCorridorPreset } from './corridor/compat';
import { corridorPreferences, corridorScript } from './corridor/config';
import xiajin from './xiajinLiangyuan/manifest.json';
import type { PresetDefinition } from './package';

export interface PresetRegistration<T extends PresetDefinition = PresetDefinition & { title: string; author: string }> {
  definition: T;
  read: () => Promise<string>;
  // Only dedicated consoles opt in. All registrations include the shared entry editor.
  console?: 'wave' | 'oracle' | 'hulu' | 'corridor' | 'xiajin';
  // Return null for UI-only scripts. Other presets can consume their full settings by default.
  scriptInputs?: (id: string, variables: Record<string, unknown>) => unknown;
  readsPresetVariables?: boolean;
}

export const registrations: PresetRegistration[] = [
  { definition: peinture, console: 'wave', scriptInputs: peintureWritingVariables, readsPresetVariables: false,
    read: async () => (await import('./resources/peinture-1118.json?raw')).default },
  { definition: peinture1124, console: 'wave', scriptInputs: peintureWritingVariables, readsPresetVariables: false,
    read: async () => (await import('./resources/peinture-1124.json?raw')).default },
  { definition: peinture1203, console: 'wave', scriptInputs: wave1203WritingVariables, readsPresetVariables: false,
    read: async () => adaptWave1203Preset((await import('./resources/peinture-1203.json?raw')).default) },
  { definition: peinture1228, console: 'wave', scriptInputs: wave1203WritingVariables, readsPresetVariables: false,
    read: async () => adaptWave1203Preset((await import('./resources/peinture-1228.json?raw')).default) },
  { definition: oracleDefinition, console: 'oracle', readsPresetVariables: false,
    read: async () => (await import('./meowssiah/literature.json?raw')).default },
  { definition: oracle219Definition, console: 'oracle', readsPresetVariables: false,
    read: async () => (await import('./meowssiah219/literature.json?raw')).default },
  { definition: huluhulu, console: 'hulu',
    read: async () => adaptHuluPreset((await import('./huluhulu/v1.2.0.json?raw')).default) },
  { definition: huluhulu125, console: 'hulu',
    read: async () => adaptHuluPreset((await import('./huluhulu/v1.2.5.json?raw')).default, huluhulu125.id) },
  { definition: corridor, console: 'corridor', readsPresetVariables: false,
    scriptInputs: (id, variables) => id === corridorScript ? corridorPreferences(variables) : null,
    read: async () => adaptCorridorPreset((await import('./corridor/v0.86-2.json?raw')).default, corridor.id) },
  { definition: corridor091, console: 'corridor', readsPresetVariables: false,
    scriptInputs: (id, variables) => id === corridorScript ? corridorPreferences(variables, corridor091.version) : null,
    read: async () => adaptCorridorPreset((await import('./corridor/v0.91_3.json?raw')).default, corridor091.id) },
  { definition: xiajin, console: 'xiajin', readsPresetVariables: false,
    read: async () => (await import('./xiajinLiangyuan/v4.1-beta.json?raw')).default },
];
