import { controls, outputKey } from '../peintureSettings';
import type { PackageOverride } from '../package';

export const shieldKey = 'wave_gemini_shield_config_v35';
export type ShieldMode = 'deep' | 'standard' | 'off';
export function shieldMode(edits: PackageOverride): ShieldMode {
  const value = edits.scriptVariables?.[controls.mainScript]?.[shieldKey];
  const mode = value && typeof value === 'object' && !Array.isArray(value) ? value.mode : undefined;
  return mode === 'standard' || mode === 'off' ? mode : 'deep';
}
export function editShieldMode(edits: PackageOverride, mode: ShieldMode) {
  const next = structuredClone(edits);
  ((next.scriptVariables ??= {})[controls.mainScript] ??= {})[shieldKey] = { enabled: mode !== 'off', mode };
  return next;
}
export function wave1203WritingVariables(id: string, variables: Record<string, unknown>) {
  if (id !== controls.mainScript) return null;
  const output = variables[outputKey];
  const prefs = output && typeof output === 'object' && !Array.isArray(output) ? output as Record<string, unknown> : {};
  const shield = variables[shieldKey];
  const state = shield && typeof shield === 'object' && !Array.isArray(shield) ? shield as Record<string, unknown> : {};
  return {
    [outputKey]: { mode: ['auto','native','text','off'].includes(String(prefs.mode)) ? prefs.mode : 'auto', unescape: prefs.unescape === true },
    [shieldKey]: { mode: state.mode === 'standard' || state.mode === 'off' ? state.mode : 'deep', enabled: state.enabled !== false },
  };
}
