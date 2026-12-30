import { z } from 'zod';
import { packageOverride, peintureLengthPreference, type LoadedPreset, type PackageOverride } from './package';
import wave1228 from './resources/peinture-1228-manifest.json';
import {
  applySchemeChoices, checkSelection, controlsFor, editFixedLength, editFixedLengthText,
  editorProfile, enabled, fixedLengthId, fixedLengthPreference, isPeinture, missingStreamEntries,
} from './peintureSettings';

const schemeSchema = z.object({
  format: z.literal('wave-console-scheme'),
  version: z.literal(1),
  family: z.literal('wave-1103-dame'),
  name: z.string().trim().min(1).max(80),
  createdAt: z.string().optional(),
  peintureLength: peintureLengthPreference.optional().catch(undefined),
  // Keep v1 prompts portable. Custom entries and their order belong to the originating edition.
  layout: packageOverride.pick({ version: true, entries: true, entryOrder: true })
    .extend({ presetId: z.string(), version: z.string().optional() })
    // A partial export can identify 1228 without enough information to restore a layout.
    .or(z.object({ presetId: z.literal(wave1228.id) })
      .transform(({ presetId }) => ({ presetId, version: undefined, entries: {}, entryOrder: undefined })))
    .optional().catch(undefined),
  prompts: z.array(z.object({
    id: z.string().min(1).max(150), enabled: z.boolean(), content: z.string().max(1000000),
  })).max(500),
}).refine(s => new Set(s.prompts.map(p => p.id)).size === s.prompts.length, '方案包含重复条目');

export type PeintureScheme = z.infer<typeof schemeSchema>;
export function parseScheme(value: unknown) {
  const parsed = schemeSchema.safeParse(value);
  if (!parsed.success) throw new Error('浪潮方案格式、名称或条目无效。');
  return parsed.data;
}

function editableIds(presetId: string, entryOrder?: string[]) {
  const order = entryOrder && new Set(entryOrder);
  return new Set(controlsFor(presetId).sections.flatMap(s => s.ids).filter(id => !order || order.has(id)));
}

export function snapshotScheme(preset: LoadedPreset, edits: PackageOverride, name: string) {
  const ids = editableIds(preset.definition.id, edits.entryOrder);
  const entries: PackageOverride['entries'] = {};
  for (const [id, row] of Object.entries(edits.entries)) {
    if (!ids.has(id)) entries[id] = row;
    else if (row.name !== undefined) entries[id] = { name: row.name };
  }
  return parseScheme({ format: 'wave-console-scheme', version: 1, family: 'wave-1103-dame', name,
    createdAt: new Date().toISOString(),
    layout: { presetId: preset.definition.id, version: edits.version, entries, entryOrder: edits.entryOrder },
    ...(editorProfile(preset.definition.id).fixedLength && { peintureLength: fixedLengthPreference(preset, edits) }),
    prompts: preset.entries.filter(row => ids.has(row.identifier))
      .map(row => ({ id: row.identifier, enabled: enabled(preset, edits, row.identifier),
        content: edits.entries[row.identifier]?.content ?? row.content })) });
}

export function matchingLayout(preset: LoadedPreset, scheme: PeintureScheme) {
  const { layout } = scheme;
  return layout?.presetId === preset.definition.id && layout.version === preset.definition.version ? layout : undefined;
}

// Preview and import use the same intersection, including deletions on both sides.
export function schemeScope(preset: LoadedPreset, edits: PackageOverride, scheme: PeintureScheme) {
  const { id } = preset.definition;
  const layout = matchingLayout(preset, scheme);
  const from1228 = scheme.layout?.presetId === wave1228.id;
  const switchesOnly = !layout && (from1228 || id === wave1228.id);
  const source = switchesOnly && scheme.layout && isPeinture(scheme.layout.presetId)
    ? editableIds(scheme.layout.presetId, scheme.layout.entryOrder) : undefined;
  const ids = editableIds(id, layout ? layout.entryOrder : edits.entryOrder);
  const entries = scheme.prompts.filter(p => ids.has(p.id) && (!source || source.has(p.id)));
  return { entries, switchesOnly, from1228 };
}

export function applyScheme(preset: LoadedPreset, edits: PackageOverride, scheme: PeintureScheme,
  { includeContent = false } = {}) {
  const layout = matchingLayout(preset, scheme);
  const target = { ...edits };
  if (layout) {
    target.entries = layout.entries;
    if (layout.entryOrder) target.entryOrder = layout.entryOrder;
    else delete target.entryOrder;
  }
  const { entries, switchesOnly, from1228 } = schemeScope(preset, edits, scheme);
  const choices = new Map(entries.map(row => [row.id, row.enabled]));
  const result = applySchemeChoices(preset, target, choices, from1228);
  let next = result.edits;
  // Restoring a layout must not silently reinsert a deleted prerequisite to enable this style.
  if (layout && edits.entryOrder) {
    const missing = missingStreamEntries(preset, next, edits.entryOrder);
    if (missing) throw new Error(missing);
  }
  const fixedLength = editorProfile(preset.definition.id).fixedLength;
  const contentRows = switchesOnly && !includeContent ? [] : entries;
  for (const row of contentRows) {
    if (!switchesOnly && fixedLength && row.id === fixedLengthId && scheme.peintureLength) {
      next = editFixedLength(preset, next, { ...scheme.peintureLength,
        manual: scheme.peintureLength.manual ?? fixedLengthPreference(preset, edits).manual });
    } else {
      if (fixedLength && row.id === fixedLengthId) next = editFixedLengthText(preset, next, row.content);
      next.entries[row.id] = { ...next.entries[row.id], content: row.content };
    }
  }
  checkSelection(preset, next);
  return { edits: next, notices: result.notices, applied: entries.length, skipped: scheme.prompts.length - entries.length };
}
