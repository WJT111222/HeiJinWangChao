import { z } from 'zod';
import { formatAmount } from '../domain/economy/money';
import { worldCalendarClock } from '../domain/localTime';
import { matchesCityProfile, openingCityIdentity, openingCityScope } from '../domain/openingCity';
import { atPath, parsePointer, pointer, variableRecord } from '../domain/playerVariables';
import type { GameState } from '../domain/state';
import { labels, sectionRoots, typeName } from '../ui/settings/variableSections';
import { cleanText, protectData, sensitive } from './privacy';
import type { ReadContext } from './readContext';
import { findSave, querySave } from './save/assistantKnowledge';
import { defineTool, unavailable, type AssistantTool, type ToolOutput } from './tools';

interface View { state: GameState; secrets: readonly string[] }
const paging = { offset: z.int().nonnegative().optional(), limit: z.int().positive().optional() };
const pageSize = (limit = 12) => Math.min(24, limit);
const label = (key: string) => Object.hasOwn(labels, key) ? labels[key] : undefined;
const container = (value: unknown): value is unknown[] | Record<string, unknown> => Array.isArray(value) || variableRecord(value);

// Only walk readable branches, including when the caller jumps straight to a descendant.
// Command fingerprints contain the original command. Diary access belongs to the archive tool.
function readable(path: string[]) {
  return !(path[0] === 'pureLove' && path[1] === 'diaries') &&
    !path.some(key => key === 'fingerprint' || sensitive.test(key));
}

function parse(input: string) {
  try {
    return input ? parsePointer(input.replace(/^variable:/, '')) : [];
  } catch {
    return undefined;
  }
}

function keys(path: string[], value: object) {
  return Object.keys(value).filter(key => readable([...path, key]));
}

function amount(state: GameState, path: string[], value: unknown) {
  if (typeof value !== 'number') return;
  const [root, table, id, field] = path;
  const record = atPath(state, path.slice(0, -1));
  let currencyId: unknown;
  if (root === 'economy' && path.length === 4 && table === 'balances' && ['cash', 'onlineBalance'].includes(field)) {
    currencyId = id;
  } else if (variableRecord(record)) {
    const key = path.at(-1)!;
    if (['amount', 'principal', 'outstanding', 'estimatedValue', 'minor'].includes(key)) currencyId = record.currencyId;
    if (key === 'referenceValue') currencyId = record.referenceCurrencyId;
  }
  if (typeof currencyId !== 'string' || !Object.hasOwn(state.economy.currencies, currencyId)) return;
  return formatAmount({ currencyId, minor: value }, state.economy.currencies);
}

function describe({ state, secrets }: View, parts: string[], value: unknown, matchAt = 0) {
  const path = pointer(parts);
  const base = { path, label: label(parts.at(-1)!), type: typeName(value), knowledgeQuery: 'variable:' + path };
  if (container(value)) {
    const row = variableRecord(value) ? value : {};
    const brief = (field: unknown) => typeof field === 'string' ? cleanText(field, secrets).slice(0, 128) : undefined;
    return {
      ...base, count: keys(parts, value).length, id: brief(row.id), name: brief(row.name), title: brief(row.title),
      kind: brief(row.kind), visibility: brief(row.visibility), turnId: brief(row.turnId), npcId: brief(row.npcId),
    };
  }
  if (typeof value === 'string') {
    const text = cleanText(value, secrets);
    if (text.length <= 160) return { ...base, value: text };
    const start = Math.max(0, matchAt - 50);
    return { ...base, preview: text.slice(start, start + 160), truncated: true };
  }
  return { ...base, value, formatted: amount(state, parts, value) };
}

function evidence(title: string, references: string[], excerpt: string, data: unknown): ToolOutput {
  return { evidence: { kind: 'live', layer: 'save', title: '正式存档 · ' + title, references, excerpt }, data };
}

function geography({ state, secrets }: View) {
  const city = openingCityIdentity(state);
  const profile = state.openingCityProfile;
  const snapshot = profile && 'geography' in profile && matchesCityProfile(state.openingCityId, profile) ? profile.geography : undefined;
  const chain = [];
  const seen = new Set<string>();
  for (let node: GameState['locations'][string] | undefined = state.locations[state.protagonist.locationId];
    node && !seen.has(node.id); node = node.parentId ? state.locations[node.parentId] : undefined) {
    seen.add(node.id);
    chain.unshift({ id: node.id, name: node.name });
  }
  const country = chain.find(node => node.id === 'china' || node.id.startsWith('geo-country-')) ?? null;
  const current = chain.at(-1) ?? null;
  const clock = state.openingTimePending ? null : worldCalendarClock(state.worldClock, state.timeZone);
  return protectData(evidence('开局与当前位置', ['/openingCityId', '/openingCityProfile', '/protagonist/locationId', '/locations', '/worldClock', '/timeZone'],
    `开局城市 ${city?.name ?? '未确认'}。当前地点 ${current?.name ?? '未确认'}。当地时间 ${clock ?? '待确认'}。`,
    { opening: { scope: openingCityScope(state) ?? null, city: city && { id: city.id, name: city.name, region: city.region },
      confirmedGeography: snapshot, background: state.protagonist.background },
    current: { location: current, country, path: chain, timeZone: state.timeZone ?? null, localTime: clock,
      recordedClock: state.openingTimePending ? null : state.worldClock, calendar: state.timeZone ? 'local' : 'legacy-east-eight' },
    }), secrets);
}

function balances({ state, secrets }: View, offset: number, limit?: number) {
  const { currencies, balances } = state.economy;
  const all = Object.values(currencies).sort((a, b) => Number(Object.hasOwn(balances, b.id)) - Number(Object.hasOwn(balances, a.id)));
  const rows = all.slice(offset, offset + pageSize(limit)).map(currency => ({
    currencyId: currency.id, name: currency.name, symbol: currency.symbol, precision: currency.precision,
    accounts: (['cash', 'onlineBalance'] as const).map(kind => {
      const minor = balances[currency.id]?.[kind];
      return minor === undefined ? { kind, status: 'not-established' }
        : minor === null ? { kind, status: 'unknown' }
        : { kind, status: 'known', minor, display: formatAmount({ currencyId: currency.id, minor }, currencies) };
    }),
  }));
  const next = offset + rows.length;
  return protectData(evidence('分币种余额', ['/economy/balances', '/economy/currencies'], '各账户按原币显示。未建立、未知和零余额分别列出。',
    { rows, offset, total: all.length, ...(next < all.length && { nextOffset: next }) }), secrets);
}

type Row = ReturnType<typeof describe> & { match?: string; ownerPath?: string };

function page(title: string, rows: Row[], offset: number, total: number) {
  const next = offset + rows.length;
  const excerpt = rows.map(row => {
    const summary = 'count' in row ? [row.name ?? row.title ?? row.id, row.count + ' 项'].filter(Boolean).join(' · ')
      : 'preview' in row ? row.preview + '…' : ('formatted' in row ? row.formatted : undefined) ?? String(row.value);
    return row.path + '　' + summary;
  }).join('\n');
  return evidence(title, rows.map(row => row.path), excerpt, {
    rows, offset, total, ...(next < total && { nextOffset: next }),
  });
}

function read(view: View, input: string, offset: number, limit?: number) {
  const { state, secrets } = view;
  const parts = parse(input);
  if (!parts || !readable(parts)) return unavailable('路径不可用。归档日记请用专用工具查询。');
  const value = atPath(state, parts);
  if (value === undefined) return unavailable('正式存档中没有这个字段，不能据此推断其值。');
  const path = pointer(parts);
  if (container(value)) {
    const fields = keys(parts, value);
    if (!fields.length) return evidence(path, [path], '当前没有可读条目。', { path, rows: [], total: 0, offset });
    if (offset >= fields.length) return unavailable('此层没有更多条目。');
    const rows = fields.slice(offset, offset + pageSize(limit)).map(key =>
      describe(view, [...parts, key], atPath(value, [key])));
    return page(path || '根目录', rows, offset, fields.length);
  }
  const knowledgeQuery = 'variable:' + path;
  if (typeof value === 'string') {
    const chars = Array.from(cleanText(value, secrets));
    const end = Math.min(chars.length, offset + Math.min(limit ?? 2000, 2000));
    if (offset > 0 && offset >= chars.length) return unavailable('此字段没有更多内容。');
    const text = chars.slice(offset, end).join('');
    return evidence(path, [path], text, {
      path, knowledgeQuery, value: text, offset, total: chars.length, ...(end < chars.length && { nextOffset: end }),
    });
  }
  const formatted = amount(state, parts, value);
  return evidence(path, [path], formatted ?? String(value), { path, knowledgeQuery, value, formatted });
}

function roots(state: GameState, domain?: string) {
  if (!domain) return Object.keys(state).map(key => [key]);
  if (Object.hasOwn(sectionRoots, domain)) return sectionRoots[domain as keyof typeof sectionRoots].map(key => [key]);
  if (domain.startsWith('/') || domain.startsWith('variable:')) {
    const parts = parse(domain);
    return parts ? [parts] : [];
  }
  return [[domain.replace(/^variable-/, '')]];
}

function reference(state: GameState, path: string[]) {
  const field = path.at(-1)!;
  if (/Id$/.test(field)) return path.slice(0, -1);
  if (/Ids$/.test(path.at(-2) ?? '')) return path.slice(0, -2);
  if (field === 'id') {
    if (/Ref$/.test(path.at(-2) ?? '')) return path.slice(0, -2);
    if (/Refs$/.test(path.at(-3) ?? '')) return path.slice(0, -3);
    const ref = atPath(state, path.slice(0, -1));
    if (variableRecord(ref) && typeof ref.kind === 'string' && Object.keys(ref).length === 2) return path.slice(0, -2);
  }
}

function find(view: View, query: string, domain: string | undefined, offset: number, limit: number,
  referencesOnly: boolean, signal: AbortSignal) {
  const { state, secrets } = view;
  const template = query.startsWith('variable:/') || query.startsWith('/') ? parse(query) : undefined;
  const needle = query.toLowerCase();
  const rows: Row[] = [];
  let total = 0;

  // Stream matches into one page. Do not build a duplicate per-save index or retain whole subtrees.
  function visit(parts: string[], value: unknown) {
    signal.throwIfAborted();
    const key = parts.at(-1)!;
    const segment = template?.[parts.length - 1];
    if (template && segment !== '*' && segment !== key) return;
    const textMatch = !template && typeof value === 'string' && value.toLowerCase().includes(needle);
    const matchAt = textMatch ? cleanText(value, secrets).toLowerCase().indexOf(needle) : -1;
    const owner = matchAt === 0 && value === query ? reference(state, parts) : undefined;
    const match = template ? (parts.length === template.length ? 'definition' : undefined)
      : owner ? 'reference' : matchAt >= 0 ? 'value'
      : key.toLowerCase().includes(needle) || label(key)?.includes(query) ? 'field' : undefined;
    if (match && (!referencesOnly || owner)) {
      if (total >= offset && rows.length < limit) {
        const parent = parts.at(-2) === 'aliases' ? parts.slice(0, -2) : parts.slice(0, -1);
        rows.push({ ...describe(view, parts, value, matchAt), match, ownerPath: pointer(owner ?? parent) });
      }
      total++;
    }
    if (container(value) && (!template || parts.length < template.length)) {
      for (const child of keys(parts, value)) visit([...parts, child], atPath(value, [child]));
    }
  }

  for (const parts of roots(state, domain)) {
    if (!readable(parts)) continue;
    if (template && parts.some((key, index) => template[index] !== '*' && template[index] !== key)) continue;
    const value = atPath(state, parts);
    if (value !== undefined) visit(parts, value);
  }
  if (!rows.length) return unavailable(total ? '没有更多匹配项。' : '当前存档的查询范围内未找到依据。');
  return page('定位 ' + query, rows, offset, total);
}

export function saveTools(ctx: ReadContext): AssistantTool[] {
  const view = async () => ({ state: (await ctx.game()).state, secrets: ctx.secrets });
  return [
    defineTool(querySave, z.object({ path: z.string().optional(), view: z.enum(['geography', 'balances']).optional(), ...paging }),
      async ({ path = '', offset = 0, limit, view: projection }) => {
        const current = await view();
        if (projection === 'geography') return geography(current);
        if (projection === 'balances') return balances(current, offset, limit);
        return read(current, path, offset, limit);
      }),
    defineTool(findSave, z.object({
      query: z.string().trim().min(1), domain: z.string().optional(), referencesOnly: z.boolean().optional(), ...paging,
    }), async ({ query, domain, offset = 0, limit, referencesOnly = false }, signal) =>
      find(await view(), query, domain, offset, pageSize(limit), referencesOnly, signal)),
  ];
}
