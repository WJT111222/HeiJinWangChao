import { z } from 'zod';
import { builtInCurrencies, taiwanDollar } from '../domain/economy/money';
import { atPath, pointer } from '../domain/playerVariables';
import { GameStateFieldsSchema } from '../domain/state';
import { AiConfigSchema } from '../services/ai/configuration';
import { defaultSettings, SettingsSchema } from '../ui/settings/model';
import { settingsGroups } from '../ui/settings/settingsPages';
import { labels, sectionRoots } from '../ui/settings/variableSections';
import type { Knowledge } from './types';

type Schema = z.core.JSONSchema.JSONSchema;
type Field = { path: string[]; variants: Schema[]; optional: boolean };
const sections = new Map<string, string>(
  Object.entries(sectionRoots).flatMap(([name, keys]) => keys.map(key => [key, name] as const)),
);
const sectionSource = 'src/ui/settings/variableSections.ts';

// Walk the persisted input shape, including fields hidden behind Zod transforms.
// Union branches share an ID. Never infer editability or an actual save value.
function fields(schema: z.ZodType) {
  const result = new Map<string, Field>();
  function visit(node: Schema | boolean, path: string[], optional = false) {
    if (typeof node === 'boolean') return;
    if (path.length) {
      const key = pointer(path);
      const field = result.get(key) ?? { path, variants: [], optional };
      field.variants.push(node);
      field.optional ||= optional;
      result.set(key, field);
    }
    for (const parts of [node.anyOf, node.oneOf, node.allOf])
      for (const part of parts ?? []) visit(part, path);
    for (const [key, value] of Object.entries(node.properties ?? {}))
      visit(value, [...path, key], !node.required?.includes(key));
    if (typeof node.additionalProperties === 'object') {
      // partialRecord(AccountSchema, ...) exposes actual account names here.
      const keys = typeof node.propertyNames === 'object' && node.propertyNames.enum;
      for (const key of keys || ['*']) visit(node.additionalProperties, [...path, String(key)], true);
    }
    if (node.items && !Array.isArray(node.items)) visit(node.items, [...path, '*']);
    node.prefixItems?.forEach((item, index) => visit(item, [...path, String(index)]));
  }
  visit(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }), []);
  return result.values();
}

function describe({ variants, optional }: Field) {
  const facts = new Set<string>();
  for (const node of variants) {
    if (node.description) facts.add(node.description);
    if (node.type) facts.add(String(node.type));
    if (node.enum) facts.add(node.enum.join(' / '));
    if (node.const !== undefined) facts.add(JSON.stringify(node.const));
    if (node.minimum !== undefined && node.minimum > Number.MIN_SAFE_INTEGER) facts.add('≥ ' + node.minimum);
    if (node.maximum !== undefined && node.maximum < Number.MAX_SAFE_INTEGER) facts.add('≤ ' + node.maximum);
    if (typeof node.exclusiveMinimum === 'number') facts.add('> ' + node.exclusiveMinimum);
    if (typeof node.exclusiveMaximum === 'number') facts.add('< ' + node.exclusiveMaximum);
  }
  if (optional) facts.add('可省略');
  return [...facts].join('，');
}

interface Definition {
  kind: 'variable' | 'setting';
  schema: z.ZodType;
  source: string;
  prefix?: string;
  defaults?: { values: unknown; source: string };
}

export function schemaEntries({ kind, schema, source, prefix = '', defaults }: Definition): Knowledge[] {
  const variables = kind === 'variable';
  const id = (path: string[]) => kind + ':' + (variables ? pointer(path) : prefix + path.join('.'));
  const entries: Knowledge[] = [];
  for (const field of fields(schema)) {
    const { path, variants } = field;
    const key = path.at(-1)!;
    const title = variants.find(node => node.title)?.title;
    const label = variables && Object.hasOwn(labels, key) ? labels[key] : undefined;
    const section = variables && sections.get(path[0]);
    const sources = [source];
    if (label) sources.push(sectionSource + '#labels');
    if (section) sources.push(sectionSource + '#sectionRoots');
    const summary = [section, describe(field)];
    const initial = defaults && atPath(defaults.values, path);
    if (defaults && (typeof initial === 'number' || typeof initial === 'boolean'
      || (typeof initial === 'string' && variants.some(node => node.enum?.includes(initial))))) {
      summary.push('初始值 ' + JSON.stringify(initial));
      sources.push(defaults.source);
    }
    const description = variants.find(node => node.description)?.description;
    entries.push({
      id: id(path),
      domain: variables ? 'variable-' + path[0] : 'setting',
      title: title ?? label ?? (key === '*' ? path.at(-2) + ' 条目' : key),
      ...(description && { aliases: [description] }),
      summary: summary.filter(Boolean).join(' · ') || '详见来源定义',
      sources,
      ...(path.length > 1 && { related: [id(path.slice(0, -1))] }),
    });
  }
  return entries;
}

export const schemaKnowledge: Knowledge[] = [
  ...schemaEntries({ kind: 'variable', schema: GameStateFieldsSchema, source: 'src/domain/state.ts#GameStateFieldsSchema' }),
  ...schemaEntries({
    kind: 'setting', schema: SettingsSchema, source: 'src/ui/settings/model.ts#SettingsSchema',
    defaults: { values: defaultSettings(), source: 'src/ui/settings/model.ts#defaultSettings' },
  }),
  ...schemaEntries({
    kind: 'setting', prefix: 'ai.', schema: AiConfigSchema, source: 'src/services/ai/configuration.ts#AiConfigSchema',
  }),
  ...settingsGroups.flatMap(([group, pages]) => pages.map(([id, , title, description]) => ({
    id: 'page:' + id, domain: 'setting', title, aliases: [description],
    summary: ['设置', group, title].join(' → ') + '。' + description,
    sources: ['src/ui/settings/settingsPages.ts#settingsGroups'],
  }))),
  ...[...Object.values(builtInCurrencies), taiwanDollar].map(currency => ({
    id: 'currency:' + currency.id, domain: 'currency', title: currency.name,
    aliases: [currency.id, currency.symbol, currency.name + '精度'],
    summary: currency.id + '（' + currency.symbol + '）的小数位数为 ' + currency.precision + '，每单位含 '
      + 10 ** currency.precision + ' 个最小单位。',
    sources: ['src/domain/economy/money.ts#' + (currency === taiwanDollar ? 'taiwanDollar' : 'builtInCurrencies')],
    conditions: [currency === taiwanDollar ? '台湾开局定义，已有存档沿用自身登记' : '内置定义，以存档实际登记为准'],
    related: ['variable:/economy/currencies/*/precision', 'variable:/economy/balances/*'],
  })),
];
