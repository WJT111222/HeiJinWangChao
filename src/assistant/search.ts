import type { Entry } from './types';

export interface SearchOptions {
  domain?: string;
  includeHistorical?: boolean;
  offset?: number;
  limit?: number;
}

const normalize = (input: string) => input.normalize('NFKC').trim().toLowerCase();
const compact = (text: string) => text.replace(/[^\p{Letter}\p{Number}]/gu, '');

// Keep punctuation in identifiers. A wildcard stands for one key or array index only.
function identifierMatches(template: string, term: string) {
  if (template === term) return true;
  if (!template.includes('*')) return false;
  const separator = template.includes('/') ? '/' : '.';
  if (!term.includes(separator) || !term.startsWith(template.slice(0, template.indexOf('*')))) return false;
  const parts = template.split(separator);
  const actual = term.split(separator);
  return actual.length === parts.length && parts.every((part, index) =>
    part === actual[index] || (part === '*' && actual[index].length > 0));
}

function prepare(entry: Entry) {
  const id = normalize(entry.id);
  const key = id.slice(id.indexOf(':') + 1);
  const aliases = (entry.aliases ?? []).map(normalize);
  const keys = [id, key, normalize(entry.title), ...aliases];
  if (key.startsWith('/')) keys.push(key.slice(1).replaceAll('/', '.'));
  const phrases = [...new Set([entry.title, ...aliases].map(label => compact(normalize(label))).filter(Boolean))];
  return { entry, id, keys, phrases };
}

/** A small label scan with Chinese bigrams. Nothing from the detail shards is needed to rank results. */
export function createSearch(entries: readonly Entry[]) {
  const index = entries.map(prepare);
  return (query: string, options: SearchOptions = {}): Entry[] => {
    const raw = normalize(query);
    if (!raw) return [];
    const terms: string[] = raw.match(/(?:[a-z]+:)?(?:\/[\p{L}\p{N}_~*-]+)+|[a-z][\w:.*-]*/gu) ?? [];
    // Preserve Chinese record keys while separating a question attached to an ASCII field.
    const identifiers = terms.filter(token => !/^v?\d+(?:\.\d+)+$/.test(token) && (/[/:._-]/.test(token) || token === raw))
      .map(token => token.replace(/([a-z0-9_])\p{Script=Han}+$/u, '$1'));
    const history = options.includeHistorical || /旧版|旧档|老版本/.test(raw);
    const text = compact(raw);
    const grams = new Set<string>();
    for (const word of raw.match(/[\p{Script=Han}]+/gu) ?? []) {
      for (let i = 1; i < word.length; i++) grams.add(word.slice(i - 1, i + 1));
    }
    const ranked: { entry: Entry; score: number }[] = [];
    for (const { entry, id, keys, phrases } of index) {
      if (options.domain && entry.domain !== options.domain) continue;
      const exact = id === raw || keys.includes(raw);
      const path = !exact && identifiers.some(term => keys.some(key => identifierMatches(key, term)));
      if (!exact && !path && (identifiers.length || (entry.historical && !history))) continue;
      let score = id === raw ? 10000 : exact ? 9000 : path ? 8000 : 0;
      if (!score) {
        let matched = 0;
        for (const gram of grams) if (phrases.some(phrase => phrase.includes(gram))) matched++;
        for (const phrase of phrases) {
          if (phrase === text) score = 5000;
          else if (/^[a-z0-9]+$/.test(phrase) && !terms.includes(phrase)) continue;
          // Favor the named subject over an alias, then combine independent Chinese clues.
          else if (phrase.length >= 2 && text.includes(phrase))
            score = Math.max(score, (phrase === phrases[0] ? 20 : 0) + 5 * phrase.length);
          else if (text.length >= 2 && phrase.includes(text)) score = Math.max(score, 7 * text.length);
        }
        // One incidental character pair in a long question is weak evidence.
        if (!score && matched < 2) continue;
        score += matched * 14;
      }
      if (score) ranked.push({ entry, score });
    }
    const { offset = 0, limit = 5 } = options;
    return ranked.sort((a, b) => b.score - a.score).slice(offset, offset + limit).map(hit => hit.entry);
  };
}
