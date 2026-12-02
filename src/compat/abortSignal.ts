// Keep the controller alive while its signal is in use. Input listeners and timers
// hold only weak references, so an abandoned composite can be collected before abort.
const controllers = new WeakMap<AbortSignal, AbortController>();
const cleanupOnCollection = typeof FinalizationRegistry === 'function' ? new FinalizationRegistry<() => void>(cleanup => cleanup()) : undefined;

function follow(sources: AbortSignal[], target: WeakRef<AbortController>) {
  function cleanup() {
    for (const signal of sources) signal.removeEventListener('abort', onAbort);
  }
  function onAbort(event: Event) {
    const source = event.currentTarget as AbortSignal;
    if (!source.aborted) return;
    cleanup();
    cleanupOnCollection!.unregister(target);
    target.deref()?.abort(source.reason);
  }
  for (const signal of sources) signal.addEventListener('abort', onAbort);
  return cleanup;
}

function any(signals: Iterable<AbortSignal>): AbortSignal {
  const sources = [...new Set([...signals])];
  const aborted = Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'aborted')!.get!;
  // Check the complete sequence before using its first aborted signal.
  const ready = sources.filter(signal => Reflect.apply(aborted, signal, []));
  const controller = new AbortController();
  if (ready.length) {
    controller.abort(ready[0].reason);
  } else if (sources.length) {
    const target = new WeakRef(controller);
    controllers.set(controller.signal, controller);
    cleanupOnCollection!.register(controller.signal, follow(sources, target), target);
  }
  return controller.signal;
}

function scheduleTimeout(milliseconds: number, target: WeakRef<AbortController>) {
  const page = typeof window === 'undefined' ? undefined : window;
  let remaining = milliseconds;
  let started = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cleanup() {
    clearTimeout(timer);
    page?.removeEventListener('pagehide', pause);
    page?.removeEventListener('pageshow', resume);
  }
  function elapsed() {
    remaining -= performance.now() - started;
  }
  function pause(event: PageTransitionEvent) {
    if (!event.persisted || timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    elapsed();
  }
  function resume(event: PageTransitionEvent) {
    if (event.persisted && timer === undefined) schedule();
  }
  function schedule() {
    started = performance.now();
    timer = setTimeout(() => {
      elapsed();
      if (remaining > 0) { schedule(); return; }
      cleanup();
      cleanupOnCollection!.unregister(target);
      target.deref()?.abort(new DOMException('The operation timed out.', 'TimeoutError'));
    }, Math.min(0x7fff_ffff, Math.max(0, Math.ceil(remaining))));
  }
  page?.addEventListener('pagehide', pause);
  page?.addEventListener('pageshow', resume);
  schedule();
  return cleanup;
}

function timeout(milliseconds: number): AbortSignal {
  const delay = Math.trunc(+milliseconds);
  if (!Number.isFinite(delay) || delay < 0 || delay >= 2 ** 64)
    throw new TypeError('Timeout must be an unsigned long long.');
  const controller = new AbortController();
  const target = new WeakRef(controller);
  controllers.set(controller.signal, controller);
  cleanupOnCollection!.register(controller.signal, scheduleTimeout(delay, target), target);
  return controller.signal;
}

export function installAbortSignalPolyfills() {
  if (typeof AbortSignal.any !== 'function')
    Object.defineProperty(AbortSignal, 'any', { value: any, configurable: true, writable: true });
  if (typeof AbortSignal.timeout !== 'function')
    Object.defineProperty(AbortSignal, 'timeout', { value: timeout, configurable: true, writable: true });
}
