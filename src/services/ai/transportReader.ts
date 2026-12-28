import { AiError } from './errors';

/** One response body, one pending read. The consumer owns framing and decides when to stop. */
export function openTransportReader(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;

  return {
    // Return the original read promise without an extra await. An already expired
    // deadline must not start another read or delay the caller's abort check.
    read(deadline?: number) {
      if (deadline === undefined) return reader.read();
      const remaining = deadline - performance.now();
      if (remaining > 0) return Promise.race([reader.read(), new Promise<undefined>(resolve => {
        timer = setTimeout(() => resolve(undefined), remaining);
      })]);
    },
    clearDeadline() {
      clearTimeout(timer);
      timer = undefined;
    },
    decode(chunk: ReadableStreamReadResult<Uint8Array>, utf8?: string) {
      try { return chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true }); }
      catch { throw new AiError('stream_interrupted', undefined, utf8 ? { fieldPath: utf8 } : undefined); }
    },
    // Only flush at the final deadline, when no more bytes will be consumed.
    hasPartialCharacter() {
      try { decoder.decode(); return false; } catch { return true; }
    },
    release() {
      signal.removeEventListener('abort', cancel);
      // A wrapper's cancel promise can wait for a sibling stream indefinitely.
      cancel();
      reader.releaseLock();
    },
  };
}
