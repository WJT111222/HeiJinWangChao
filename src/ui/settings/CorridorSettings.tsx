import { useEffect, useId, useRef } from 'react';
import type { PackageOverride } from '../../presets/package';
import type { builtInPresets } from '../../presets/library';
import { corridorEdits, corridorScript, type CorridorPreferences } from '../../presets/corridor/config';
import latest from '../../presets/corridor/manifest-091-3.json';
import LiteraryPresetEditor from './LiteraryPresetEditor';

function CorridorControls({ edit, update, open }: {
  edit: PackageOverride; update: (next: PackageOverride) => void; open: boolean;
}) {
  const prefs = corridorEdits(edit);
  const modern = edit.version === latest.version;
  const toolHint = useId();
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (open) panel.current?.scrollIntoView({ block: 'nearest' }); }, [open]);
  function change(patch: Partial<CorridorPreferences>) {
    update({ ...edit, scriptVariables: {
      ...edit.scriptVariables,
      [corridorScript]: { ...edit.scriptVariables?.[corridorScript], ...patch },
    } });
  }
  const groups = [
    { title: '头部文本', enabled: 'textLibraryPromptEnabled', active: 'systemPromptSlot', slots: 'systemPromptSlots' },
    { title: '用户输入文本', enabled: 'textLibraryUserInputEnabled', active: 'userInputSlot', slots: 'userInputSlots' },
  ] as const;
  return <details className="hulu-options corridor-controls" open={open || undefined} ref={panel}>
    <summary>反截断与文本槽</summary>
    {modern && <p className="field-hint">时间和天气敏感只影响叙事提示，可能包含随机天气。游戏时间、天气、行动选项和变量仍由王朝结算。</p>}
    <label className="hulu-toggle">
      <input type="checkbox" checked={prefs.toolTransport} onChange={event => change({ toolTransport: event.target.checked })} />
      工具调用反截断
    </label>
    {prefs.toolTransport && <><label>工具调用方式
      <select aria-describedby={toolHint} value={prefs.toolChoiceStrategy} onChange={event => {
        const value = event.target.value;
        if (value === 'named' || value === 'required' || value === 'auto') change({ toolChoiceStrategy: value });
      }}>
        <option value="named">指定正文工具</option><option value="required">要求工具调用</option><option value="auto">由模型选择</option>
      </select>
    </label>
      <p className="field-hint" id={toolHint}>Anthropic 渠道始终由模型决定是否调用工具，所选方式用于其他渠道。</p>
    </>}
    {groups.map(group => <section key={group.active}>
      <h3>{group.title}</h3>
      <label className="hulu-toggle">
        <input type="checkbox" checked={prefs[group.enabled]} onChange={event => change({ [group.enabled]: event.target.checked })} />
        启用{group.title}插入
      </label>
      <label>{group.title}槽位
        <select value={prefs[group.active]} onChange={event => change({ [group.active]: Number(event.target.value) })}>
          {[0, 1, 2, 3].map(index => <option key={index} value={index}>
            {modern ? (index ? '自定义 ' + index : '内置文本') : index + 1}
          </option>)}
        </select>
      </label>
      <textarea rows={6} aria-label={group.title + '槽内容'} value={prefs[group.slots][prefs[group.active]]} onChange={event => {
        const slots = [...prefs[group.slots]] as typeof prefs[typeof group.slots];
        slots[prefs[group.active]] = event.target.value;
        change({ [group.slots]: slots });
      }}/>
    </section>)}
  </details>;
}

export default function CorridorSettings({ close, openControls, definition, showEntries }: {
  close(): void; openControls: number; definition: (typeof builtInPresets)[number]; showEntries: boolean;
}) {
  return <LiteraryPresetEditor key={definition.id} definition={definition} grouped showEntries={showEntries} title="创世回廊设置" eyebrow="创世回廊" subtitle={definition.title.replace('创世回廊', '内置正文预设')}
    close={close} extra={(edit, update) => <CorridorControls key={openControls} open={openControls > 0} edit={edit} update={update} />} />;
}
