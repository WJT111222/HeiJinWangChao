import { createSystemConfig } from '../../domain/systemFlow/templates';
import { systemLimits, systemTemplateIds, type SystemConfig } from '../../domain/systemFlow/schema';
import './creation-system.css';

const templates = systemTemplateIds.map(createSystemConfig);
const sourceLabels = { task: '完成任务', checkin: '按时到达签到地点' } as const;

function NumberField({ label, value, min = 0, max, change, step = 1 }: {
  label: string; value: number; min?: number; max: number; change: (value: number) => void; step?: number | 'any';
}) {
  return <label>{label}<input type="number" min={min} max={max} step={step}
    inputMode={step === 1 ? 'numeric' : 'decimal'} value={value}
    onChange={({ currentTarget }) => {
      const next = currentTarget.valueAsNumber;
      if (Number.isFinite(next)) {
        const rounded = step === 'any' ? next : Math.round(next / step) * step;
        change(Math.min(max, Math.max(min, rounded)));
      } else if (!currentTarget.value) change(min);
    }} /></label>;
}

type Props = {
  config?: SystemConfig;
  onChange: (config?: SystemConfig) => void;
  onComplete: () => void;
  completion?: { pending: true } | { error: string };
  disabled: boolean;
};

export function CreationSystemPicker({ config, onChange, onComplete, completion, disabled }: Props) {
  const update = (patch: Partial<SystemConfig>) => config && onChange({ ...config, ...patch });
  const generating = !!completion && 'pending' in completion;
  const rules = config?.taskRules;
  const task = (patch: Partial<SystemConfig['taskRules']>) => rules && update({ taskRules: { ...rules, ...patch } });
  const caps = (patch: Partial<SystemConfig['rewardCaps']>) => config && update({ rewardCaps: { ...config.rewardCaps, ...patch } });
  const extraStats = config?.stats.filter(stat => stat.id !== 'points') ?? [];
  function setRatio(statId: string, unitsPerPoint?: number) {
    if (!config) return;
    const others = config.pointSources.filter(source => source.kind !== 'stat' || source.statId !== statId);
    if (unitsPerPoint !== undefined) others.push({ kind: 'stat', statId, unitsPerPoint });
    update({ pointSources: others });
  }
  function toggleSource(kind: keyof typeof sourceLabels, enabled: boolean) {
    if (!config) return;
    const others = config.pointSources.filter(source => source.kind !== kind);
    if (enabled) others.push({ kind });
    update({ pointSources: others });
  }
  return <fieldset disabled={disabled} className="creation-mode creation-system">
    <legend>系统（可选）</legend>
    <div role="radiogroup" aria-label="开局系统" className="creation-system-choices">
      <label><input type="radio" name="creation-system" checked={!config} onChange={() => onChange(undefined)} />不绑定系统</label>
      {templates.map(template => <label key={template.templateId}>
        <input type="radio" name="creation-system" checked={template.templateId === config?.templateId}
          onChange={() => onChange(createSystemConfig(template.templateId))} />{template.name}
      </label>)}
    </div>
    <p className="creation-system-note">系统选择随存档锁定。{config && '默认只有主角知道它的存在。'}</p>
    {config && rules && <details className="creation-system-editor" key={config.templateId}><summary>编辑系统设定</summary>
      <fieldset><legend>文字设定</legend>
        <label>系统名称<input value={config.name} placeholder={templates.find(item => item.templateId === config.templateId)?.name}
          onChange={event => update({ name: event.target.value })} /></label>
        <label>系统人格<textarea rows={2} value={config.personality} onChange={event => update({ personality: event.target.value })} /></label>
        <label>任务偏好<textarea rows={2} value={rules.preference} onChange={event => task({ preference: event.target.value })} /></label>
        <label>限制说明<textarea rows={2} value={config.restrictions} onChange={event => update({ restrictions: event.target.value })} /></label>
      </fieldset>
      <fieldset><legend>数值设定</legend><div className="creation-scale-fields">
        {config.stats.map(stat => <NumberField key={stat.id} label={stat.id === 'points' ? '初始积分' : `初始${stat.name}`}
          min={stat.min} max={stat.max} value={stat.value}
          change={value => update({ stats: config.stats.map(item => item.id === stat.id ? { ...item, value } : item) })} />)}
        <NumberField label="同时进行的任务上限" value={rules.maxActive} max={systemLimits.activeTasks} change={maxActive => task({ maxActive })} />
        <NumberField label="发任务间隔（游戏小时）" value={rules.intervalHours} step="any" max={systemLimits.intervalHours} change={intervalHours => task({ intervalHours })} />
        <NumberField label="每个任务的金钱奖励上限（元）" value={config.rewardCaps.money / 100} max={systemLimits.money / 100}
          step={0.01} change={value => caps({ money: Math.round(value * 100) })} />
        <NumberField label="每个任务的物品奖励上限（件）" value={config.rewardCaps.items} max={systemLimits.items} change={items => caps({ items })} />
        <NumberField label="每个任务的资产奖励上限（项）" value={config.rewardCaps.assets} max={systemLimits.assets} change={assets => caps({ assets })} />
      </div></fieldset>
      <fieldset><legend>积分与失败规则</legend>
        <div className="creation-system-sources" role="group" aria-label="积分来源">
          <span>积分来源</span>
          {(Object.keys(sourceLabels) as (keyof typeof sourceLabels)[]).map(kind => <label key={kind}>
            <input type="checkbox" checked={config.pointSources.some(source => source.kind === kind)}
              onChange={event => toggleSource(kind, event.target.checked)} />
            {sourceLabels[kind]}
          </label>)}
          {extraStats.map(stat => {
            const ratio = config.pointSources.find(source => source.kind === 'stat' && source.statId === stat.id);
            return <div key={stat.id}>
              <label><input type="checkbox" checked={!!ratio}
                onChange={event => setRatio(stat.id, event.target.checked ? 1 : undefined)} />
                按{stat.name}增长换算积分
              </label>
              {ratio?.kind === 'stat' && <NumberField label={`每获得 1 积分所需的${stat.name}增量`}
                value={ratio.unitsPerPoint} min={1} max={Number.MAX_SAFE_INTEGER} change={units => setRatio(stat.id, units)} />}
            </div>;
          })}
        </div>
        <label className="creation-system-penalty"><input type="checkbox" checked={rules.penaltyEnabled}
          onChange={event => task({ penaltyEnabled: event.target.checked })} />失败扣除积分</label>
        {rules.penaltyEnabled && <NumberField label="每次失败扣除积分" value={rules.penaltyPoints} max={systemLimits.points}
          change={penaltyPoints => task({ penaltyPoints })} />}
      </fieldset>
      <div className="creation-completion-actions">
        {completion && 'error' in completion && <span role="alert" className="creation-completion-error">{completion.error}</span>}
        <button type="button" className="creation-completion-button" aria-label="AI补全系统设定"
          aria-busy={generating || undefined} disabled={generating} onClick={onComplete}>{generating ? '生成中…' : 'AI 补全系统设定'}</button>
      </div>
    </details>}
  </fieldset>;
}
