import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import type { boot, capture } from './literaryRuntime';
import { compareNative, wireStats } from './nativeBytes';

type Capture = Awaited<ReturnType<typeof capture>>;
type Registration = Awaited<ReturnType<typeof boot>>;
export const directory = 'src/tests/fixtures/literary-requests';

function leaves(value: unknown, visit: (path: string, value: unknown) => void, path = '$') {
  visit(path, value);
  if (value && typeof value === 'object')
    for (const [key, child] of Object.entries(value)) leaves(child, visit, path + '.' + key);
}

// Read-only location map. In the Hulu host, U+2800 may separate characters inside a book.
// Walk over those separators only while locating an occurrence, keeping original wire offsets.
function positions(body: string, books: Capture['books'], hulu: boolean) {
  const fields: { path: string; text: string }[] = [];
  const cache: { path: string; value: unknown }[] = [];
  leaves(JSON.parse(body), (path, value) => {
    if (path.endsWith('.cache_control')) cache.push({ path, value });
    if (typeof value === 'string') fields.push({ path, text: value });
  });
  const escape = (text: string) => JSON.stringify(text).slice(1, -1);
  const locate = (text: string, needle: string) => {
    const hits: number[] = [];
    if (!needle) return hits;
    for (let i = text.indexOf(needle[0]); i >= 0; i = text.indexOf(needle[0], i + 1)) {
      if (text.startsWith(needle, i)) hits.push(i);
      else if (hulu) {
        let j = i, k = 0;
        while (k < needle.length && j < text.length) {
          if (text[j] === needle[k]) k++;
          else if (text[j] !== '\u2800') break;
          j++;
        }
        if (k === needle.length) hits.push(i);
      }
    }
    return hits;
  };
  return { cache, books: books.map(({ id, text }) => {
    const paths: string[] = [];
    const offsets = new Set<number>();
    let needle = text.trim();
    for (let depth = 0; depth < 3; depth++) {
      for (const field of fields) if (locate(field.text, needle).length && !paths.includes(field.path))
        paths.push(field.path);
      const encoded = escape(needle);
      for (const index of locate(body, encoded)) offsets.add(Buffer.byteLength(body.slice(0, index)));
      if (encoded === needle) break;
      needle = encoded;
    }
    return { id, paths, offsets: [...offsets] };
  }) };
}

export function record(registration: Registration, capture: Capture) {
  const { books, calls, ...metadata } = capture;
  return { registration, ...metadata, calls: calls.map(call => ({
    ...call, ...wireStats(call.body), ...positions(call.body, books, registration.id === 'huluhulu-120'),
  })) };
}
export type RecordCase = ReturnType<typeof record>;
export interface Archive { source: string; natural: boolean; samples: RecordCase[] }
export function readArchive(shard: string, root = directory): Archive {
  return JSON.parse(brotliDecompressSync(readFileSync(`${root}/${shard}.json.br`)).toString());
}

export function compareLiterary(left: RecordCase, right: RecordCase) {
  const { name, preset, kind, mode, edition, protocol } = left.sample;
  const label = [name, preset, left.registration.version, kind, mode, edition, protocol].join(' / ');
  for (const [i, call] of left.calls.entries()) {
    const actual = right.calls[i];
    if (!actual) throw Error(`${label} missing request #${i + 1}`);
    const side = (entry: typeof call, trace: RecordCase) => ({
      ...entry, ...trace.generations[entry.generation], modules: trace.generations[entry.generation]?.modules ?? [],
    });
    try {
      compareNative(`${label} request #${i + 1}`, side(call, left), side(actual, right));
    } catch (error) {
      if (error instanceof Error) {
        const match = error.message.match(/HTTP body\n\$\.tools\.(\d+)(?:\.functionDeclarations\.(\d+))?/);
        if (match) {
          const tool = JSON.parse(call.body).tools?.[Number(match[1])];
          const declaration = tool?.functionDeclarations?.[Number(match[2])] ?? tool?.function ?? tool;
          if (declaration?.name) error.message += '\ntool ' + declaration.name;
        }
      }
      throw error;
    }
  }
  if (right.calls.length > left.calls.length) throw Error(`${label} extra request #${left.calls.length + 1}`);
  const meta = ({ registration, sample, events, result, generations, probes }: RecordCase) =>
    ({ body: '', modules: [], registration, sample, events, result, generations, probes });
  compareNative(label, meta(left), meta(right));
}
