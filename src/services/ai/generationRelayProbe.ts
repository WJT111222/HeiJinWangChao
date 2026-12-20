import { modelListCandidates } from './modelListing';
import { authHeaders } from './protocols';
import type { ResponseDiagnostics } from './responseContent';
import type { RequestSnapshot } from './snapshot';

const probeTimeoutMs = 8000;
type ProbeOutcome = Exclude<ResponseDiagnostics['relayProbe'], 'cached' | undefined>;
interface Probe {
  baseUrl: string;
  controller: AbortController;
  result: Promise<ProbeOutcome | undefined>;
  outcome?: ProbeOutcome;
  waiters: number;
}

const gameProbes = new Map<string, Probe>();
const assistantProbes = new Map<string, Probe>();

export function clearGenerationRelayProbe(channelId: string) {
  gameProbes.delete(channelId);
  assistantProbes.delete(channelId);
}

export function observeGenerationRelayAddress({ id, baseUrl }: RequestSnapshot['channel'], assistant = false) {
  const probes = assistant ? assistantProbes : gameProbes;
  const previous = probes.get(id);
  if (previous && previous.baseUrl !== baseUrl) probes.delete(id);
}

async function checkModelList(send: typeof fetch, snapshot: RequestSnapshot, controller: AbortController) {
  const { signal } = controller;
  let timedOut!: () => void;
  const aborted = new Promise<'timeout'>(resolve => {
    timedOut = () => resolve('timeout');
    signal.addEventListener('abort', timedOut, { once: true });
  });
  const timer = setTimeout(() => controller.abort(), probeTimeoutMs);
  async function request(): Promise<ProbeOutcome | undefined> {
    const [url] = modelListCandidates(snapshot);
    if (!url) return;
    try {
      const response = await send(url, {
        method: 'GET',
        headers: authHeaders(snapshot),
        signal,
        credentials: 'omit',
        redirect: 'manual',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      });
      void response.body?.cancel().catch(() => {});
      return 'reachable';
    } catch (error) {
      if (signal.aborted || (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name)))
        return 'timeout';
      // A Fetch TypeError can have several causes. This only selects the transport before generation.
      if (error instanceof TypeError) return 'cors_blocked';
    }
  }
  try {
    return await Promise.race([request(), aborted]);
  } finally {
    signal.removeEventListener('abort', timedOut);
    clearTimeout(timer);
  }
}

export async function probeGenerationRelay(send: typeof fetch, snapshot: RequestSnapshot, signal: AbortSignal) {
  signal.throwIfAborted();
  const { id, baseUrl } = snapshot.channel;
  const assistant = snapshot.stage === 'assistant';
  const probes = assistant ? assistantProbes : gameProbes;
  observeGenerationRelayAddress(snapshot.channel, assistant);
  let probe = probes.get(id);
  const cached = probe?.outcome !== undefined;
  if (!probe) {
    const controller = new AbortController();
    const started: Probe = { baseUrl, controller, result: checkModelList(send, snapshot, controller), waiters: 0 };
    started.result = started.result.then(outcome => {
      started.outcome = outcome;
      if (outcome === undefined && probes.get(id) === started) probes.delete(id);
      return outcome;
    });
    probes.set(id, started);
    probe = started;
  }
  let cancel!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
  });
  probe.waiters++;
  try {
    const outcome = await Promise.race([probe.result, aborted]);
    signal.throwIfAborted();
    return { route: outcome === 'cors_blocked' ? 'relay' as const : 'direct' as const, diagnostic: cached ? 'cached' as const : outcome };
  } finally {
    signal.removeEventListener('abort', cancel);
    probe.waiters--;
    if (!probe.waiters && probe.outcome === undefined) {
      if (probes.get(id) === probe) probes.delete(id);
      probe.controller.abort();
    }
  }
}
