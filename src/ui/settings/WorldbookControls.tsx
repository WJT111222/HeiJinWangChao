import { useState, useSyncExternalStore } from 'react';
import { defaultWorldbookPreferences, type WorldbookPreferences } from '../../domain/worldbook/preferences';
import { recentInjections, watchInjections, type InjectionReport } from '../../services/worldbook/injection';

const fields = [
  ['contextTokens', '世界书预算参考（Token）', 1],
  ['budgetPercent', '普通预算比例（%）', 0, 100],
  ['budgetCap', '普通预算上限', 0],
  ['scanDepth', '关键词扫描深度', 1, 1000],
  ['injectionDepth', '新建条目注入深度', 0],
  ['maxRecursionSteps', '递归轮数上限', 0],
] as const;
const switches = [
  ['recursive', '递归扫描'],
  ['caseSensitive', '区分大小写'],
  ['matchWholeWords', '匹配完整单词'],
] as const;

export function WorldbookControls({
  value,
  busy,
  save,
  onDirty,
}: {
  value: WorldbookPreferences;
  busy: boolean;
  save: (value: WorldbookPreferences, expected: WorldbookPreferences) => Promise<boolean>;
  onDirty: (value: boolean) => void;
}) {
  const [edit, setEdit] = useState<{ base: WorldbookPreferences; next: WorldbookPreferences } | null>(null);
  const current = edit?.next ?? value;
  function update(next: WorldbookPreferences) {
    setEdit({ base: edit?.base ?? value, next });
    onDirty(true);
  }
  function reset() {
    setEdit(null);
    onDirty(false);
  }
  const stale = !!edit && JSON.stringify(value) !== JSON.stringify(edit.base);
  return (
    <details className="wb-controls">
      <summary>世界书设置 · 扫描与预算{edit && '（未保存）'}</summary>
      <p className="field-hint">
        默认参考值为 128,000 Token，只影响世界书补充条目的注入预算。必要输入、主书常驻、输出预留和封装开销会用于估算可追加的资料量。
        预算用尽时仍会发送完整的必要内容。模型实际能接收的上下文长度由服务商决定。
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (edit && (await save(edit.next, edit.base))) reset();
        }}
      >
        <div className="wb-fields">
          {fields.map(([key, label, min, max]) => (
            <label key={key}>
              {label}
              <input
                type="number"
                min={min}
                max={max}
                step={key === 'budgetPercent' ? 'any' : 1}
                required
                disabled={busy}
                value={Number.isNaN(current[key]) ? '' : current[key]}
                onChange={(e) => update({ ...current, [key]: e.currentTarget.valueAsNumber })}
              />
            </label>
          ))}
        </div>
        <p className="field-hint">
          扫描深度决定回看几条消息，注入深度只影响新建的按深度插入条目。显式设置优先。递归让已命中资料继续触发其他条目，轮数
          0 仍受工作量上限保护。
        </p>
        <div className="wb-actions">
          {switches.map(([key, label]) => (
            <label key={key} className="toggle">
              <input
                type="checkbox"
                checked={current[key]}
                disabled={busy}
                onChange={(e) => update({ ...current, [key]: e.target.checked })}
              />
              {label}
            </label>
          ))}
        </div>
        {stale && <p role="alert">其他页面已更改设置，请先读取最新设置。</p>}
        <div className="wb-actions">
          <button type="submit" className="primary" disabled={busy || stale || !edit}>
            保存世界书设置
          </button>
          <button type="button" disabled={busy} onClick={() => update(defaultWorldbookPreferences)}>
            恢复默认值
          </button>
          {edit && (
            <button type="button" disabled={busy} onClick={reset}>
              {stale ? '读取最新设置' : '放弃修改'}
            </button>
          )}
        </div>
      </form>
    </details>
  );
}

const channels: Record<string, string> = {
  story: '正文',
  entities: '人物与实体',
  variables: '变量',
  world: '动态世界',
  'creation.city': '城市',
  'creation.appearance': '外貌',
  'creation.personality': '性格',
  'creation.background': '开局背景',
  'creation.profession': '职业',
  'creation.talent': '天赋',
  'creation.companion': '同伴',
  'creation.worldview': '世界观扩充',
  'creation.system': '系统设定',
};
const positions = ['设定前', '设定后', '作者注释上方', '作者注释下方', '按深度', '示例前', '示例后', '出口'];
export function InjectionDetails({ report: r, offline = false }: { report: InjectionReport; offline?: boolean }) {
  const b = r.budget;
  return (
    <details className="wb-report">
      <summary>
        {channels[r.channel] ?? r.channel} · {offline ? '世界书离线预览' : '最近请求'} · {r.used} / {b.limit} Token
      </summary>
      {offline && <p>按当前可用上下文估算。文学预设脚本、工具与供应商封装可能改变最终消息和用量。</p>}
      <ol>
        {r.slots.map((title, i) => (
          <li key={i}>{title}</li>
        ))}
      </ol>
      <p>
        预算参考 {b.contextTokens} · 主书常驻约 {r.foundationTokens} · 其他输入约{' '}
        {Math.max(0, b.input - r.foundationTokens)} · 输出预留 {b.output} · 协议及余量 {b.overhead}
      </p>
      <p>
        普通预算 {b.limit} · 可选资料上限 {b.hard} · 已分配 {r.used}
        {r.included !== undefined && ' · 注入 ' + r.included + ' 条'}
        {r.optionalTokens !== undefined && ' · 补充资料含封装约 ' + r.optionalTokens}
        {r.wireTokens !== undefined && ' · 最终请求约 ' + r.wireTokens} Token
      </p>
      <p>
        默认回看 {r.scanDepth} 条 · 实际最远扫描 {r.scanned} 条消息 · 共 {r.loops} 轮 · {r.stop}
      </p>
      {r.notes.map((note) => (
        <p key={note} className="wb-warning">
          {note}
        </p>
      ))}
      {r.sources.map((book, i) => (
        <p key={i}>{book}</p>
      ))}
      <p>位置沿用条目设置。无独立历史定位时，按深度的内容随补充设定一起注入。</p>
      <ul>
        {r.rows.map((row, i) => (
          <li key={i}>
            <strong>{row.title}</strong> · {row.included ? '已注入' : '未注入'} · {row.reason}
            {row.loop > 0 && ' · 第 ' + row.loop + ' 轮'}
            {row.position !== undefined &&
              ' · ' + (positions[row.position] ?? '未知位置') + ' · 深度 ' + row.depth + ' · ' + row.tokens + ' Token'}
          </li>
        ))}
      </ul>
      {r.total > r.rows.length && (
        <p>
          共 {r.total} 条，显示前 {r.rows.length} 条。
        </p>
      )}
    </details>
  );
}
export function WorldbookReports() {
  const reports = useSyncExternalStore(watchInjections, recentInjections, recentInjections);
  return (
    <details className="wb-controls">
      <summary>触发与注入诊断</summary>
      <p className="field-hint">仅在本页保留各阶段最近一次请求摘要，刷新后清空。可在提示词管理中查看离线组装。</p>
      {reports.length ? (
        reports.map((r) => <InjectionDetails key={r.channel} report={r} />)
      ) : (
        <p>暂无请求。选择书库中的一本书可单独测试触发。</p>
      )}
    </details>
  );
}
