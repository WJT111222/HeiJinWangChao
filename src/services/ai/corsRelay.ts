import { classifyAiAddress, isDirectOnlyAiAddress } from './address';
import { isOpenAiCompatible, type Channel } from './configuration';
import { AiError, postDeliveryUnknown, setGenerationFailureAdvice } from './errors';
import { relayTarget } from './relayTarget';

const key = 'heijin.ai.corsRelay';
export function relayMode(): 'auto' | 'off' {
  try {
    return localStorage.getItem(key) === 'off' ? 'off' : 'auto';
  } catch {
    return 'off';
  }
}
export function setRelayMode(mode: 'auto' | 'off') {
  localStorage.setItem(key, mode);
}

function networkFailure(error: unknown) {
  if (
    !(error instanceof Error) ||
    ('status' in error && error.status) ||
    ('statusCode' in error && error.statusCode)
  )
    return false;
  return (
    ['TypeError', 'NetworkError'].includes(error.name) &&
    /failed to fetch|networkerror|network error|load failed|fetch failed/i.test(error.message)
  );
}

export type ContinuationRoute = 'direct' | 'relay';
// Capture the preference for this operation, before the first transport.
export function relayAttempt(
  { protocol, baseUrl }: Pick<Channel, 'protocol' | 'baseUrl'>,
  route: ContinuationRoute = 'direct',
  directOnly = false,
) {
  const directHttp = isDirectOnlyAiAddress(classifyAiAddress(baseUrl));
  const enabled = !directHttp && relayMode() === 'auto';
  const location = globalThis.window?.location;
  const origin =
    !directOnly && location &&
    /^https?:$/.test(location.protocol) &&
    isOpenAiCompatible(protocol) &&
    enabled
      ? location.origin
      : undefined;
  return {
    origin, enabled, directHttp, route: directOnly || directHttp ? 'direct' as const : route,
    eligible: false, used: false, awaitingPostResponse: false,
  };
}
export interface ConfirmedTransmission {
  readonly route: ContinuationRoute;
  readonly sent: boolean;
  dispatch(send: () => Promise<Response>, signal: AbortSignal): Promise<Response>;
}

function relayUrl(origin: string, target: string) {
  const relay = new URL('/api/ai-relay', origin);
  relay.searchParams.set('target', target);
  return relay.href;
}

function supportsLoopbackAddressSpace(url: string): boolean {
  // Older Chromium versions recognize this option but reject the newer "loopback" enum value.
  // Check before dispatch so a generation POST never needs a transport retry.
  try {
    const request = new Request(url, { targetAddressSpace: 'loopback' } as RequestInit);
    return 'targetAddressSpace' in request && request.targetAddressSpace === 'loopback';
  } catch {
    return false;
  }
}

export async function fetchWithRelay(
  send: typeof fetch,
  url: string,
  init: RequestInit,
  attempt: ReturnType<typeof relayAttempt>,
  confirmed?: { transmission: ConfirmedTransmission; signal: AbortSignal },
) {
  const method = init.method?.toUpperCase() ?? 'GET';
  const endpoint = new URL(url);
  // Pagination and stream requests may add an endpoint-specific query.
  endpoint.search = '';
  const address = classifyAiAddress(endpoint.href);
  const directHttp = attempt.directHttp || isDirectOnlyAiAddress(address);
  const target = !directHttp && attempt.origin && relayTarget(url, attempt.origin, method);
  const addressSpace = address === 'local' || (address === 'loopback' && supportsLoopbackAddressSpace(url)) ? address : undefined;
  const directInit = addressSpace ? { ...init, targetAddressSpace: addressSpace } : init;
  const advise = (error: unknown, failure: AiError) => {
    if (error instanceof TypeError) {
      if (address === 'local') setGenerationFailureAdvice(failure, 'local_network');
      if (address === 'public-http') setGenerationFailureAdvice(failure, 'public_http');
    }
    return failure;
  };
  // Each model-list page starts with its own direct request.
  attempt.used = false;
  attempt.eligible = Boolean(target);
  if (confirmed) {
    const { transmission, signal } = confirmed;
    let destination = url;
    if (transmission.route === 'relay') {
      if (!attempt.origin || !target)
        throw new AiError('configuration', undefined, { fieldPath: 'channel.confirmed_relay_unavailable' });
      destination = relayUrl(attempt.origin, url);
    }
    return transmission.dispatch(async () => {
      attempt.used = transmission.route === 'relay';
      try {
        return await send(destination, attempt.used ? init : directInit);
      } catch (error) {
        if (directHttp && error instanceof TypeError && !signal.aborted) throw advise(error, new AiError('network'));
        throw error;
      }
    }, signal);
  }
  if (method === 'POST') {
    let destination = url;
    if (!directHttp && attempt.route === 'relay') {
      if (!attempt.origin || !target)
        throw new AiError('configuration', undefined, { fieldPath: 'channel.generation_relay_unavailable' });
      destination = relayUrl(attempt.origin, url);
      attempt.used = true;
    }
    attempt.awaitingPostResponse = true;
    try {
      const response = await send(destination, attempt.used ? init : directInit);
      attempt.awaitingPostResponse = false;
      return response;
    } catch (error) {
      if (init.signal?.aborted || error instanceof AiError) throw error;
      throw advise(error, postDeliveryUnknown('network', attempt.used, directHttp));
    }
  }
  try {
    return await send(url, directInit);
  } catch (error) {
    if (init.signal?.aborted) throw error;
    if (directHttp && error instanceof TypeError) throw advise(error, new AiError('network'));
    if (!target || !attempt.origin || !networkFailure(error)) throw error;
  }
  attempt.used = true;
  try {
    return await send(relayUrl(attempt.origin, url), init);
  } catch {
    throw new AiError('network', undefined, { fieldPath: 'channel.relay' });
  }
}
