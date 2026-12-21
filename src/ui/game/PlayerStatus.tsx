import { balanceFields } from '../panels/economyView';
import { personAge } from '../../domain/birthdays';
import { ImageAvatar } from '../images/ImageGallery';
import type { GameState } from '../../domain/state';
import { dateTime } from '../panels/playerView';
import type { CSSProperties, ReactNode } from 'react';
import { SceneDetails } from './SceneDetails';

// Numbers use the existing tabular monospace face; the CJK unit occupies a full em.
export function fundStyle(text: string): CSSProperties {
  const width = Array.from(text).reduce((sum, character) => sum + (character.charCodeAt(0) > 127 ? 1 : .62), 0);
  return { '--money-width': width } as CSSProperties;
}

// A read-only projection of the same save shown in the profile/economy dialogs.
export function PlayerStatus({ state, equipment, onProfile, onEconomy, activePanel, systemEntry }: {
  state: GameState; equipment: [string, string][]; onProfile: () => void; onEconomy: () => void;
  activePanel?: string; systemEntry?: ReactNode;
}) {
  const hero = state.protagonist;
  const age = personAge(hero, state.openingTimePending ? undefined : state.worldClock, state);
  const clock = state.openingTimePending ? '开局时间待确认' : dateTime(state.worldClock, state.timeZone);
  const funds = balanceFields(state.economy);
  const place = state.locations[hero.locationId]?.name || '地点未确认';
  return <aside className="player-status" aria-label="主角信息">
    {systemEntry}
    <div className="status-identity">
      <span className="status-seal"><ImageAvatar kind="player" id={hero.id}>{Array.from(hero.name)[0] || '人'}</ImageAvatar></span>
      <div>
        <h2 title={hero.name}>{hero.name}</h2>
        <p className="status-demographics" title={`${age} 岁 · ${hero.gender} · ${hero.profession || '职业未确认'}`}>{age} 岁 · {hero.gender} · {hero.profession || '职业未确认'}</p>
        <SceneDetails weatherText={state.weatherText} environmentText={state.environmentText} compactLabel={`${clock} · ${place}`} />
      </div>
    </div>
    <div className="status-place"><time title={clock}>{clock}</time><p title={`${place} · ${state.weatherText || '天气待确认'}`}>{place} · {state.weatherText || '天气待确认'}</p>
      <p className="status-environment" title={state.environmentText || '环境待确认'}>{state.environmentText || '环境待确认'}</p>
    </div>
    <p className="status-section-title">资金</p>
    <div className="status-funds">
      {funds.map(row =>
        <span key={row.id + row.kind} data-foreign-currency={row.id !== 'CNY' || undefined} className={row.kind === 'onlineBalance' ? 'status-online' : undefined} style={fundStyle(row.text)}>
          <small>{row.label}</small><strong>{row.text}</strong>
        </span>)}
      {!funds.length && <small>尚未建立资金账户</small>}
    </div>
    <p className="status-section-title">状态</p>
    <div className="status-condition">
      <span title={hero.healthText || '待开局确认'}><small>身体</small>{hero.healthText || '待开局确认'}</span>
      <span title={hero.emotionText || '待开局确认'}><small>情绪</small>{hero.emotionText || '待开局确认'}</span>
    </div>
    <section className="status-wear" aria-label="当前穿戴与装备">
      <p className="status-section-title">当前穿戴与装备</p>
      <dl>{equipment.map(([label, value]) => <div key={label} data-empty={value === '无' ? '' : undefined}><dt>{label}</dt><dd title={value}>{value}</dd></div>)}</dl>
    </section>
    <div className="status-actions">
      <button data-archive-panel="人物档案" aria-current={activePanel === '人物档案' ? 'true' : undefined} onClick={onProfile}>人物档案</button>
      <button data-archive-panel="经济与资产" aria-current={activePanel === '经济与资产' ? 'true' : undefined} onClick={onEconomy}>经济与资产</button>
    </div>
    <button className="status-expand" aria-label="展开人物状态" onClick={onProfile}>⌄</button>
  </aside>;
}
