import { useRef, useState } from 'react';
import type { LoadedPreset, PackageOverride } from '../../presets/package';
import { applyScheme, matchingLayout, parseScheme, schemeScope, snapshotScheme, type PeintureScheme } from '../../presets/peintureScheme';

function savedSchemes(storageKey: string): PeintureScheme[] {
  const list: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
  if (!Array.isArray(list)) throw new Error('此浏览器中的浪潮方案列表无法读取。');
  return list.map(parseScheme);
}

function download(scheme: PeintureScheme) {
  const blob = new Blob([JSON.stringify(scheme, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = (scheme.name.replace(/[\\/:*?"<>|]/gu, '_') || '浪潮方案') + '.json';
  link.href = url;
  try { document.body.append(link); link.click(); }
  finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

export function PeintureSchemes({ preset, edits, change }: {
  preset: LoadedPreset; edits: PackageOverride; change(next: PackageOverride): void;
}) {
  const [name, setName] = useState('');
  const [preview, setPreview] = useState<PeintureScheme>();
  const [includeContent, setIncludeContent] = useState(false);
  const selection = useRef(0);
  const [notice, setNotice] = useState('');
  const version = preset.definition.id.replace(/^peinture-/, '');
  const storageKey = 'heijin.peinture-' + version + '.schemes';
  let schemes: PeintureScheme[];
  try { schemes = savedSchemes(storageKey); }
  catch { return <p role="alert">无法读取本地方案。浏览器中的原数据仍然保留。</p>; }
  function select(item?: PeintureScheme) {
    selection.current++;
    setIncludeContent(false);
    setNotice('');
    setPreview(item);
  }
  const scope = preview && schemeScope(preset, edits, preview);
  function run(action: () => void) {
    try { setNotice(''); action(); }
    catch (error) { setNotice(error instanceof Error ? error.message : '方案操作失败。'); }
  }
  function save(scheme: PeintureScheme) {
    const latest = savedSchemes(storageKey);
    if (latest.some(item => item.name === scheme.name)) throw new Error('已有同名方案，请更换名称。');
    localStorage.setItem(storageKey, JSON.stringify([...latest, scheme]));
    setNotice('已保存方案「' + scheme.name + '」。');
  }
  return <section className="peinture-section">
    <header><h3>我的方案</h3></header>
    <p>方案记录本版词条、顺序和文学菜单选项。调用后可继续编辑，点击「保存调整」应用。</p>
    <label>方案名称<input value={name} maxLength={80} onChange={event => setName(event.target.value)}/></label>
    <div className="peinture-chips">
      <button type="button" disabled={!name.trim()} onClick={() => run(() => save(snapshotScheme(preset, edits, name)))}>保存当前方案</button>
      <button type="button" onClick={() => run(() => download(snapshotScheme(preset, edits, name.trim() || '浪潮' + version)))}>导出当前方案</button>
    </div>
    <label>导入方案 JSON<input type="file" accept=".json,application/json" onChange={async event => {
      const file = event.target.files?.[0];
      event.target.value = '';
      select();
      if (!file) return;
      const current = selection.current;
      try {
        if (file.size > 8 * 1024 * 1024) throw new Error('方案文件超过 8 MB。');
        const text = await file.text();
        if (current === selection.current) setPreview(parseScheme(JSON.parse(text.replace(/^\uFEFF/u, ''))));
      } catch (error) {
        if (current === selection.current) setNotice(error instanceof Error ? error.message : '无法读取方案。');
      }
    }}/></label>
    {schemes.map(item => <div className="peinture-chips" key={item.name}>
      <strong>{item.name}</strong>
      <button type="button" onClick={() => select(item)}>调用</button>
      <button type="button" onClick={() => run(() => download(item))}>导出</button>
      <button type="button" disabled={!name.trim() || name.trim() === item.name} onClick={() => run(() => {
        const latest = savedSchemes(storageKey), renamed = parseScheme({ ...item, name });
        if (latest.some(s => s.name === renamed.name)) throw new Error('已有同名方案。');
        localStorage.setItem(storageKey, JSON.stringify(latest.map(s => s.name === item.name ? renamed : s)));
        setNotice('已重命名。');
      })}>以填写名称重命名</button>
      <button type="button" onClick={() => run(() => {
        if (!window.confirm('删除方案「' + item.name + '」？')) return;
        localStorage.setItem(storageKey, JSON.stringify(savedSchemes(storageKey).filter(s => s.name !== item.name)));
        setNotice('已删除方案。');
      })}>删除</button>
    </div>)}
    {preview && <div><h4>{preview.name}</h4>
      {scope?.switchesOnly ? <>
        <p>来源 {preview.layout ? preview.layout.presetId + ' · ' + (preview.layout.version || '版本未知') : '版本未知'}
          ，目标 我即浪潮 · {version} · {preset.definition.version}。</p>
        <p>默认只载入 {scope.entries.length} 项共有开关，按目标版本处理互斥和联动。保留当前正文、词条和顺序。</p>
        <label><input type="checkbox" checked={includeContent} disabled={!scope.entries.length}
          onChange={event => setIncludeContent(event.target.checked)}/>同时导入共有正文（覆盖 {scope.entries.length} 项，含关闭项）</label>
        <details>
          <summary>查看勾选后会覆盖的正文</summary>
          <ul>{scope.entries.map(({ id }) => <li key={id}>
            {edits.entries[id]?.name || preset.entries.find(row => row.identifier === id)?.name || id} （{id}）
          </li>)}</ul>
        </details>
      </> : <p>{matchingLayout(preset, preview)
        ? '将恢复本版方案的词条、顺序和文学菜单选项。'
        : '旧版或其他版本的方案只应用兼容的菜单项，保留当前自定义词条和顺序。'}</p>}
      <button type="button" onClick={() => run(() => {
        const result = applyScheme(preset, edits, preview, { includeContent });
        change(result.edits); select();
        setNotice((matchingLayout(preset, preview) ? '已恢复词条和顺序。' : '') +
          '文学菜单已载入 ' + result.applied + ' 项，略过 ' + result.skipped + ' 项。' +
          (scope?.switchesOnly ? includeContent ? '已载入共有正文。' : '已保留当前正文。' : '') +
          result.notices.join(''));
      })}>载入编辑区</button>
      <button type="button" onClick={() => select()}>取消</button>
    </div>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
