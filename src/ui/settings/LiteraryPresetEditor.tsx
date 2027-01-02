import { entrySlot } from '../../presets/messages';
import { LiteraryEntries } from './LiteraryEntries';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import isEqual from 'lodash/isEqual';
import { Dialog } from '../Dialog';
import { resolveStoryPreset } from '../../presets/library';
import type { LoadedPreset, PackageOverride, PresetDefinition } from '../../presets/package';
import { applyPresetOverrides } from '../../presets/package';
import { scriptOrder } from '../../presets/scriptOrder';
import { samplingFields } from '../../presets/peintureSettings';
import { assistantView, readEditorOverride, storeEditorOverride } from '../../presets/tavern/hostState';
import { readPresetSettings } from '../../presets/settings';
import { listenForMode, ScriptButtons, ScriptStatusRows } from './TavernAssistant';
import './hulu-settings.css';
import type { ReactNode } from 'react';

const empty = (definition: PresetDefinition): PackageOverride => ({ version: definition.version, entries: {}, scripts: {} });
const entryName = (entry: LoadedPreset['entries'][number]) => {
  const name = (entry as typeof entry & { name?: unknown }).name;
  return typeof name === 'string' && name ? name : entry.identifier;
};

interface EditorProps {
  definition: PresetDefinition & { title: string; author: string };
  close(): void;
  grouped?: boolean;
  showEntries?: boolean;
  title?: string;
  eyebrow?: string;
  subtitle?: string;
  className?: string;
  syncChanges?: boolean;
  children?: (preset: LoadedPreset, edit: PackageOverride, update: (next: PackageOverride) => void) => ReactNode;
  reset?: (edit: PackageOverride) => PackageOverride;
  extra?: (edit: PackageOverride, update: (next: PackageOverride) => void) => ReactNode;
}

export default function LiteraryPresetEditor({ definition, close, title, eyebrow = '文学预设',
  subtitle = definition.version, grouped = false, showEntries = false, reset, extra, className, children, syncChanges }: EditorProps) {
  const [preset, setPreset] = useState<LoadedPreset>();
  const [base, setBase] = useState<PackageOverride>();
  const [edit, setEdit] = useState<PackageOverride>(() => empty(definition));
  const [ordering, setOrdering] = useState(!grouped || showEntries);
  const [search, setSearch] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const rows = useSyncExternalStore(assistantView.subscribe, assistantView.snapshot);
  const dirty = !isEqual(edit, base ?? empty(definition));
  const view = useMemo(() => grouped && preset ? applyPresetOverrides(preset, edit) : undefined, [grouped, preset, edit]);
  const scripts = useMemo(() => view ? scriptOrder(view.scripts) : [], [view]);
  const sections = useMemo(() => {
    if (!view) return [];
    const groups: { key: string; title: string; entries: LoadedPreset['entries'] }[] = [{ key: 'base', title: '基础', entries: [] }];
    for (const entry of view.entries) {
      if (entry.identifier.startsWith('sep-')) groups.push({ key: entry.identifier, title: entryName(entry), entries: [] });
      else groups[groups.length - 1].entries.push(entry);
    }
    return groups.filter(group => group.entries.length > 0);
  }, [view]);

  useEffect(() => {
    let active = true;
    void resolveStoryPreset({ definition }).then(pack => {
      if (!active) return;
      const saved = readEditorOverride(definition.id);
      setPreset(pack);
      setBase(saved);
      setEdit(structuredClone(saved?.version === definition.version ? saved : empty(definition)));
      if (saved && saved.version !== definition.version) setMessage('旧版编辑设置未加载，可重新保存当前版本。');
    }).catch(error => { if (active) setMessage(String(error)); });
    return () => { active = false; };
  }, [definition]);

  useEffect(() => {
    if (!syncChanges || !preset) return;
    return listenForMode(() => {
      try {
        const saved = readPresetSettings().packages[definition.id];
        if (isEqual(saved, base)) return;
        if (dirty || saving) {
          setMessage('另一页面已更新配置。已保留本页草稿，重新打开可读取最新设置。');
          return;
        }
        const next = saved ?? empty(definition);
        applyPresetOverrides(preset, next);
        setBase(saved);
        setEdit(structuredClone(next));
        setMessage('已同步另一页面的设置。');
      } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error));
      }
    });
  }, [syncChanges, preset, definition, base, dirty, saving]);

  function update(next: PackageOverride) {
    setEdit(next);
    setMessage('');
  }
  function updateEntry(id: string, change: { enabled?: boolean; content?: string }) {
    update({ ...edit, entries: { ...edit.entries, [id]: { ...edit.entries[id], ...change } } });
  }
  async function save() {
    if (!preset || saving) return;
    setSaving(true);
    try {
      applyPresetOverrides(preset, edit);
      const next = structuredClone(edit);
      const write = () => storeEditorOverride(definition.id, base, next);
      const reload = navigator.locks ? await navigator.locks.request('heijin.story-presets.mode', write) : write();
      setBase(next);
      setEdit(structuredClone(next));
      setMessage('已保存，下次生成生效。');
      if (reload) location.reload();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }
  const filtered = sections.map(group => ({ ...group, entries: group.entries.filter(entry =>
    !search || `${entryName(entry)} ${entry.identifier}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())) }))
    .filter(group => group.entries.length > 0);

  return <Dialog paperPalette title={title ?? definition.title + (grouped ? '设置' : ' · 词条与排序')} eyebrow={eyebrow} subtitle={subtitle} tone="paper"
    className={['hulu-panel', !grouped && 'literary-panel', className].filter(Boolean).join(' ')} mobileVariant="sheet" sheetFull fitVisualViewport
    onClose={() => { if (!dirty || window.confirm('放弃本次未保存的调整？')) close(); }}>
    <div className="hulu-settings">
      {grouped && <p>编辑本预设的条目与脚本。模型渠道和输出预算使用黑金王朝的连接设置。</p>}
      {message && <p role="status">{message}</p>}
      {!preset ? <p>正在载入预设…</p> : <>
        {extra?.(edit, update)}
        {grouped && <div className="hulu-toolbar">
          <button type="button" aria-pressed={ordering} onClick={() => setOrdering(!ordering)}>{ordering ? '返回分组编辑' : '词条与排序'}</button>
        </div>}
        {children ? children(preset, edit, update) : ordering ? <LiteraryEntries preset={preset} edit={edit} change={update}/> : <>
        <div className="hulu-toolbar">
          <label>查找条目 <input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
          <span>已启用 {view?.entries.filter(entry => entry.enabled && !entry.identifier.startsWith('sep-')).length} 项</span>
        </div>
        <div className="hulu-sections">
          {filtered.map(group => <section key={group.key}>
            <h3>{group.title}</h3>
            {group.entries.map(entry => <div className="hulu-entry" key={entry.identifier}>
              <label className="hulu-toggle"><input type="checkbox" checked={entry.enabled} disabled={definition.lockedOff.includes(entry.identifier)}
                onChange={event => updateEntry(entry.identifier, { enabled: event.target.checked })} />
                <span>{entryName(entry)}</span></label>
              {!entry.marker && !entrySlot(entry.identifier) && !definition.lockedOff.includes(entry.identifier) && <details><summary>编辑内容</summary>
                <textarea aria-label={`${entryName(entry)}内容`} rows={7} value={entry.content}
                  onChange={event => updateEntry(entry.identifier, { content: event.target.value })} />
              </details>}
            </div>)}
          </section>)}
        </div>
        </>}
        {grouped && <section className="hulu-options">
          <h3>采样设置</h3>
          <PresetSampling preset={preset} edit={edit} update={update}/>
          <h3>预设脚本</h3>
          {scripts.map(script => <label className="hulu-toggle" key={script.id}>
            <input type="checkbox" checked={script.enabled} onChange={event => update({ ...edit,
              scripts: { ...edit.scripts, [script.id]: { ...edit.scripts[script.id], enabled: event.target.checked } } })} />
            <span>{script.name}</span>
          </label>)}
          <ScriptButtons />
          <ScriptStatusRows rows={rows} />
        </section>}
        <div className="hulu-actions">
          {(grouped || children) && <button type="button" onClick={() => update(reset?.(edit) ?? empty(definition))}>恢复预设默认</button>}
          <button type="button" className="primary" disabled={!dirty || saving} onClick={() => void save()}>保存调整</button>
        </div>
      </>}
    </div>
  </Dialog>;
}

export function PresetSampling({ preset, edit, update }: {
  preset: LoadedPreset;
  edit: PackageOverride;
  update(next: PackageOverride): void;
}) {
  return <div className="hulu-sampling">{samplingFields.map(field => <label key={field.key}>{field.label}
    <input type="number" step="0.01" min={field.min} max={field.max}
      value={edit.sampling?.[field.key] ?? preset.sampling[field.key] ?? ''}
      onChange={event => {
        const n = event.target.valueAsNumber;
        if (Number.isFinite(n) && n >= field.min && n <= field.max)
          update({ ...edit, sampling: { ...edit.sampling, [field.key]: n } });
      }} />
  </label>)}</div>;
}
