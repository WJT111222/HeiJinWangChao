import { useState, type ComponentProps } from 'react';
import { applyPresetOverrides, type LoadedPreset, type PackageOverride } from '../../presets/package';
import {
  normalizeXiajinOverride, toggleXiajinEntry, xiajinGroups, xiajinLengthId, xiajinPerspectiveId, xiajinTemplates,
} from '../../presets/xiajinLiangyuan/config';
import { LiteraryEntries } from './LiteraryEntries';
import LiteraryPresetEditor, { PresetSampling } from './LiteraryPresetEditor';
import './xiajin-settings.css';

const pages = ['写作设置', '词条与排序', '参数设置'] as const;
const { plain, prefill } = xiajinTemplates;
const templates = [plain, prefill];

export default function XiajinSettings(props: Pick<ComponentProps<typeof LiteraryPresetEditor>, 'definition' | 'close' | 'showEntries'>) {
  const [page, setPage] = useState<typeof pages[number]>(props.showEntries ? '词条与排序' : '写作设置');
  return <LiteraryPresetEditor {...props} title="夏瑾/梁元设置" subtitle="Mj. · v4.1 Beta" className="xiajin-panel" syncChanges>
    {(preset, edit, update) => {
      const change = (next: PackageOverride) => update(normalizeXiajinOverride(next));
      const toggle = (id: string, on: boolean) => change(toggleXiajinEntry(edit, id, on));
      return <>
        <div className="xiajin-pages">
          {pages.map(name => <button type="button" key={name} aria-pressed={name === page}
            onClick={() => setPage(name)}>{name}</button>)}
        </div>
        {page === '词条与排序' ? <LiteraryEntries {...{ preset, edit, change, toggle }}/> :
          <div key={page} className="xiajin-options">
            {page === '写作设置' ? <WritingOptions {...{ preset, edit, change, toggle }}/> : <>
              <p>仅调整本预设的正文采样参数。模型、流式开关与输出预算沿用连接设置，实际发送的参数取决于渠道支持。</p>
              <PresetSampling preset={preset} edit={edit} update={change}/>
            </>}
          </div>}
      </>;
    }}
  </LiteraryPresetEditor>;
}

function WritingOptions({ preset, edit, change, toggle }: {
  preset: LoadedPreset;
  edit: PackageOverride;
  change(next: PackageOverride): void;
  toggle(id: string, on: boolean): void;
}) {
  const rows = new Map(applyPresetOverrides(preset, edit).entries.map(row => [row.identifier, row]));
  const enabled = (id: string) => rows.get(id)?.enabled;
  const mode = templates.find(pair => pair.some(enabled));
  const length = rows.get(xiajinLengthId);
  const perspective = rows.get(xiajinPerspectiveId);
  // Edit just the value in an intact template. Keep the full editor authoritative for custom text.
  const count = length?.content.match(/正文总字数在(\d*)字左右/)?.[1];
  const person = perspective?.content.match(/使用(第[一二三]人称)描写/)?.[1];
  function rewrite(id: string, content: string) {
    change({ ...edit, entries: { ...edit.entries, [id]: { ...edit.entries[id], content } } });
  }
  function selectTemplate(id: string) {
    if (id) toggle(id, true);
    else change(templates.flat().reduce((next, key) => toggleXiajinEntry(next, key, false), edit));
  }
  return <>
    <p>二创作者 Mj. · 1214 Beta · 推荐 DeepSeek / GLM</p>
    <div className="xiajin-fields">
      <label>预填充模式
        <select value={mode?.[0] ?? ''} onChange={event => selectTemplate(event.target.value)}>
          <option value="">关闭</option>
          <option value={plain[0]} disabled={!plain.every(id => rows.has(id))}>非预填充</option>
          <option value={prefill[0]} disabled={!prefill.every(id => rows.has(id))}>预填充</option>
        </select>
      </label>
      <label>目标字数
        {length && count !== undefined ?
          <input type="text" inputMode="numeric" disabled={!length.enabled} value={count}
            onChange={event => {
              const value = event.target.value;
              if (/^\d*$/.test(value)) rewrite(xiajinLengthId,
                length.content.replace(/正文总字数在\d*字左右/, '正文总字数在' + value + '字左右'));
            }}/> : <span>{length ? '已自定义词条' : '词条已删除'}</span>}
      </label>
      <label>叙述人称
        {perspective && person ?
          <select value={person} disabled={!perspective.enabled} onChange={event => rewrite(xiajinPerspectiveId,
            perspective.content.replace(/使用第[一二三]人称描写/, '使用' + event.target.value + '描写'))}>
            {['第一人称', '第二人称', '第三人称'].map(value => <option key={value}>{value}</option>)}
          </select> : <span>{perspective ? '已自定义词条' : '词条已删除'}</span>}
      </label>
      {xiajinGroups.map(({ label, choices }) => {
        const active = choices.find(([id]) => enabled(id))?.[0];
        return <label key={label}>{label}
          <select value={active ?? ''} onChange={event => {
            const id = event.target.value;
            if (id) toggle(id, true);
            else if (active) toggle(active, false);
          }}>
            <option value="">不指定</option>
            {choices.map(([id, name]) => <option value={id} key={id} disabled={!rows.has(id)}>{name}</option>)}
          </select>
        </label>;
      })}
    </div>
    {mode && !mode.every(enabled) && <p role="status">所选模板仅启用了部分词条，可在「词条与排序」中查看。</p>}
    <p>预填充只切换模板结构。状态栏仅供阅读，剧情建议不另发请求。其他模块及停用、改写的条目请在「词条与排序」中调整。</p>
    <p>原预设架构致谢 haruki、Apoieo、月粉，剧情选项致谢 眠そうな雨。</p>
  </>;
}
