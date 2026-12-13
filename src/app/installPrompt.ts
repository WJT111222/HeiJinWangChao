// Chromium may offer installation before the lazy game screen or its menu opens.
type InstallPrompt = Event & { prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }> };
let prompt: InstallPrompt | undefined;
let installed = false;
const listeners = new Set<() => void>();

export function captureInstallPrompt() {
  window.addEventListener('beforeinstallprompt', event => {
    if (typeof Reflect.get(event, 'prompt') !== 'function') return;
    if (window.matchMedia('(max-width: 900px)').matches) event.preventDefault();
    prompt = event as InstallPrompt;
    listeners.forEach(listener => listener());
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    prompt = undefined;
    listeners.forEach(listener => listener());
  });
}

export function subscribeInstall(listener: () => void) {
  const standalone = window.matchMedia('(display-mode: standalone)');
  listeners.add(listener);
  standalone.addEventListener('change', listener);
  return () => {
    listeners.delete(listener);
    standalone.removeEventListener('change', listener);
  };
}

export function installState() {
  if (window.matchMedia('(display-mode: standalone)').matches || Reflect.get(navigator, 'standalone')) return 'standalone';
  if (installed) return 'installed';
  return prompt ? 'available' : 'manual';
}

export async function requestInstall() {
  const current = prompt;
  if (!current) return;
  prompt = undefined;
  listeners.forEach(listener => listener());
  await current.prompt();
}
