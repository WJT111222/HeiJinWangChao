import { ImageAvatar } from '../../images/ImageGallery';
import { AffinityMeter } from '../../panels/NpcPanel';
import { dateTime, type PlayerPartner, type PlayerView } from '../../panels/playerView';
import { pregnancyLabels, pregnancyOutcomes } from '../../panels/pregnancyLabels';
import { partnerStatus } from '../../panels/partnerLabels';

export function PartnerName({ partner: { person }, onPerson }: {
  partner: PlayerPartner; onPerson: (id: string) => void;
}) {
  return <button type="button" className="partner-name" onClick={() => onPerson(person.id)}
    aria-label={`查看${person.name}的人物档案`}>
    <span className="partner-avatar" aria-hidden="true">
      <ImageAvatar id={person.id} kind="npc">{Array.from(person.name)[0]}</ImageAvatar>
    </span>
    <span><strong>{person.name}<span className="partner-more" aria-hidden="true">›</span></strong>
      <span>{person.age === undefined ? '年龄未确认' : `${person.age} 岁`} · {person.identity || '身份未记录'}</span>
    </span>
  </button>;
}

function Goals({ items }: { items?: string[] }) {
  return items?.length ? <ul>{items.map((text, index) => <li key={index}>{text}</li>)}</ul> : <p className="muted">暂无记录</p>;
}

function ActivityRecord({ partner: { activity, timePending } }: { partner: PlayerPartner }) {
  const when = (time?: string | null) => time && !timePending ? dateTime(time) : '尚未确认';
  return <>
    <p>{activity?.text || '暂无活动记录'}</p>
    <dl className="partner-times">
      <div><dt>开始时间</dt><dd>{when(activity?.startedAt)}</dd></div>
      <div><dt>预计结束</dt><dd>{when(activity?.expectedEndAt)}</dd></div>
      <div><dt>最近观察</dt><dd>{when(activity?.at)}</dd></div>
    </dl>
  </>;
}

export function PartnerPregnancy({ partner, archived = false }: { partner: PlayerPartner; archived?: boolean }) {
  const { person, pregnancy, timePending } = partner;
  if (person.gender !== 'female' || (archived && !pregnancy)) return null;
  const times = pregnancy ? [
    ['开始时间', pregnancy.startedAt], ['确认时间', pregnancy.confirmedAt],
    ['预产时间', pregnancy.estimatedDueAt], ['结束时间', pregnancy.endedAt],
  ] : [];
  return <section aria-label="妊娠">
    <h3>妊娠</h3>
    <p>{pregnancy ? pregnancyLabels[pregnancy.status] : '暂无记录'}
      {pregnancy?.outcome && ' · ' + pregnancyOutcomes[pregnancy.outcome]}</p>
    {!timePending && times.some(([, value]) => value) && <dl className="partner-times">
      {times.map(([label, value]) => value && <div key={label}><dt>{label}</dt><dd>{dateTime(value)}</dd></div>)}
    </dl>}
  </section>;
}

// Never combine archived observations with the NPC's present location or current goals.
export function PastLife({ partner }: { partner: PlayerPartner }) {
  const { activity, innerThought, longTermGoals } = partner;
  if (!activity && !innerThought && !longTermGoals) return null;
  return <details className="partner-past-life">
    <summary>当时的生活与想法</summary>
    {activity && <ActivityRecord partner={partner} />}
    {innerThought && <p className="partner-thought">{innerThought.text}</p>}
    {longTermGoals && <><strong>当时的长期目标</strong><Goals items={longTermGoals.goals} /></>}
  </details>;
}

export function PartnerLife({ partner, view, onPerson, onLocation }: {
  partner: PlayerPartner; view: PlayerView; onPerson: (id: string) => void; onLocation?: (id: string) => void;
}) {
  const { person, activity, innerThought, longTermGoals, livingSituation } = partner;
  const place = view.locations.find(row => row.id === person.locationId);
  return <div className="partner-life">
    <header className="partner-intro">
      <PartnerName partner={partner} onPerson={onPerson} />
      <div className="partner-bond">
        <strong>{partnerStatus[partner.status]}</strong>
        <p>{person.relationshipText || '关系尚未确认'}</p>
      </div>
      <div className="partner-affinity">
        <div>好感度 <strong>{person.affinity ?? '尚未确认'}</strong></div>
        <AffinityMeter value={person.affinity} />
      </div>
    </header>
    <div className="partner-columns">
      <div>
        <section aria-label="此刻的生活">
          <h3>此刻的生活</h3>
          <div className="partner-where">
            {place && onLocation ? <button type="button" onClick={() => onLocation(place.id)}>{place.name} <span aria-hidden="true">›</span></button>
              : place?.name ?? '地点未确认'}
            <span>{person.onScene ? '本幕在场' : '场外人物'}</span>
          </div>
          {activity?.lastRecordedOnly && <small className="partner-stale">上次记录 · 等待后续更新</small>}
          <ActivityRecord partner={partner} />
        </section>
        <PartnerPregnancy partner={partner} />
        <section aria-label="共同生活">
          <h3>共同生活</h3>
          <p>{livingSituation?.text || '暂无记录'}</p>
        </section>
      </div>
      <div>
        <section aria-label="内心想法">
          <h3>内心想法<small>{innerThought?.lastRecordedOnly && '上次记录 · '}仅供玩家查阅</small></h3>
          <p className="partner-thought">{innerThought?.text || '暂无记录'}</p>
        </section>
        <section aria-label="个人目标">
          <h3>当前目标</h3>
          <Goals items={person.kind === 'special' ? person.activeGoals : undefined} />
          <h3>长期目标{longTermGoals?.lastRecordedOnly && <small>上次记录</small>}</h3>
          <Goals items={longTermGoals?.goals} />
        </section>
      </div>
    </div>
  </div>;
}
