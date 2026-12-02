export interface ResponseBodyObservation {
  wireBody?: string;
  wireBytes?: number;
  wireState: 'reading' | 'complete' | 'partial' | 'limited' | 'unavailable';
}

/** Observe the body exposed by fetch, including failed HTTP responses, without delaying delivery. */
export async function observeResponseBody(response: Response, signal: AbortSignal,
  observe: (value: ResponseBodyObservation) => void, timeoutSeconds: number,
) {
  const limit = 256_000;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wireBody = '', wireBytes = 0, interrupted = false;
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  const stop = () => {
    interrupted = true;
    void reader?.cancel().catch(() => {});
  };
  let wireState: ResponseBodyObservation['wireState'] = 'unavailable';
  try {
    reader = response.clone().body?.getReader();
    if (!reader) {
      observe({ wireState: 'complete', wireBytes: 0 });
      return;
    }
    observe({ wireState: 'reading' });
    signal.addEventListener('abort', stop, { once: true });
    // A body from an HTTP error can outlive the request promise. Bound that diagnostic read too.
    timer = setTimeout(stop, timeoutSeconds * 1000);
    if (signal.aborted) stop();
    while (!interrupted) {
      const { done, value } = await reader.read();
      if (done) {
        if (!interrupted) wireState = 'complete';
        break;
      }
      const remaining = limit - wireBytes;
      wireBytes += value.byteLength;
      wireBody += decoder.decode(value.subarray(0, remaining), { stream: true });
      if (wireBytes > limit) {
        wireState = 'limited';
        stop();
      }
    }
  } catch {
    // A transport read error may still leave a useful prefix.
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    reader?.releaseLock();
  }
  if (wireState !== 'complete' && wireState !== 'limited' && wireBytes > 0) wireState = 'partial';
  if (wireState === 'complete') wireBody += decoder.decode();
  observe({ wireState, wireBody, wireBytes });
}
