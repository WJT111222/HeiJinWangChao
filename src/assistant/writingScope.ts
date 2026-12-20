import { builtInPresets } from '../presets/library';
import type { LoadedPreset } from '../presets/package';
import { samplingFields } from '../presets/peintureSettings';
import { readPresetSettings } from '../presets/settings';
import { editablePrompt, promptManifest } from '../prompts/manifest';
import type { Settings } from '../ui/settings/model';
import { destination, matchesValue, type Directive } from './valueScope';

const modules = promptManifest.modules.filter(editablePrompt);
const normalize = (value: string) => value.normalize('NFKC').toLowerCase();
const restore = /恢复(?:官方|默认|内置|原版)|重置|还原|移除覆盖|删除覆盖|reset/i;
const turnOn = /开启|打开|启用|激活|勾选|开起来|enable/i;
const turnOff = /关闭|关掉|关上|停用|禁用|取消勾选|disable/i;
const sampling = /采样|温度|惩罚|temperature|top[ _-]?p|penalty/i;
const identifiers = (text: string): string[] => text.match(/[a-z0-9]+(?:[-_.][a-z0-9]+)*/gi) ?? [];
const subject = (text: string) => text.split(/改成|改为|替换为|设为|写成|覆盖为|内容是|内容为/)[0]
  .replace(/(改名|更名|命名)(?:为|成).*/, '$1');

// IDs take precedence over display labels, which may overlap across editions.
function promptTarget(text: string, id: string, settings: Settings) {
  const tokens = identifiers(text).filter(token => /^[a-z].*\./i.test(token));
  if (tokens.length) return tokens.includes(normalize(id));
  const named = modules.filter(module => normalize(module.title).split('(')[0].split(/[ :·]/)
    .some(part => part.length >= 3 && !['剧情风格', '剧情难度'].includes(part) && text.includes(part)));
  if (named.length) return named.some(module => module.id === id);
  if (text.includes('小剧场')) return id === 'theater.novel';
  const field = text.includes('人称') ? 'perspective' : /风格|文风/.test(text) ? 'style' : undefined;
  if (field && /当前|现用|正在使用/.test(text))
    return modules.find(module => module.id === id)?.toggle === field + ':' + settings.prompts[field];
  return true;
}

function presetTarget(text: string, id: string) {
  const tokens = identifiers(text);
  const exact = builtInPresets.filter(p => tokens.includes(p.id));
  if (exact.length) return exact.some(p => p.id === id);
  const edition = builtInPresets.filter(p => {
    const label = normalize(p.title).split('·')[1]?.trim().split(' ')[0];
    return label && tokens.includes(label);
  });
  if (edition.length) return edition.some(p => p.id === id);
  const family = builtInPresets.filter(p => text.includes(normalize(p.title).split('·')[0].trim()));
  if (family.length) return family.some(p => p.id === id);
  if (/当前|现用|已启用|正在使用/u.test(text)) {
    try {
      const saved = readPresetSettings();
      return saved.enabled && saved.selected === id;
    } catch { return false; }
  }
  return true;
}

function presetScope(clause: string, id: string, args: Record<string, unknown>) {
  const target = subject(clause);
  const entry = /词条|条目|槽位|entry/i.test(target);
  const text = normalize(entry || /改名|命名|更名|名称|名字/.test(target) ? target : clause);
  const setting = !/改名|命名|更名|名称|名字|内容|前缀/.test(text) && clause.match(/(?:设为|改为|调为|改成)\s*(开启|打开|启用|关闭|关掉|停用|禁用)\s*$/u)?.[1];
  const off = turnOff.test(setting || text);
  const on = turnOn.test(setting || text.replace(/已启用|取消勾选/g, ''));
  const native = /原生(?:正文|写作|模式)|native/i.test(text) || (off && !entry && !sampling.test(text));
  const switchMode = /切换|切到|换用|改用|切回|换回|换到|换成|选择|switch/i.test(text)
    || (!entry && !sampling.test(text) && (on || off || /使用|设为|改为/.test(text)));
  if (args.select && (!switchMode || native !== (id === 'native'))) return false;
  if (id === 'native') return !!args.select;
  if (!presetTarget(text, id)) return false;

  const keys = args.sampling;
  if (keys && typeof keys === 'object') {
    if (!sampling.test(text)) return false;
    const named = samplingFields.filter(({ key, label }) => text.includes(key) || text.includes(normalize(label)));
    if (named.length && Object.keys(keys).some(key => !named.some(field => field.key === key))) return false;
  }
  const entryEdit = ['enabled', 'name', 'content', 'position', 'reset'].some(key => args[key] !== undefined && !(key === 'reset' && !args[key]));
  if (!entryEdit) return true;

  // Treat explicit entry identifiers as targets, never words from the replacement text.
  const ids = identifiers(target).filter(token => (/[-_]|[a-z][A-Z]/.test(token)
    || /^[a-z]+$/i.test(token) && /词条|条目/.test(target) && !/^(?:id|preset|entry|top|p|temperature)$/i.test(token))
    && !builtInPresets.some(p => p.id === normalize(token)) && !samplingFields.some(f => f.key === token));
  if (ids.length && !ids.some(token => normalize(token) === normalize(String(args.entry)))) return false;
  if ((switchMode || sampling.test(text)) && !entry && !ids.length) return false;
  const rename = /改名|命名|更名|名称|名字|rename/i.test(text);
  const move = /位置|移动|移到|移至|上移|下移|排序|顺序|置顶|置底|第\s*\d+|position/i.test(text);
  const reset = restore.test(text);
  const content = /内容|前缀|文本|原文|改写|重写|润色|文案|content/i.test(text);
  if (args.reset && !reset || args.position !== undefined && !move || args.name !== undefined && !rename) return false;
  if (args.enabled !== undefined && !(args.enabled ? on : off)) return false;
  return args.content === undefined || content || !(rename || move || reset || on || off);
}

/** Only original player clauses reach here. A returned entry, prompt or tool description cannot grant more operations. */
export function permitsWriting(name: string, args: Record<string, unknown>, text: string, settings: Settings): boolean {
  if (typeof args.id !== 'string') return false;
  const id = args.id.replace(/^(?:preset|prompt):/, '');
  return text.split(/[，,。；;\n]/u).some(clause => {
    if (!clause.trim()) return false;
    if (name === 'prompt_edit') return !!args.reset === restore.test(subject(clause)) && promptTarget(normalize(subject(clause)), id, settings);
    return name === 'preset_edit' && presetScope(clause, id, args);
  });
}

type Patch = Record<string, unknown>;

function matchesEdit(args: Patch, clause: Directive, before?: LoadedPreset) {
  const target = destination(clause) ?? (clause.text.includes('清空') ? '' : undefined);
  if (target !== undefined && [args.text, args.name, args.content].some(value => value !== undefined && value !== target))
    return false;
  if (args.enabled !== undefined && matchesValue(clause, args.enabled) === false) return false;
  if (args.position !== undefined) {
    if (clause.text.includes('置顶')) return args.position === 1;
    if (clause.text.includes('置底')) return !before || args.position === before.entries.length;
    const index = before?.entries.findIndex(item => item.identifier === args.entry);
    const position = index !== undefined && index >= 0 ? index + 1 : undefined;
    // The entry editor numbers positions from one, so a move up decreases the number.
    const text = clause.text.replace('上移', '减少').replace('下移', '增加');
    if (matchesValue({ ...clause, text }, args.position, position) === false) return false;
  }
  if (args.sampling && typeof args.sampling === 'object') {
    for (const { key } of samplingFields) {
      const value = Reflect.get(args.sampling, key);
      if (value !== undefined && matchesValue(clause, value, before?.sampling[key]) === false) return false;
    }
  }
  return true;
}

export function permitsWritingEdit(name: string, args: Patch, clause: Directive, settings: Settings) {
  return permitsWriting(name, args, clause.text, settings) && matchesEdit(args, clause);
}

// An open-ended directive may cover a whole sampling patch. A more specific directive
// still applies to its own field. Recheck relative changes against the loaded package.
export function matchesWritingValues(name: string, args: Patch, clauses: readonly Directive[], settings: Settings, before?: LoadedPreset) {
  const check = (patch: Patch) => clauses.every(clause =>
    !permitsWriting(name, patch, clause.text, settings) || matchesEdit(patch, clause, before));
  if (args.sampling && typeof args.sampling === 'object') {
    for (const [key, value] of Object.entries(args.sampling))
      if (!check({ id: args.id, sampling: { [key]: value } })) return false;
  }
  return check({ ...args, sampling: undefined });
}
