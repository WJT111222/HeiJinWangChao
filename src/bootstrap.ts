import { captureInstallPrompt } from './app/installPrompt';
import { installAbortSignalPolyfills } from './compat/abortSignal';

const supportsGame = typeof AbortSignal === 'function' &&
  typeof AbortController === 'function' && 'reason' in AbortSignal.prototype &&
  typeof WeakRef === 'function' && typeof FinalizationRegistry === 'function' &&
  typeof structuredClone === 'function' && 'indexedDB' in globalThis &&
  typeof fetch === 'function' && typeof ReadableStream === 'function' &&
  typeof TextDecoder === 'function' && typeof Promise.any === 'function' &&
  (!globalThis.isSecureContext || (typeof navigator.locks?.request === 'function' &&
    typeof globalThis.crypto?.randomUUID === 'function' && typeof globalThis.crypto?.subtle?.digest === 'function'));

if (supportsGame) {
  captureInstallPrompt();
  installAbortSignalPolyfills();
  void import('./main');
} else {
  const root = document.getElementById('root')!;
  root.textContent = root.dataset.browserUpgrade!;
  root.setAttribute('role', 'alert');
}
