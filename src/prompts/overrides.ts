export const promptOverridesKey = 'heijin.prompt-overrides.v1';
const empty: Readonly<Record<string, string>> = Object.freeze({});
let previousRaw: string | null = null;
let previousOverrides = empty;

export function parsePromptScheme(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object' || !('overrides' in input) || !input.overrides ||
      typeof input.overrides !== 'object' || Array.isArray(input.overrides)) return {};
  return Object.fromEntries(Object.entries(input.overrides).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}

export function promptOverrides() {
  try {
    const raw = localStorage.getItem(promptOverridesKey);
    if (raw === previousRaw) return previousOverrides;
    const decoded = parsePromptScheme(raw ? JSON.parse(raw) : null);
    previousRaw = raw;
    previousOverrides = Object.freeze(decoded);
    return previousOverrides;
  } catch { return empty; }
}

export function subscribePromptOverrides(notify: () => void) {
  function storage(event: StorageEvent) { if (event.key === promptOverridesKey || event.key === null) notify(); }
  window.addEventListener(promptOverridesKey, notify);
  window.addEventListener('storage', storage);
  return () => {
    window.removeEventListener(promptOverridesKey, notify);
    window.removeEventListener('storage', storage);
  };
}

export function savePromptOverrides(next: Readonly<Record<string, string>>) {
  localStorage.setItem(promptOverridesKey, JSON.stringify({ overrides: next }));
  window.dispatchEvent(new Event(promptOverridesKey));
}

export function promptOverride(id: string, overrides = promptOverrides()) {
  return Object.hasOwn(overrides, id) ? overrides[id] : undefined;
}
