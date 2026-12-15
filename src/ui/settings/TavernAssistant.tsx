import { useEffect, useState, useSyncExternalStore } from 'react';
import type { KeyboardEvent } from 'react';
import { builtInPresets, presetConsole } from '../../presets/library';
import { entryEditorDescription, presetSeries, seriesOfPreset } from '../../presets/families';
import { nativeDeliveryId, presetSettingsKey, readPresetSettings, storyMode } from '../../presets/settings';
import { assistantView, hostNeedsRefresh, pressScriptButton, switchPreset, type ScriptInstance } from '../../presets/tavern/hostState';
import './story-preset-cards.css';

const series = presetSeries(builtInPresets);

export function ScriptStatusRows({ rows }: { rows: ScriptInstance[] }) {
  return <>{rows.map(row => <details key={row.id}><summary>{row.name} · {row.status}</summary>
    {row.edition && <p>{row.edition}</p>}
    {row.error && <p role="alert">{row.error}</p>}
    {Object.entries(row.phases).map(([key,value]) => <p key={key}>{key} · {value}</p>)}
  </details>)}</>;
}

export function ScriptButtons() {
  const rows = useSyncExternalStore(assistantView.subscribe, assistantView.snapshot);
  const [error, setError] = useState('');
  return <>{rows.filter(r => r.status === '已初始化').flatMap(row => row.buttons.map(b =>
    <button type="button" key={JSON.stringify([row.id,b.name])} onClick={() => {
      setError(''); void pressScriptButton(row.id,b.name).catch(e => setError(String(e)));
    }}>{b.name}</button>))}{error && <span role="alert">{error}</span>}</>;
}
function storedMode() {
  try { return storyMode(readPresetSettings()) ?? ''; } catch { return undefined; }
}
export function listenForMode(change: () => void) {
  const listener = (event: StorageEvent) => {
    if (event.storageArea === localStorage && (event.key === presetSettingsKey || event.key === null)) change();
  };
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}
type EditorProps = { dirty: boolean; onDirtyChange?: (changed: boolean) => void };
export function TavernAssistant({ dirty, onDirtyChange }: EditorProps) {
  const mode = useSyncExternalStore(listenForMode, storedMode);
  return <ModeSettings key={mode ?? 'invalid'} mode={mode} dirty={dirty} onDirtyChange={onDirtyChange}/>;
}
function ModeSettings({ mode, dirty, onDirtyChange }: EditorProps & { mode?: string }) {
  const recovery = new URLSearchParams(location.search).get('safe') === '1';
  const reset = recovery && mode === undefined;
  const active = mode === nativeDeliveryId ? '' : mode || '';
  const [selected, setSelected] = useState(active);
  const [native, setNative] = useState(mode === nativeDeliveryId);
  const target = selected || (native ? nativeDeliveryId : '');
  const currentSeries = selected ? seriesOfPreset(series, selected) : undefined;
  const displayName = (id: string, nativeMode: boolean) => {
    const family = id ? seriesOfPreset(series, id) : undefined;
    return family ? `${family.name} · ${family.versions.find(version => version.id === id)?.label ?? id}`
      : nativeMode ? '王朝原生正文 · 防截断破甲模式' : '王朝原生正文';
  };
  const changed = mode !== undefined && target !== mode;
  const savedName = displayName(active, mode === nativeDeliveryId);
  const targetName = displayName(selected, native);
  const selectSeries = (id: string) => {
    const next = series.find(item => item.id === id);
    setSelected(next ? (currentSeries?.id === id ? selected : next.versions[0].id) : '');
    if (next) setNative(false);
  };
  const moveSeries = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const buttons = event.currentTarget.closest('[role="radiogroup"]')?.querySelectorAll<HTMLButtonElement>(':scope > .story-preset-card > .story-preset-row');
    const next = (index + (event.key === 'ArrowDown' ? 1 : -1) + series.length + 1) % (series.length + 1);
    selectSeries(next ? series[next - 1].id : '');
    requestAnimationFrame(() => buttons?.[next]?.focus());
  };
  useEffect(() => { onDirtyChange?.(mode !== undefined && target !== mode); }, [mode, target, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const stale = !recovery && mode !== undefined && hostNeedsRefresh(mode || null);
  const [error, setError] = useState('');
  const rows = useSyncExternalStore(assistantView.subscribe, assistantView.snapshot);
  return <section className="story-preset-panel">
    <div className="story-preset-scroll">
      <p className="story-preset-lead">文学预设会接管正文的文风、篇幅和人称；变量、世界和记忆仍由王朝处理。选好后点底部「保存预设并刷新」生效。</p>
      <div className="story-preset-list" role="radiogroup" aria-label="正文预设">
        <article className="story-preset-card" data-selected={!currentSeries || undefined}>
          <button type="button" className="story-preset-row" role="radio" aria-checked={!currentSeries} aria-label="王朝原生正文"
            onClick={() => selectSeries('')} onKeyDown={event => moveSeries(event, 0)}>
            <span className="story-preset-seal" aria-hidden="true">王</span>
            <span className="story-preset-copy"><strong>王朝原生正文</strong><small>不使用文学预设</small></span>
            <span className="story-preset-side"><span className="story-preset-pick">{native ? '防截断破甲模式' : ''}</span><span className="story-preset-dot" aria-hidden="true"/></span>
          </button>
          <div className="story-preset-more" aria-hidden={Boolean(currentSeries)} inert={Boolean(currentSeries)}><div><div className="story-preset-inner">
            {!currentSeries && <>
              <label className="toggle"><input type="checkbox" checked={native && !active && !selected}
                disabled={Boolean(active || selected) || recovery || mode === undefined}
                onChange={event => setNative(event.target.checked)}/>防截断破甲模式</label>
              <p className="story-preset-hint">{active || selected ? '使用文学预设时此模式关闭。关闭预设后可手动开启。' : '开启后，正文生成会使用防截断破甲模式。'}</p>
            </>}
          </div></div></div>
        </article>
        {series.map((item, seriesIndex) => {
          const checked = currentSeries?.id === item.id;
          const consoleLabel = checked && presetConsole(selected) ? item.settingsLabel : undefined;
          const version = item.versions.find(value => value.id === selected);
          return <article key={item.id} className="story-preset-card" data-selected={checked || undefined}>
            <button type="button" className="story-preset-row" role="radio" aria-checked={checked} aria-label={item.name}
              onClick={() => selectSeries(item.id)} onKeyDown={event => moveSeries(event, seriesIndex + 1)}>
              <span className="story-preset-seal" aria-hidden="true">{item.seal}</span>
              <span className="story-preset-copy"><strong>{item.name}</strong><small>{item.author && <span>作者：{item.author}</span>}<span>{item.versions.length} 个版本</span></small></span>
              <span className="story-preset-side"><span className="story-preset-pick">{checked ? version?.label : ''}</span><span className="story-preset-dot" aria-hidden="true"/></span>
            </button>
            <div className="story-preset-more" aria-hidden={!checked} inert={!checked}><div><div className="story-preset-inner">
              <div className="story-preset-label">选择版本</div>
              <div className="story-preset-versions" role="radiogroup" aria-label="预设版本">
                {item.versions.map((choice, index) => <label key={choice.id} className="story-preset-version" data-selected={selected === choice.id || undefined}>
                  <input type="radio" name={`story-version-${item.id}`} value={choice.id} checked={selected === choice.id}
                    aria-label={`${choice.label}${index === 0 && item.versions.length > 1 ? ' 最新' : ''}`}
                    onChange={() => setSelected(choice.id)} onKeyDown={event => {
                      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                      event.preventDefault();
                      const next = (index + (event.key === 'ArrowRight' ? 1 : -1) + item.versions.length) % item.versions.length;
                      const group = event.currentTarget.closest('[role="radiogroup"]');
                      setSelected(item.versions[next].id);
                      requestAnimationFrame(() => group?.querySelectorAll<HTMLInputElement>('input[type="radio"]')[next]?.focus());
                    }}/>
                  <span>{choice.label}{index === 0 && item.versions.length > 1 && <em>最新</em>}</span>
                </label>)}
              </div>
              <div className="story-preset-feature"><span>{consoleLabel ? item.settingsDescription : entryEditorDescription}</span>
                <div className="story-preset-actions">
                  <button type="button" disabled={active !== selected || recovery}
                    onClick={() => window.dispatchEvent(new Event('heijin:open-preset-entries'))}>编辑词条</button>
                  {consoleLabel && <button type="button" disabled={active !== selected || recovery}
                    onClick={() => window.dispatchEvent(new Event('heijin:open-preset-settings'))}>{consoleLabel}</button>}
                </div>
              </div>
            </div></div></div>
          </article>;
        })}
      </div>
      {stale && <p role="status">正文设置已在另一页面更改，请保存并刷新后生成。</p>}
      {dirty && <p>请先保存当前设置。</p>}
      {error && <p role="alert">{error}</p>}
      {recovery && <p>恢复模式：脚本已停用。</p>}
      <ScriptStatusRows rows={rows}/>
    </div>
    <footer className="story-preset-save">
      <div className="story-preset-state" data-dirty={changed || undefined} role="status">
        <span>{changed ? `未保存：将切换为 ${targetName}` : `当前：${savedName}`}</span>
      </div>
      <button type="button" className="primary" disabled={(!reset && !stale && target === mode) || dirty || (!reset && mode === undefined)} onClick={async () => {
        try { await switchPreset(target || null, reset, mode || null); } catch (e) { setError(e instanceof Error ? e.message : '保存失败'); }
      }}>{reset ? '重置损坏的预设配置并刷新' : '保存预设并刷新'}</button>
    </footer>
  </section>;
}
