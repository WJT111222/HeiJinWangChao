export type AiAddressKind = 'https' | 'loopback' | 'local' | 'public-http';

export function isLoopbackAiHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

function localHostname(hostname: string): boolean {
  if (hostname.endsWith('.local')) return true;
  const ipv4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(hostname);
  if (ipv4) {
    const first = Number(ipv4[1]), second = Number(ipv4[2]);
    return first === 10 || (first === 172 && second >= 16 && second <= 31)
      || (first === 192 && second === 168) || (first === 169 && second === 254);
  }
  const ipv6 = /^\[([\da-f]{1,4}):/.exec(hostname);
  if (!ipv6) return false;
  const prefix = Number.parseInt(ipv6[1], 16);
  return (prefix & 0xfe00) === 0xfc00 || (prefix & 0xffc0) === 0xfe80;
}

/** Classify the parsed host without doing DNS or sending a request. */
export function classifyAiAddress(value: string): AiAddressKind | undefined {
  let url: URL;
  try { url = new URL(value); } catch { return; }
  if (url.username || url.password || url.search || url.hash) return;
  if (url.protocol === 'https:') return 'https';
  if (url.protocol !== 'http:') return;
  const hostname = url.hostname.replace(/\.$/, '');
  if (isLoopbackAiHostname(hostname)) return 'loopback';
  return localHostname(hostname) ? 'local' : 'public-http';
}

export function isDirectOnlyAiAddress(kind: AiAddressKind | undefined): boolean {
  return kind === 'local' || kind === 'public-http';
}
