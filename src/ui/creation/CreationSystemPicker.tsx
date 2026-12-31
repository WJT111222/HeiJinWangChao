import { hasSystemCapability } from '../../domain/systemFlow/capabilities';
import { createSystemConfig } from '../../domain/systemFlow/templates';
import { systemLimits, systemTemplateIds, type SystemConfig } from '../../domain/systemFlow/schema';
import { SystemSourceEditor } from './SystemSourceEditor';
import { SystemStatEditor } from './SystemStatEditor';
import { SystemNumberField as NumberField } from './SystemNumberField';
import '../game/system-flow.css';
import './creation-system.css';

const templates = systemTemplateIds.map(createSystemConfig);
type Props = {
  config?: SystemConfig;
  onChange: (config?: SystemConfig) => void;
  idea: string;
  onIdea: (idea: string) => void;
  onComplete: () => void;
  completion?: { pending: true } | { error: string };
  disabled: boolean;
};

export function CreationSystemPicker({ config, onChange, idea, onIdea, onComplete, completion, disabled }: Props) {
  const update = (patch: Partial<SystemConfig>) => config && onChange({ ...config, ...patch });
  const generating = !!completion && 'pending' in completion;
  const rules = config?.taskRules;
  const task = (patch: Partial<SystemConfig['taskRules']>) => rules && update({ taskRules: { ...rules, ...patch } });
  const caps = (patch: Partial<SystemConfig['rewardCaps']>) => config && update({ rewardCaps: { ...config.rewardCaps, ...patch } });
  const doll = hasSystemCapability(config?.templateId, 'privateCompanion') ? config.specialFeatures.doll : undefined;
  const editDoll = (patch: Partial<NonNullable<typeof doll>>) => doll && update({ specialFeatures: { ...config!.specialFeatures, doll: { ...doll, ...patch } } });
  return <fieldset disabled={disabled} className={`creation-mode creation-system system-hud system-${config?.templateId ?? 'custom'}`}>
    <legend>系统（可选）</legend>
    <div role="radiogroup" aria-label="开局系统" className="creation-system-choices">
      <label className="system-custom"><input type="radio" name="creation-system" checked={!config} onChange={() => onChange(undefined)} /><span>不绑定系统</span></label>
      {templates.map(template => <label key={template.templateId} className={`system-${template.templateId}`}>
        <input type="radio" name="creation-system" checked={template.templateId === config?.templateId}
          onChange={() => onChange(createSystemConfig(template.templateId))} /><span>{template.name}</span>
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
      {doll && <fieldset><legend>灵偶形象</legend>
        <label>灵偶名字<input value={doll.name} onChange={e => editDoll({ name: e.target.value })} /></label>
        <label>灵偶外貌<textarea aria-label="灵偶外貌" rows={2} value={doll.appearance} onChange={e => editDoll({ appearance: e.target.value })} /></label>
        <label>灵偶性格<textarea aria-label="灵偶性格" rows={2} value={doll.personality} onChange={e => editDoll({ personality: e.target.value })} /></label>
      </fieldset>}
      <fieldset><legend>数值设定</legend><div className="creation-scale-fields">
        <SystemStatEditor config={config} update={update} />
        <NumberField label="同时进行的任务上限" value={rules.maxActive} max={systemLimits.activeTasks} change={maxActive => task({ maxActive })} />
        <NumberField label="发任务间隔（游戏小时）" value={rules.intervalHours} step="any" max={systemLimits.intervalHours} change={intervalHours => task({ intervalHours })} />
        <NumberField label="每个任务各币种的奖励上限（最小单位）" value={config.rewardCaps.money} max={systemLimits.money}
          change={money => caps({ money })} />
        <NumberField label="每个任务的物品奖励上限（件）" value={config.rewardCaps.items} max={systemLimits.items} change={items => caps({ items })} />
        <NumberField label="每个任务的资产奖励上限（项）" value={config.rewardCaps.assets} max={systemLimits.assets} change={assets => caps({ assets })} />
      </div></fieldset>
      <fieldset><legend>积分与失败规则</legend>
        <SystemSourceEditor config={config} onChange={pointSources => update({ pointSources })} />
        <label className="creation-system-penalty"><input type="checkbox" checked={rules.penaltyEnabled}
          onChange={event => task({ penaltyEnabled: event.target.checked })} />失败扣除积分</label>
        {rules.penaltyEnabled && <NumberField label="每次失败扣除积分" value={rules.penaltyPoints} max={systemLimits.points}
          change={penaltyPoints => task({ penaltyPoints })} />}
      </fieldset>
      <label>一句话设想<textarea aria-label="一句话设想" rows={2} value={idea} onChange={e => onIdea(e.target.value)}
        placeholder="例如：靠修好旧物积攒灵感，每隔两天收到积分。" /></label>
      <div className="creation-completion-actions">
        {completion && 'error' in completion && <span role="alert" className="creation-completion-error">{completion.error}</span>}
        <button type="button" className="creation-completion-button" aria-label="AI补全系统设定"
          aria-busy={generating || undefined} disabled={generating} onClick={onComplete}>{generating ? '生成中…' : 'AI 补全系统设定'}</button>
      </div>
    </details>}
  </fieldset>;
}
