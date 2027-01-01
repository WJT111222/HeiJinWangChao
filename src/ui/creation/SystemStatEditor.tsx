import { hasSystemCapability } from '../../domain/systemFlow/capabilities';
import type { SystemConfig } from '../../domain/systemFlow/schema';
import { customStatIds, newCustomStat } from '../../domain/systemFlow/configEditing';
import { SystemNumberField } from './SystemNumberField';

export function SystemStatEditor({ config, update }: { config: SystemConfig; update: (fields: Partial<SystemConfig>) => void }) {
  const custom = hasSystemCapability(config.templateId, 'customStats');
  const available = customStatIds.find(id => !config.stats.some(s => s.id === id));
  function remove(id: string) {
    update({ stats: config.stats.filter(s => s.id !== id),
      pointSources: config.pointSources.filter(source => source.kind !== 'stat' || source.statId !== id) });
  }
  return <>
    {config.stats.map((stat, index) => {
      const change = (patch: Partial<typeof stat>) => update({ stats: config.stats.map(row => row.id === stat.id ? { ...row, ...patch } : row) });
      if (!custom || stat.id === 'points') return <SystemNumberField key={stat.id} label={stat.id === 'points' ? '初始积分' : `初始${stat.name}`}
        value={stat.value} min={stat.min} max={stat.max} change={value => change({ value })} />;
      const label = '自定义数值 ' + index;
      return <div className="creation-system-stat" key={stat.id}>
        <label>{label} 名称<input value={stat.name} onChange={e => change({ name: e.target.value })} /></label>
        <SystemNumberField label={label + ' 最小值'} value={stat.min} min={Number.MIN_SAFE_INTEGER} max={stat.max}
          change={min => change({ min, value: Math.max(min, stat.value) })} />
        <SystemNumberField label={label + ' 最大值'} value={stat.max} min={stat.min}
          change={max => change({ max, value: Math.min(max, stat.value) })} />
        <SystemNumberField label={label + ' 初始值'} value={stat.value} min={stat.min} max={stat.max} change={value => change({ value })} />
        <button type="button" onClick={() => remove(stat.id)}>移除{label}</button>
      </div>;
    })}
    {custom && config.stats.length < 3 && available && <button type="button" onClick={() => update({ stats: [...config.stats, newCustomStat(available)] })}>添加自定义数值</button>}
  </>;
}
