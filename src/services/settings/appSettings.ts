import { mergeSettingsChanges, SettingsSchema, settingsKey, type Settings } from '../../ui/settings/model';
import { readDocument, writeDocument } from '../local/documents';

function readSettings() {
  return readDocument(localStorage, settingsKey, SettingsSchema);
}

// Only startup falls back to defaults on read failure. Never overwrite the original document.
export function loadAppSettings(defaults: Settings) {
  try {
    return { settings: readSettings() ?? defaults };
  } catch {
    return { settings: defaults, warning: '本地设置无法读取，当前使用默认偏好；原数据未被覆盖。' };
  }
}

type Publish = (settings: Settings) => void;

export function subscribeAppSettings(publish: Publish) {
  function syncSettings(event: StorageEvent) {
    if (event.storageArea !== localStorage || event.key !== settingsKey) return;
    try {
      const next = readSettings();
      if (next) publish(next);
    } catch { /* Keep the current preferences if another tab's document cannot be read. */ }
  }
  window.addEventListener('storage', syncSettings);
  return () => window.removeEventListener('storage', syncSettings);
}

/** Bind the current render, keeping the editor's older base separate from the fallback on a missing key. */
export function appSettingsActions(settings: Settings, publish: Publish) {
  function saveSettings(next: Settings, base = settings) {
    const latest = readSettings() ?? settings;
    const merged = mergeSettingsChanges(base, next, latest);
    // Callers handle synchronous failures. Publish the merge, not the normalized storage copy.
    writeDocument(localStorage, settingsKey, SettingsSchema, merged);
    publish(merged);
    return merged;
  }

  function savePlayerInstructions(value: string, original: string) {
    const base = { ...settings, prompts: { ...settings.prompts, playerInstructions: original } };
    saveSettings({ ...base, prompts: { ...base.prompts, playerInstructions: value } }, base);
  }

  return { saveSettings, savePlayerInstructions };
}
