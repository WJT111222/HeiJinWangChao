import { MAIN_FIELDS } from '../../domain/worldbook/entryFields';
import { GENERATION_TRIGGERS, SELECTIVE_LOGIC, type WorldbookEntry } from '../../domain/worldbook/schema';
import { parseDecorators } from '../../domain/worldbook/triggerSupport';
import { cleanText } from '../privacy';

export interface Page {
  offset?: number;
  limit?: number;
  query?: string;
}

export function matches(query: string | undefined, ...fields: string[]) {
  const term = query?.trim().toLowerCase();
  return !term || fields.some(field => field.toLowerCase().includes(term));
}

export function page<T>(items: T[], { offset = 0, limit = 10 }: Page, max = 20) {
  const end = offset + Math.min(limit, max);
  return { items: items.slice(offset, end), total: items.length, offset, nextOffset: end < items.length ? end : undefined };
}

export function excerpt(content: string, options: Page, secrets: readonly string[]) {
  // Redact before paging so a page boundary cannot expose pieces of a credential.
  const chars = Array.from(cleanText(content, secrets));
  const { items, ...position } = page(chars, { ...options, limit: options.limit ?? 1600 }, 3000);
  return { text: items.join(''), position };
}

export function findEntries(entries: WorldbookEntry[], options: Page, secrets: readonly string[]) {
  const { query } = options;
  const found = query ? entries.filter(entry =>
    matches(query, entry.entryId, entry.comment, ...entry.keys, ...entry.secondaryKeys, entry.content)) : entries;
  const { items, ...position } = page(found, options);
  return {
    ...position,
    entries: items.map(({ entryId, comment, constant, disabled, keys, secondaryKeys }) => ({
      entryId, comment: cleanText(comment, secrets).slice(0, 120), constant, disabled,
      keyCount: keys.length, secondaryKeyCount: secondaryKeys.length,
    })),
  };
}

/** Only normalized configuration. Never return imported payloads, extension objects or automation instructions. */
export function conditions(entry: WorldbookEntry, keyOffset: number, secrets: readonly string[]) {
  const keys = [...entry.keys, ...entry.secondaryKeys];
  let end = keyOffset, size = 0;
  while (end < keys.length && size < 1600 && end - keyOffset < 40) size += keys[end++].length;
  const { decorators } = parseDecorators(entry.content);
  const fields = MAIN_FIELDS.flatMap(([, key]) => {
    if (['content', 'comment', 'keys', 'secondaryKeys', 'triggers'].includes(key)) return [];
    const value = entry[key];
    return [[key, typeof value === 'string' ? cleanText(value, secrets).slice(0, 200) : value]];
  });
  return {
    ...Object.fromEntries(fields),
    triggers: GENERATION_TRIGGERS.filter(trigger => entry.triggers.includes(trigger)),
    restrictedToTriggers: entry.triggers.length > 0,
    selectiveMode: Object.entries(SELECTIVE_LOGIC).find(([, value]) => value === entry.selectiveLogic)?.[0],
    decorators: ['@@activate', '@@dont_activate'].filter(rule => decorators.includes(rule)),
    keys: entry.keys.slice(keyOffset, end),
    secondaryKeys: entry.secondaryKeys.slice(Math.max(0, keyOffset - entry.keys.length), Math.max(0, end - entry.keys.length)),
    keyOffset, nextKeyOffset: end < keys.length ? end : undefined,
  };
}
