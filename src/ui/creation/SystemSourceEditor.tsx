import { defaultAffinitySources, createSystemConfig } from '../../domain/systemFlow/templates';
import type { SystemConfig } from '../../domain/systemFlow/schema';
import { SystemNumberField } from './SystemNumberField';

type Source = SystemConfig['pointSources'][number];
type StatSource = Extract<Source, { kind: 'stat' }>;
const simpleSources = { task: '完成任务', checkin: '按时到达签到地点' } as const;

export function SystemSourceEditor({ config, onChange }: { config: SystemConfig; onChange: (sources: Source[]) => void }) {
  const sources = config.pointSources;
  const replace = (index: number, source: Source) => onChange(sources.map((row, i) => i === index ? source : row));
  const remove = (index: number) => onChange(sources.filter((_, i) => i !== index));
  const affinity = sources.filter(row => row.kind === 'affinity');
  const isTimed = sources.some(row => row.kind === 'periodic');

  return <div className="creation-system-sources" role="group" aria-label="积分来源">
    <span>积分来源</span>
    {(Object.keys(simpleSources) as (keyof typeof simpleSources)[]).map(kind => <label key={kind}>
      <input type="checkbox" checked={sources.some(row => row.kind === kind)}
        onChange={e => onChange(e.target.checked ? [...sources, { kind }] : sources.filter(row => row.kind !== kind))} />
      {simpleSources[kind]}
    </label>)}
    {config.stats.filter(stat => stat.id !== 'points').map(stat => {
      const index = sources.findIndex(row => row.kind === 'stat' && row.statId === stat.id);
      const ratio = sources[index] as StatSource | undefined;
      const preset = createSystemConfig(config.templateId).pointSources.find((row): row is StatSource => row.kind === 'stat' && row.statId === stat.id);
      const consume = (ratio ?? preset)?.consume;
      return <div key={stat.id}>
        <label><input type="checkbox" checked={!!ratio} onChange={e => e.target.checked
          ? onChange([...sources, preset ?? { kind: 'stat', statId: stat.id, unitsPerPoint: 1 }]) : remove(index)} />
          按{stat.name}{consume ? '余额兑换' : '增长换算'}积分</label>
        {ratio && <SystemNumberField label={`每获得 1 积分所需的${stat.name}${consume ? '' : '增量'}`} value={ratio.unitsPerPoint}
          min={1} change={unitsPerPoint => replace(index, { ...ratio, unitsPerPoint })} />}
      </div>;
    })}
    <label><input type="checkbox" checked={affinity.length > 0} onChange={e => onChange(e.target.checked
      ? [...sources, ...defaultAffinitySources()] : sources.filter(row => row.kind !== 'affinity'))} />人物好感达到档位</label>
    {sources.map((source, index) => source.kind === 'affinity' && <div className="creation-system-tier" key={index}>
      <SystemNumberField label="好感档位" min={-100} max={100} step="any" value={source.threshold}
        change={threshold => replace(index, { ...source, threshold })} />
      <SystemNumberField label="档位奖励积分" value={source.points} change={points => replace(index, { ...source, points })} />
      <button type="button" aria-label={`移除 ${source.threshold} 好感档位`} onClick={() => remove(index)}>移除</button>
    </div>)}
    {!!affinity.length && <button type="button" onClick={() => {
      const next = defaultAffinitySources().find(row => !affinity.some(old => old.threshold === row.threshold));
      onChange([...sources, next ?? { kind: 'affinity', threshold: Math.min(100, affinity.at(-1)!.threshold + 10), points: 5 }]);
    }}>添加好感档位</button>}
    <label><input type="checkbox" checked={isTimed} onChange={e => onChange(e.target.checked
      ? [...sources, { kind: 'periodic', intervalHours: 24, points: 5 }] : sources.filter(row => row.kind !== 'periodic'))} />定时发放积分</label>
    {sources.map((source, index) => source.kind === 'periodic' && <div className="creation-system-tier" key={index}>
      <SystemNumberField label="发放间隔（游戏小时）" min={1 / 3600000} step="any" value={source.intervalHours}
        change={intervalHours => replace(index, { ...source, intervalHours })} />
      <SystemNumberField label="每次发放积分" value={source.points} change={points => replace(index, { ...source, points })} />
    </div>)}
  </div>;
}
