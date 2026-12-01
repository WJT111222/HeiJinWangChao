import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installAbortSignalPolyfills } from '../compat/abortSignal';

const methods = ['any', 'timeout'] as const;
const native = methods.map(key => Object.getOwnPropertyDescriptor(AbortSignal, key)!);

describe('AbortSignal polyfills', () => {
  beforeEach(() => {
    for (const key of methods) Reflect.deleteProperty(AbortSignal, key);
    installAbortSignalPolyfills();
  });

  afterEach(() => {
    methods.forEach((key, index) => Object.defineProperty(AbortSignal, key, native[index]));
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('takes the first already-aborted reason in input order without adding listeners', () => {
    const first = new AbortController(), second = new AbortController(), live = new AbortController();
    const listen = vi.spyOn(live.signal, 'addEventListener');
    second.abort(new Error('second'));
    first.abort('first');
    const combined = AbortSignal.any([live.signal, first.signal, second.signal]);
    expect(combined.aborted).toBe(true);
    expect(combined.reason).toBe('first');
    expect(listen).not.toHaveBeenCalled();
    expect(AbortSignal.any([]).aborted).toBe(false);
    expect(() => AbortSignal.any([first.signal, {} as AbortSignal])).toThrow(TypeError);
  });

  it('forwards the original reason once through nested signals and detaches every source', () => {
    const first = new AbortController(), second = new AbortController();
    const add = vi.spyOn(first.signal, 'addEventListener');
    const removeFirst = vi.spyOn(first.signal, 'removeEventListener');
    const removeSecond = vi.spyOn(second.signal, 'removeEventListener');
    const inner = AbortSignal.any([first.signal, first.signal, second.signal]);
    const outer = AbortSignal.any([inner]);
    const abort = vi.fn();
    outer.addEventListener('abort', abort);
    expect(add).toHaveBeenCalledTimes(1);
    first.signal.dispatchEvent(new Event('abort'));
    expect(outer.aborted).toBe(false);
    const reason = { from: 'second' };
    second.abort(reason);
    first.abort('later');
    expect(outer.reason).toBe(reason);
    expect(abort).toHaveBeenCalledTimes(1);
    expect(removeFirst).toHaveBeenCalledWith('abort', add.mock.calls[0][1]);
    expect(removeSecond).toHaveBeenCalledTimes(1);
  });

  it('times out asynchronously with TimeoutError and pauses while in the back-forward cache', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const page = new EventTarget();
    vi.stubGlobal('window', page);
    const timer = AbortSignal.timeout(10);
    await vi.advanceTimersByTimeAsync(3);
    page.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    await vi.advanceTimersByTimeAsync(50);
    expect(timer.aborted).toBe(false);
    page.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await vi.advanceTimersByTimeAsync(7);
    expect(timer.reason).toMatchObject({ name: 'TimeoutError' });
    const immediate = AbortSignal.timeout(0);
    expect(immediate.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(immediate.reason).toBeInstanceOf(DOMException);
    expect(() => AbortSignal.timeout(-1)).toThrow(TypeError);
  });

  it('does not override methods implemented by the browser', () => {
    methods.forEach((key, index) => Object.defineProperty(AbortSignal, key, native[index]));
    installAbortSignalPolyfills();
    expect(methods.map(key => Object.getOwnPropertyDescriptor(AbortSignal, key))).toEqual(native);
  });
});
