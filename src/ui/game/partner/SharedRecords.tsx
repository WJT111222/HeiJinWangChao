import { useMemo, useState, type ReactNode } from 'react';
import { partnerEnding, partnerStatus } from '../../panels/partnerLabels';
import { dateTime, type PlayerPartner } from '../../panels/playerView';
import './sharedRecords.css';

const kinships = { biological: '亲生', adoptive: '收养', step: '继亲', other: '其他' };
const agreementStatus = {
  pending: '尚未兑现', fulfilled: '已兑现', renegotiated: '重新约定', broken: '已破裂', expired: '已失效',
  preparing: '筹备中', active: '进行中', blocked: '受阻', completed: '已完成', cancelled: '已取消',
};
type Agreement = PlayerPartner['promises'][number] | PlayerPartner['jointPlans'][number];
type Moment = {
  id: string;
  at: string | null;
  changes: PlayerPartner['history'];
  events: PlayerPartner['timeline'];
};

// Only a known common timestamp makes a shared slot. Undated memories stay undated.
function moments({ history, timeline, timePending }: PlayerPartner, earliest: boolean) {
  const slots = new Map<string, Moment>();
  const moment = (at: string | null, key: string) => {
    const id = at ? String(Date.parse(at)) : key;
    let slot = slots.get(id);
    if (!slot) {
      slot = { id, at, changes: [], events: [] };
      slots.set(id, slot);
    }
    return slot;
  };
  history.forEach((change, i) => moment(timePending ? null : change.at, 'change-' + i).changes.push(change));
  timeline.forEach(event => moment(event.occurredAt, 'event-' + event.id).events.push(event));
  return [...slots.values()].sort((a, b) => a.at && b.at
    ? (earliest ? 1 : -1) * (Date.parse(a.at) - Date.parse(b.at))
    : Number(!a.at) - Number(!b.at));
}

function RecordTime({ at }: { at?: string | null }) {
  return at ? <time dateTime={at}>{dateTime(at)}</time> : <span>时间不详</span>;
}

function Collection<T extends { id: string }>({ title, entries, control, children }: {
  title: string; entries: T[]; control?: ReactNode; children: (row: T) => ReactNode;
}) {
  const [count, setCount] = useState(6);
  return <section aria-label={title}>
    <div className="shared-heading"><h3>{title}</h3>{control}</div>
    {entries.length
      ? <ol>{entries.slice(0, count).map(row => <li key={row.id}>{children(row)}</li>)}</ol>
      : <p className="shared-empty">暂无记录</p>}
    {entries.length > count && <button type="button" className="shared-more"
      aria-label={`查看更多 · ${title}`} onClick={() => setCount(count + 10)}>查看更多（余 {entries.length - count} 条）</button>}
  </section>;
}

function Timeline({ partner }: { partner: PlayerPartner }) {
  const [earliest, setEarliest] = useState(false);
  const entries = useMemo(() => moments(partner, earliest), [partner, earliest]);
  return <div className="shared-axis">
    <Collection title="两人的时间线" entries={entries} control={entries.length > 1 &&
      <button type="button" onClick={() => setEarliest(!earliest)} className="shared-sort">
        <span aria-hidden="true">⇅ </span>{earliest ? '最早在前' : '最近在前'}
      </button>}>
      {({ at, changes, events }) => {
        // The archive header already explains the ending. A shared body is printed once.
        const labels = changes.map(row => row.endedBy ? partnerEnding[row.endedBy] : partnerStatus[row.status]);
        const reasons = new Set(changes.filter(row => !row.endedBy).map(row => row.reason).filter(Boolean));
        events.forEach(event => reasons.delete(event.text));
        return <>
          <div className="shared-caption">
            <span className="history-pin" aria-hidden="true"/>
            <RecordTime at={at}/>
            {labels.map((label, index) => <strong key={index}>{label}</strong>)}
          </div>
          {[...reasons].map(reason => <p key={reason}>{reason}</p>)}
          {events.map(event => <div key={event.id}>
            <p>{event.text}</p>
            {event.correction && <details>
              <summary>更正于 <RecordTime at={event.correction.at}/></summary>
              <p>首次记录于 <RecordTime at={event.at}/></p>
              {event.reason && event.reason !== event.text && <p>{event.reason}</p>}
              {event.correction.reason && <p>更正说明 · {event.correction.reason}</p>}
            </details>}
          </div>)}
        </>;
      }}
    </Collection>
  </div>;
}

function AgreementRecord({ entry }: { entry: Agreement }) {
  const latest = entry.history.at(-1)!;
  return <>
    <div className="shared-caption"><strong>{agreementStatus[latest.status]}</strong><RecordTime at={latest.at}/></div>
    <p>{latest.content}</p>
    {entry.history.length > 1 && <details>
      <summary>变更记录</summary>
      {latest.reason && <p>最近变更 · {latest.reason}</p>}
      <ol>{entry.history.slice(0, -1).reverse().map((row, index) => <li key={index}>
        <div className="shared-caption"><strong>{agreementStatus[row.status]}</strong><RecordTime at={row.at}/></div>
        <p>{row.content}</p>
        {row.reason && <p>{row.reason}</p>}
      </li>)}</ol>
    </details>}
  </>;
}

export function SharedRecords({ partner, onPerson }: { partner: PlayerPartner; onPerson: (id: string) => void }) {
  return <div className="partner-shared" key={partner.id}>
    <Timeline partner={partner}/>
    <div className="shared-notes">
      <Collection title="共同纪念物" entries={partner.keepsakes}>
        {row => <>
          <h4>{row.name}</h4>
          <div className="shared-caption"><RecordTime at={row.obtainedAt}/><strong>{row.status}</strong></div>
          <p>{row.description}</p>
          <p className="shared-meaning">{row.meaning}</p>
        </>}
      </Collection>
      <Collection title="彼此约定" entries={partner.promises}>
        {entry => <AgreementRecord entry={entry}/>}
      </Collection>
      <Collection title="共同计划" entries={partner.jointPlans}>
        {entry => <AgreementRecord entry={entry}/>}
      </Collection>
    </div>
    <section className="shared-family" aria-label="子女与家庭">
      <div className="shared-heading"><h3>子女与家庭</h3></div>
      {partner.children.length ? <ol>{partner.children.map(({ person, bornAt, kinship }) =>
        <li key={person.id}>
          <h4><button type="button" className="shared-child" onClick={() => onPerson(person.id)}>{person.name}</button></h4>
          <p>{kinships[kinship]}子女 · {person.age === undefined ? '年龄未知' : person.age + ' 岁'}
            {person.identity && ' · ' + person.identity}</p>
          <p className="shared-caption">出生时间 <RecordTime at={bornAt}/></p>
        </li>
      )}</ol> : <p className="shared-empty">暂无记录</p>}
    </section>
  </div>;
}
