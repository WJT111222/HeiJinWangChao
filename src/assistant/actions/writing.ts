import isEqual from 'lodash/isEqual';
import { z } from 'zod';
import { builtInPresets, resolveStoryPreset } from '../../presets/library';
import { presetMacros } from '../../presets/macros';
import { menu } from '../../presets/meowssiah/config';
import { isOracleId } from '../../presets/meowssiah/versions';
import { menu as menu219 } from '../../presets/meowssiah219/config';
import { oracle219Id } from '../../presets/meowssiah219/definition';
import { entrySlot } from '../../presets/messages';
import { applyPresetOverrides, packageOverride, type LoadedPreset, type PackageOverride } from '../../presets/package';
import {
  checkSelection, controlsFor, editFixedLengthText, editorProfile, emptyOverride, fixedLengthId, isPeinture, samplingFields, toggleEntry,
} from '../../presets/peintureSettings';
import { nativeDeliveryId, readPresetSettings, storyMode } from '../../presets/settings';
import {
  hostNeedsRefresh, selectPresetOnRefresh, storeEditorOverride, withStoryModeLock,
} from '../../presets/tavern/hostState';
import { readPromptResource } from '../../prompts/loader';
import { editablePrompt, promptManifest } from '../../prompts/manifest';
import { parsePromptScheme, promptOverride, promptOverridesKey, savePromptOverrides } from '../../prompts/overrides';
import { readDocument } from '../../services/local/documents';
import { settingsKey, SettingsSchema } from '../../ui/settings/model';
import { type ActionContext, type Change, operation } from '../actions';
import { delegation } from '../delegation';
import { defineTool, type AssistantTool } from '../tools';
import type { Directive } from '../valueScope';
import { matchesWritingValues } from '../writingScope';
import { presetEdit, promptEdit } from './writing/assistantKnowledge';

const promptInput = z.strictObject({ id: z.string(), text: z.string().optional(), reset: z.boolean().optional() });
const presetInput = z.strictObject({
  id: z.string(), entry: z.string().optional(), enabled: z.boolean().optional(), name: z.string().optional(),
  content: z.string().optional(), position: z.int().positive().optional(), reset: z.boolean().optional(),
  sampling: packageOverride.shape.sampling, select: z.boolean().optional(),
});
type Edit = z.output<typeof presetInput>;

function capture<T>(read: () => T) {
  try { return read(); } catch { return undefined; }
}

function overrides() {
  return parsePromptScheme(JSON.parse(localStorage.getItem(promptOverridesKey) ?? 'null'));
}

function promptWriter(ctx: ActionContext, clauses: readonly Directive[] | undefined) {
  const baseline = capture(overrides);
  let legacy = ctx.settings().theaterPrompt;
  return defineTool(promptEdit, promptInput, async (args, signal) => {
    const id = args.id.replace(/^prompt:/, '');
    const meta = promptManifest.modules.find(item => item.id === id && editablePrompt(item));
    const title = '提示词 · ' + (meta?.title ?? id);
    const fail = (detail: string) => operation(title, 'failed', [], detail);
    if (!meta || !baseline) return fail('模块不可编辑或原覆盖配置无法读取。');
    if (!!args.reset === (args.text !== undefined)) return fail('请指定新文本或恢复默认。');
    if (clauses && !matchesWritingValues(promptEdit.id, args, clauses, ctx.settings())) return fail('提示词内容与玩家指定的文本不一致。');
    const changes: Change[] = [];
    let written = false;
    try {
      const original = await readPromptResource(id);
      const commit = () => {
        signal.throwIfAborted();
        const next = overrides();
        const before = promptOverride(id, next);
        const theater = id === 'theater.novel';
        const base = theater ? readDocument(localStorage, settingsKey, SettingsSchema) ?? ctx.settings() : undefined;
        if (before !== promptOverride(id, baseline) || (base && base.theaterPrompt !== legacy))
          return fail('该模板已在其他页面修改，请重新读取。');
        if (base && args.reset && legacy !== undefined) {
          const updated = ctx.saveSettings({ ...base, theaterPrompt: undefined }, base);
          if (updated.theaterPrompt !== undefined) return fail('未能移除旧版小剧场模板。');
          changes.push({ path: '/settings/theaterPrompt', before: legacy, after: undefined });
          legacy = undefined;
        }
        if (before !== args.text) {
          if (args.reset) delete next[id];
          else next[id] = args.text!;
          savePromptOverrides(next);
          written = true;
          if (promptOverride(id, overrides()) !== args.text)
            return operation(title, 'unknown', changes, '覆盖已提交，但复读不一致。请重新核实。');
          if (args.reset) delete baseline[id];
          else baseline[id] = args.text!;
          changes.push({ path: '/prompts/' + id, before: before ?? (theater ? legacy : undefined) ?? original,
            after: args.text ?? original });
        }
        return operation(title, changes.length ? 'applied' : 'unchanged', changes,
          args.reset ? '已核实当前模块恢复官方默认。' : '已核实玩家覆盖。具体采用情况依模块适用条件而定。', [id]);
      };
      return await (globalThis.navigator?.locks ? navigator.locks.request(promptOverridesKey, commit) : commit());
    } catch {
      return operation(title, written ? 'unknown' : changes.length ? 'partial' : 'failed', changes,
        written ? '覆盖已提交，复读失败。' : '未能读取或保存模板覆盖。');
    }
  });
}

// Follow the same linked switches and dynamic-slot semantics as the literary entry editor.
function editedPackage(stock: LoadedPreset, previous: LoadedPreset, expected: PackageOverride | undefined, args: Edit) {
  let edit = expected ? structuredClone(expected) : emptyOverride(stock);
  const id = stock.definition.id;
  const key = args.entry;
  if (args.sampling) {
    const sampling = { ...edit.sampling };
    for (const { key } of samplingFields) {
      const value = args.sampling[key];
      if (value === undefined) continue;
      if (value === stock.sampling[key]) delete sampling[key];
      else sampling[key] = value;
    }
    if (Object.keys(sampling).length) edit.sampling = sampling;
    else delete edit.sampling;
  }
  if (!key) return edit;
  const original = stock.entries.find(row => row.identifier === key);
  const index = previous.entries.findIndex(row => row.identifier === key);
  const row = previous.entries[index];
  if (!row) throw new Error('条目不在当前列表中。');
  const enabled = args.reset ? original?.enabled : args.enabled;
  if (enabled !== undefined) {
    if (stock.definition.lockedOff.includes(key) && enabled) throw new Error('原版已停用该条目。');
    if (isPeinture(id) && controlsFor(id).sections.some(group => group.ids.includes(key))) {
      edit = toggleEntry(stock, edit, key, enabled);
    } else {
      if (enabled && isOracleId(id)) {
        const options = id === oracle219Id ? menu219 : menu;
        const radio = options.find(item => item.id === key && item.kind === 'radio');
        if (radio) for (const item of options.filter(item => item.group === radio.group))
          edit.entries[item.id] = { ...edit.entries[item.id], enabled: false };
      }
      edit.entries[key] = { ...edit.entries[key], enabled };
    }
  }
  const fixed = isPeinture(id) && editorProfile(id).fixedLength && key === fixedLengthId;
  if (args.reset) {
    if (!original) throw new Error('自定义条目没有内置原文。');
    if (fixed) delete edit.peintureLength;
    if (edit.entries[key]?.useListPosition) edit.entries[key] = { useListPosition: true };
    else delete edit.entries[key];
  } else {
    if (args.content !== undefined) {
      if (row.marker || entrySlot(key) !== undefined) edit.entries[key] = { ...edit.entries[key], prefix: args.content };
      else {
        if (isPeinture(id)) presetMacros('玩家', '人物').expand(args.content);
        if (fixed) edit = editFixedLengthText(stock, edit, args.content);
        else edit.entries[key] = { ...edit.entries[key], content: args.content };
      }
    }
    if (args.name !== undefined) edit.entries[key] = { ...edit.entries[key], name: args.name };
  }
  if (args.position !== undefined && args.position !== index + 1) {
    const order = previous.entries.map(item => item.identifier);
    if (args.position > order.length) throw new Error('条目位置超出列表。');
    order.splice(index, 1);
    order.splice(args.position - 1, 0, key);
    if (isEqual(order, stock.entries.map(item => item.identifier))) {
      delete edit.entryOrder;
      for (const [key, row] of Object.entries(edit.entries)) if (row.useListPosition) {
        delete row.useListPosition;
        if (!Object.keys(row).length) delete edit.entries[key];
      }
    } else {
      edit.entryOrder = order;
      if (row.injection_position === 1) edit.entries[key] = { ...edit.entries[key], useListPosition: true };
    }
  }
  if (isPeinture(id)) checkSelection(stock, edit);
  return edit;
}

function packageDiff(before: LoadedPreset, after: LoadedPreset, entry?: string) {
  const path = '/presets/' + before.definition.id + '/';
  const changes: Change[] = [];
  function compare(key: string, a: unknown, b: unknown) {
    if (!isEqual(a, b)) changes.push({ path: path + key, before: a, after: b });
  }
  compare('sampling', before.sampling, after.sampling);
  const old = new Map(before.entries.map((row, index) => [row.identifier, { row, index }]));
  after.entries.forEach((row, index) => {
    const prior = old.get(row.identifier)!;
    const base = 'entries/' + row.identifier + '/';
    for (const field of ['enabled', 'name', 'content', 'prefix', 'injection_position'] as const)
      compare(base + field, prior.row[field], row[field]);
    if (row.identifier === entry) compare(base + 'position', prior.index + 1, index + 1);
  });
  return changes;
}

function presetWriter(ctx: ActionContext, clauses: readonly Directive[] | undefined) {
  const baseline = capture(readPresetSettings);
  return defineTool(presetEdit, presetInput, async (args, signal) => {
    const id = args.id.replace(/^preset:/, '');
    const definition = builtInPresets.find(item => item.id === id);
    const title = '文学预设 · ' + (definition?.title ?? id);
    const fail = (detail: string) => operation(title, 'failed', [], detail);
    if (!baseline) return fail('无法确认原配置，未更改文学预设。');
    const fields = args.enabled !== undefined || args.name !== undefined || args.content !== undefined;
    if ((fields || args.position || args.reset) && !args.entry) return fail('请指定条目 ID。');
    if (args.reset && fields) return fail('请指定编辑值或恢复默认。');
    const editing = fields || args.position !== undefined || args.reset || args.sampling;
    if (!definition && !(id === 'native' && args.select && !editing)) return fail('找不到对应预设。');
    if (!editing && !args.select) return fail('未指定要保存的改动。');
    const expectedMode = capture(() => storyMode(baseline));
    if (expectedMode === undefined) return fail('当前正文预设配置无法识别。');
    const wanted = args.select ? definition?.id ?? null : expectedMode;
    const expected = baseline.packages[id];
    let next = expected;
    const changes: Change[] = [];
    if (wanted !== expectedMode) changes.push({ path: '/presets/selected', before: expectedMode, after: wanted });
    if (definition && editing) {
      try {
        const stock = await resolveStoryPreset({ definition });
        signal.throwIfAborted();
        const before = expected ? applyPresetOverrides(stock, expected) : stock;
        if (clauses && !matchesWritingValues(presetEdit.id, args, clauses, ctx.settings(), before))
          return fail('词条或采样参数与玩家指定的目标值或调整方向不一致。');
        next = editedPackage(stock, before, expected, args);
        const after = await resolveStoryPreset({ definition, overrides: next });
        const diff = packageDiff(before, after, args.entry);
        if (diff.length) changes.push(...diff);
        else if (args.reset && args.entry && expected?.entries[args.entry] && !isEqual(expected.entries[args.entry], next.entries[args.entry]))
          changes.push({ path: '/presets/' + id + '/entries/' + args.entry, before: expected.entries[args.entry], after: next.entries[args.entry] });
        else next = expected;
      } catch {
        return fail('预设、条目或采样配置不适用于当前版本，请核对条目、位置、互斥选项与模板。');
      }
    }
    let submitted = false;
    try {
      return await withStoryModeLock(() => {
        signal.throwIfAborted();
        const current = readPresetSettings();
        if (storyMode(current) !== expectedMode || !isEqual(current.packages[id], expected))
          return fail('预设或条目已在其他页面修改，请重新读取。');
        if (wanted === expectedMode && isEqual(expected, next))
          return operation(title, 'unchanged', [], '已核实配置，无需改动。');
        submitted = true;
        let synced = true;
        try {
          if (wanted !== expectedMode || (wanted === id && hostNeedsRefresh(wanted)))
            selectPresetOnRefresh(wanted, expectedMode, { expected, next });
          else storeEditorOverride(id, expected, next);
        } catch {
          // The editor publishes to the live script host after persisting. Check disk even when that step fails.
          synced = false;
        }
        const saved = readPresetSettings();
        if (storyMode(saved) !== wanted || !isEqual(saved.packages[id], next))
          return synced ? operation(title, 'unknown', [], '已提交，复读不一致。请重新核实。')
            : fail('未能保存，请核对其他页面的修改及生成状态。');
        baseline.enabled = saved.enabled;
        baseline.selected = saved.selected;
        if (wanted !== nativeDeliveryId) delete baseline.packages[nativeDeliveryId];
        if (next) baseline.packages[id] = next;
        if (!synced) return operation(title, 'partial', changes, '已核实保存值，本页运行状态同步异常，请刷新后复查。', [id]);
        return operation(title, 'applied', changes, hostNeedsRefresh(wanted)
          ? '已保存并复读。请在完成本次对话后刷新页面，确认生效状态。'
          : wanted === id || args.select ? '已保存并复读，供后续正文使用。' : '已保存并复读，该预设当前未选用。', [id]);
      });
    } catch {
      return submitted ? operation(title, 'unknown', [], '已提交，复读时失败。') : fail('未能保存，请核对其他页面的修改及生成状态。');
    }
  });
}

export function writingActions(ctx: ActionContext, grant: ReturnType<typeof delegation> | null = delegation(ctx.question)): AssistantTool[] {
  return [promptWriter(ctx, grant?.writingClauses(promptEdit.id)), presetWriter(ctx, grant?.writingClauses(presetEdit.id))];
}
