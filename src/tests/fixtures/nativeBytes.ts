import { createHash } from 'node:crypto';

export interface NativeWire {
  body: string;
  modules: readonly { id: string; role: string; order: number; characters?: number }[];
  messages?: readonly { role: string; content: string }[];
  kind?: string;
  mode?: string;
  protocol?: string;
  stage?: string;
}

export function wireStats(body: string) {
  return { bytes: Buffer.byteLength(body), characters: Array.from(body).length,
    sha256: createHash('sha256').update(body).digest('hex') };
}

// JSON is only for locating a failure. The comparison and offsets always use original UTF-8.
function field(left: unknown, right: unknown, path = '$'): string | undefined {
  if (Object.is(left, right)) return;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return path;
  const a = Object.entries(left);
  const b = Object.entries(right);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i]?.[0] !== b[i]?.[0]) return `${path}.${a[i]?.[0]} → ${b[i]?.[0]}`;
    const child = field(a[i][1], b[i][1], `${path}.${a[i][0]}`);
    if (child) return child;
  }
}

export function commonBytes(left: Buffer, right: Buffer) {
  let i = 0;
  while (i < left.length && i < right.length && left[i] === right[i]) i++;
  return i;
}

// A protocol can merge system messages or insert dynamic context. Only attribute a
// changed byte to a module if the original text and the module record are unambiguous.
function origin(record: NativeWire, raw: Buffer, offset: number) {
  for (const { role, content } of record.messages ?? []) {
    const text = Buffer.from(JSON.stringify(content).slice(1, -1));
    const start = raw.indexOf(text);
    if (start < 0 || offset < start || offset >= start + text.length || start !== raw.lastIndexOf(text)) continue;
    const size = Array.from(content).length;
    const matches = record.modules.filter(m => m.role === role && m.characters === size);
    if (matches.length === 1) return matches[0].id;
  }
}

export function compareNative(name: string, expected: NativeWire, actual: NativeWire) {
  const raw = !Buffer.from(expected.body).equals(Buffer.from(actual.body));
  const before = raw ? expected.body : JSON.stringify(expected);
  const after = raw ? actual.body : JSON.stringify(actual);
  if (!raw && before === after) return;
  const a = Buffer.from(before);
  const b = Buffer.from(after);
  const offset = commonBytes(a, b);
  const snippet = (bytes: Buffer) => JSON.stringify(bytes.subarray(Math.max(0, offset - 50), offset + 65).toString());
  let path;
  try { path = field(JSON.parse(before), JSON.parse(after)); } catch { /* raw text */ }
  const index = path?.match(/^\$\.(?:messages|contents|modules)\.(\d+)/)?.[1];
  const module = raw ? origin(expected, a, offset) : index && expected.modules[Number(index)]?.id;
  throw new Error([
    name, expected.kind, expected.mode, expected.stage, expected.protocol, raw ? 'HTTP body' : 'metadata', path ?? 'serialization', module ? `module candidate ${module}` : '',
    `UTF-8 byte ${offset}, bytes ${a.length} → ${b.length}, characters ${Array.from(before).length} → ${Array.from(after).length}`,
    `- ${snippet(a)}`, `+ ${snippet(b)}`,
  ].filter(Boolean).join('\n'));
}
