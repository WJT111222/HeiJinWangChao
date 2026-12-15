import { useRef, useState } from 'react';
import { materialSlots } from '../../presets/messages';
import { applyPresetOverrides, type LoadedPreset, type PackageOverride, type PromptEntry } from '../../presets/package';
import './literary-entries.css';

type EntryEdit = PackageOverride['entries'][string];
const roles = { system: '系统', user: '用户', assistant: '助手' };

interface Props {
  preset: LoadedPreset;
  edit: PackageOverride;
  change(next: PackageOverride): void;
  toggle?(id: string, on: boolean): void;
  locked?(id: string): boolean;
  content?(id: string, text: string): void;
}

export function LiteraryEntries({ preset, edit, change, toggle, locked, content }: Props) {
  const [expanded, expand] = useState('');
  const [search, filter] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const rows = applyPresetOverrides(preset, edit).entries;
  const order = rows.map(row => row.identifier);

  function update(id: string, patch: EntryEdit) {
    change({ ...edit, entries: { ...edit.entries, [id]: { ...edit.entries[id], ...patch } } });
  }
  function arrange(entries: PackageOverride['entries'], focus?: number) {
    const next: PackageOverride = { ...edit, entries, entryOrder: order };
    if (order.length === preset.entries.length && order.every((id, i) => id === preset.entries[i].identifier)) {
      delete next.entryOrder;
      next.entries = { ...entries };
      for (const [id, row] of Object.entries(entries)) {
        if (!row.useListPosition) continue;
        const restored = { ...row };
        delete restored.useListPosition;
        if (Object.keys(restored).length) next.entries[id] = restored;
        else delete next.entries[id];
      }
    }
    change(next);
    if (focus !== undefined) {
      filter('');
      requestAnimationFrame(() => list.current?.children[focus]?.scrollIntoView({ block: 'nearest' }));
    }
  }
  function insert(at: number) {
    const id = 'custom-' + crypto.randomUUID();
    order.splice(at, 0, id);
    expand(id);
    arrange({ ...edit.entries, [id]: { name: '自定义词条', content: '', enabled: true, customRole: 'system' } }, at);
  }
  function remove(at: number) {
    const [id] = order.splice(at, 1);
    expand('');
    const entries = { ...edit.entries };
    delete entries[id];
    arrange(entries);
  }
  function move(from: number, to: number) {
    const [id] = order.splice(from, 1);
    order.splice(to, 0, id);
    const entries = rows[from].injection_position === 1
      ? { ...edit.entries, [id]: { ...edit.entries[id], useListPosition: true } }
      : edit.entries;
    arrange(entries, to);
  }
  function reset() {
    const next = { ...edit, entries: {} };
    delete next.entryOrder;
    delete next.peintureLength;
    filter('');
    expand('');
    change(next);
  }
  const term = search.trim().toLowerCase();
  return <div className="literary-entries">
    <div className="literary-toolbar">
      <strong>词条顺序 · {rows.length}</strong>
      <button type="button" onClick={() => insert(0)}>＋ 首位插入</button>
      <button type="button" onClick={reset}>恢复默认词条</button>
    </div>
    <p>点击名称编辑，调整顺序后按列表组装。保存后生效。</p>
    {rows.some(row => row.injection_position === 1) && <p>标有历史深度的词条按深度插入，直接移动该词条后才按列表位置发送。</p>}
    <input type="search" aria-label="查找词条" placeholder="搜索词条名称或标识" value={search}
      onChange={e => { expand(''); filter(e.target.value); }} />
    <div className="literary-list" ref={list}>
      {rows.map((row, index) => {
        const id = row.identifier;
        const name = String(row.name ?? id);
        const open = expanded === id;
        const disabled = preset.definition.lockedOff.includes(id);
        const dynamic = row.marker || materialSlots.some(slot => slot === id);
        const custom = edit.entries[id]?.customRole;
        if (term && ![name, id].some(value => value.toLowerCase().includes(term)) && !open) return null;
        return <div key={id} className="literary-row" data-entry={id} data-open={open}>
          <div className="literary-line">
            <span className="literary-number">{index + 1}</span>
            <input type="checkbox" aria-label={'启用 ' + name} checked={row.enabled} disabled={disabled || locked?.(id)}
              onChange={e => toggle ? toggle(id, e.target.checked) : update(id, { enabled: e.target.checked })}/>
            <button type="button" className="literary-name" aria-expanded={open} onClick={() => expand(open ? '' : id)}>
              <span>{name || '未命名词条'}</span>
              <small>{disabled ? '原版停用' : dynamic ? '动态资料' : (custom ? '自定义 · ' : row.injection_position === 1 ? '历史深度 ' + row.injection_depth + ' · ' : '') + roles[row.role]}</small>
            </button>
            <div className="literary-tools">
              <button type="button" aria-label="上移" disabled={!index} onClick={() => move(index, index - 1)}>↑</button>
              <button type="button" aria-label="下移" disabled={index === rows.length - 1} onClick={() => move(index, index + 1)}>↓</button>
              <button type="button" aria-label="在下方插入" onClick={() => insert(index + 1)}>＋</button>
            </div>
          </div>
          {open && <div className="literary-fields">
            <div className="literary-meta">
              <label>词条名称<input value={name} onChange={e => update(id, { name: e.target.value })}/></label>
              {custom && <label>消息角色<select value={custom}
                onChange={e => update(id, { customRole: e.target.value as PromptEntry['role'] })}>
                {Object.entries(roles).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
              </select></label>}
            </div>
            <label>{dynamic ? '动态资料前的附加内容' : '词条内容'}
              <textarea rows={4} value={dynamic ? row.prefix ?? row.content : row.content} onChange={e => {
                const text = e.target.value;
                if (dynamic) update(id, { prefix: text });
                else if (content) content(id, text);
                else update(id, { content: text });
              }}/>
            </label>
            {id === 'chatHistory' && <p>停用或删除后，仅在末尾保留本次行动。</p>}
            <div className="literary-toolbar">
              <label>移动至<select aria-label="移动至" value={index} onChange={e => move(index, Number(e.target.value))}>
                {order.map((key, i) => <option key={key} value={i}>第 {i + 1} 位</option>)}
              </select></label>
              <button type="button" className="literary-delete" onClick={() => remove(index)}>删除词条</button>
              <button type="button" onClick={() => expand('')}>收起</button>
            </div>
          </div>}
        </div>;
      })}
    </div>
    <button type="button" onClick={() => insert(rows.length)}>＋ 末尾插入</button>
  </div>;
}
