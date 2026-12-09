import type { Protocol } from './configuration';
import { isDiagnosticEventStream } from './diagnosticSource';
import { responseDiagnosticFields } from './responseContent';
import { readSse } from './sse';

export interface ResponseBodyObservation {
  wireBody?: string;
  wireBytes?: number;
  wireState: 'reading' | 'complete' | 'partial' | 'limited' | 'unavailable';
}

async function safeObservedBody(source: string, response: Response, protocol: Protocol, signal: AbortSignal,
  secrets: readonly string[]) {
  const project = (value: unknown, streaming: boolean, error: boolean) => {
    const fields = responseDiagnosticFields(value, protocol, streaming, error, secrets);
    return Object.values(fields).some(value => value !== undefined) ? fields : undefined;
  };
  try {
    const fields = project(JSON.parse(source), false, !response.ok);
    return fields && JSON.stringify(fields);
  } catch { /* A gateway can mislabel an event stream. */ }
  if (!isDiagnosticEventStream(source) && !response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) return;
  const frames = [];
  for await (const { event, data } of readSse(new Blob([source]).stream(), signal)) {
    try {
      const fields = project(JSON.parse(data), true, event === 'error');
      if (fields) frames.push(fields);
    } catch { /* An unrecognized frame can still supply byte counts. */ }
  }
  return frames.length ? JSON.stringify(frames) : undefined;
}

/** Observe the body exposed by fetch, including failed HTTP responses, without delaying delivery. */
export async function observeResponseBody(response: Response, signal: AbortSignal,
  observe: (value: ResponseBodyObservation) => void, timeoutSeconds: number, protocol: Protocol = 'openai',
  secrets: readonly string[] = [],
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
  } catch { /* Keep transport evidence even when the body is incomplete. */ }
  finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    reader?.releaseLock();
  }
  if (wireState !== 'complete' && wireState !== 'limited' && wireBytes > 0) wireState = 'partial';
  const safe = wireState === 'complete'
    ? await safeObservedBody(wireBody + decoder.decode(), response, protocol, signal, secrets).catch(() => undefined) : undefined;
  observe({ wireState, wireBody: safe, wireBytes });
}
