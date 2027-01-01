import { z } from 'zod';
import { normalizeXiajinOverride, xiajinExcludedIds, xiajinId } from './xiajinLiangyuan/config';

const messageRole = z.enum(['system', 'user', 'assistant']);
const entry = z.looseObject({
  identifier: z.string().min(1),
  role: messageRole.default('system'),
  prefix: z.string().optional(),
  content: z.string().default(''),
  enabled: z.boolean().optional(),
  marker: z.boolean().default(false),
  injection_position: z.union([z.literal(0), z.literal(1)]).default(0),
  injection_depth: z.number().int().nonnegative().default(4),
  injection_order: z.number().int().default(100),
});
const orderItem = z.looseObject({ identifier: z.string().min(1), enabled: z.boolean().optional() });
const resource = z.looseObject({
  prompts: z.array(entry),
  prompt_order: z.array(z.looseObject({ character_id: z.number(), order: z.array(orderItem) })),
  temperature: z.number().min(0).max(2).optional(),
  top_p: z.number().min(0).max(1).optional(),
  frequency_penalty: z.number().min(-2).max(2).optional(),
  presence_penalty: z.number().min(-2).max(2).optional(),
  extensions: z
    .looseObject({
      regex_scripts: z
        .array(
          z.looseObject({
            findRegex: z.string(),
            replaceString: z.string(),
            placement: z.array(z.number()),
            disabled: z.boolean().optional(),
            promptOnly: z.boolean().optional(),
            markdownOnly: z.boolean().optional(),
            minDepth: z.number().nullable().optional(),
            maxDepth: z.number().nullable().optional(),
            trimStrings: z.array(z.string()).optional(),
            substituteRegex: z.number().optional(),
          }),
        )
        .optional(),
      tavern_helper: z
        .looseObject({ scripts: z.array(z.record(z.string(), z.unknown())).optional() })
        .optional(),
    })
    .optional(),
});
export type PromptEntry = z.infer<typeof entry>;
export type PresetData = z.infer<typeof resource>;
export type Sampling = Pick<PresetData, 'temperature' | 'top_p' | 'frequency_penalty' | 'presence_penalty'>;
export interface PresetDefinition {
  id: string;
  version: string;
  lockedOff: readonly string[];
  scriptEditions?: Readonly<Record<string, string>>;
}
export const peintureLengthPreference = z.object({
  mode: z.enum(['default', 'custom', 'manual']),
  min: z.string(),
  max: z.string(),
  manual: z.string().optional(),
});
export const packageOverride = z.strictObject({
  version: z.string(),
  assistant: z.strictObject({ function_calling: z.boolean().optional(), squash_system_messages: z.boolean().optional() }).optional(),
  variables: z.record(z.string(), z.json()).optional(),
  scriptVariables: z.record(z.string(), z.record(z.string(), z.json())).optional(),
  peintureLength: peintureLengthPreference.optional(),
  // Absent on legacy preferences. When present, this is the complete list, including custom IDs.
  entryOrder: z.array(z.string()).optional(),
  entries: z.record(
    z.string(),
    z.strictObject({
      enabled: z.boolean().optional(), content: z.string().optional(), name: z.string().optional(),
      customRole: messageRole.optional(), prefix: z.string().optional(), useListPosition: z.boolean().optional(),
    }),
  ),
  scripts: z.record(
    z.string(),
    z.strictObject({
      enabled: z.boolean().optional(),
      data: z.record(z.string(), z.json()).optional(),
    }),
  ),
  sampling: resource
    .pick({ temperature: true, top_p: true, presence_penalty: true, frequency_penalty: true })
    .strict()
    .optional(),
});
export type PackageOverride = z.infer<typeof packageOverride>;

// Restore the resource's list, including placement and length templates, without touching script or sampling preferences.
export function resetEntryOverrides(edit: PackageOverride): PackageOverride {
  const next = { ...edit, entries: {} };
  delete next.entryOrder;
  delete next.peintureLength;
  return next;
}

/** Keep the original script/folder tree. Only enabled and data are player preferences. */
function applyScriptPreferences(nodes: Record<string, unknown>[], edits: PackageOverride['scripts']) {
  const remaining = new Set(Object.keys(edits));
  function visit(items: Record<string, unknown>[]) {
    for (const item of items) {
      if (item.type === 'folder' && Array.isArray(item.scripts)) visit(item.scripts);
      if (typeof item.id !== 'string' || !Object.hasOwn(edits, item.id)) continue;
      if (!remaining.delete(item.id)) throw new Error('脚本标识重复');
      const edit = edits[item.id];
      if (edit.enabled !== undefined) item.enabled = edit.enabled;
      if (edit.data) item.data = { ...z.record(z.string(), z.json()).parse(item.data ?? {}), ...edit.data };
    }
  }
  visit(nodes);
  if (remaining.size) throw new Error('脚本覆盖标识不存在');
}

function buildPreset(raw: string, definition: PresetDefinition, data: PresetData, overrides?: PackageOverride) {
  if (definition.id === xiajinId && overrides) overrides = normalizeXiajinOverride(overrides);
  const tables = data.prompt_order.filter((table) => table.character_id === 100001);
  if (tables.length !== 1) throw new Error('预设需要唯一的 100001 顺序表');
  const byId = new Map(data.prompts.map((item) => [item.identifier, item]));
  if (byId.size !== data.prompts.length) throw new Error('预设条目标识重复');
  const order = tables[0].order;
  if (new Set(order.map((row) => row.identifier)).size !== order.length) throw new Error('预设顺序标识重复');
  if (overrides && overrides.version !== definition.version) throw new Error('预设覆盖版本不匹配');
  for (const [id, edit] of Object.entries(overrides?.entries ?? {})) {
    if (!byId.has(id) && edit.customRole) byId.set(id, entry.parse({ identifier: id, role: edit.customRole }));
    if (!byId.has(id)) throw new Error('覆盖包含未知条目');
  }
  const defaults = new Map(order.map(row => [row.identifier, row.enabled]));
  const entries = (overrides?.entryOrder ?? [...defaults.keys()]).map(identifier => {
    const original = byId.get(identifier);
    if (!original) throw new Error('预设顺序引用缺失条目：' + identifier);
    const edit = overrides?.entries[identifier];
    return {
      ...original,
      ...(edit?.name !== undefined && { name: edit.name }),
      ...(edit?.prefix !== undefined && { prefix: edit.prefix }),
      // Only moving the depth entry itself opts it out of in-history injection.
      ...(edit?.useListPosition && { injection_position: 0 as const }),
      content: edit?.content ?? original.content,
      enabled: !definition.lockedOff.includes(identifier) && (edit?.enabled ?? defaults.get(identifier) ?? false),
    };
  });
  const scripts = structuredClone(data.extensions?.tavern_helper?.scripts ?? []);
  applyScriptPreferences(scripts, overrides?.scripts ?? {});
  const sampling: Sampling = {
    temperature: data.temperature,
    top_p: data.top_p,
    presence_penalty: data.presence_penalty,
    frequency_penalty: data.frequency_penalty,
    ...overrides?.sampling,
  };
  return { definition, raw, data, scripts, entries, sampling };
}
export function loadPreset(raw: string, definition: PresetDefinition, overrides?: PackageOverride) {
  const source = JSON.parse(raw) as PresetData;
  if (definition.id === xiajinId) {
    // Keep external packages and raw exports subject to the same exclusions as the built-in.
    const available = (item: { identifier: string }) => !xiajinExcludedIds.includes(item.identifier);
    if (source.prompts.some(p => !available(p)) || source.extensions?.tavern_helper
      || source.prompt_order.some(table => table.order.some(row => !available(row)))) {
      source.prompts = source.prompts.filter(available);
      for (const table of source.prompt_order) table.order = table.order.filter(available);
      delete source.extensions?.tavern_helper;
      raw = JSON.stringify(source);
    }
  }
  const data = resource.parse(source);
  // The package's tool preference is metadata. This version has no executable tools.
  if (definition.id === xiajinId) data.function_calling = false;
  return buildPreset(raw, definition, data, overrides);
}
export type LoadedPreset = ReturnType<typeof loadPreset>;

/** Apply editor changes to the already validated resource; typing never parses the large JSON again. */
export function applyPresetOverrides(base: LoadedPreset, overrides: PackageOverride) {
  return buildPreset(base.raw, base.definition, base.data, overrides);
}

// The script bridge keeps references to the arrays and to individual built-in prompts.
export function syncPromptView(target: PresetData, view: LoadedPreset) {
  const table = target.prompt_order.find(t => t.character_id === 100001)!;
  const rows = new Map(table.order.map(row => [row.identifier, row]));
  const prompts = new Map(target.prompts.map(p => [p.identifier, p]));
  const ordered = new Map(view.entries.map(p => [p.identifier, p]));
  const listed = new Set(view.data.prompt_order.find(t => t.character_id === 100001)!.order.map(row => row.identifier));
  const all = view.data.prompts.flatMap(p => {
    if (!listed.has(p.identifier)) return [p];
    const current = ordered.get(p.identifier);
    return current ? [current] : [];
  });
  all.push(...view.entries.filter(p => !listed.has(p.identifier)));
  const next = all.map(entry => {
    const item = prompts.get(entry.identifier) ?? { ...entry };
    if (entry.name === undefined) delete item.name;
    if (entry.prefix === undefined) delete item.prefix;
    return Object.assign(item, structuredClone(entry));
  });
  target.prompts.splice(0, target.prompts.length, ...next);
  table.order.splice(0, table.order.length, ...Array.from(ordered, ([identifier, entry]) =>
    Object.assign(rows.get(identifier) ?? { identifier }, { enabled: entry.enabled })));
}

/** 保留输入 JSON 的未识别字段与缺省形状。原件导出直接取 raw。 */
export function exportWithOverrides(raw: string, definition: PresetDefinition, overrides?: PackageOverride) {
  const view = loadPreset(raw, definition, overrides);
  if (definition.id === xiajinId && overrides) overrides = normalizeXiajinOverride(overrides);
  const output = JSON.parse(view.raw) as PresetData;
  Object.assign(output, overrides?.sampling);
  if (overrides?.entryOrder) syncPromptView(output, view);
  else {
    for (const p of output.prompts) {
      const edit = overrides?.entries[p.identifier];
      if (edit) Object.assign(p, edit);
      if (definition.lockedOff.includes(p.identifier)) p.enabled = false;
    }
    output.prompt_order.find(t => t.character_id === 100001)!.order.forEach((row, i) => {
      row.enabled = view.entries[i].enabled;
    });
  }
  if (output.extensions?.tavern_helper?.scripts) output.extensions.tavern_helper.scripts = view.scripts;
  return JSON.stringify(output);
}
