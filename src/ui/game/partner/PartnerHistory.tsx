import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { partnerEnding, partnerStatus } from '../../panels/partnerLabels';
import { dateTime, type PlayerPartner } from '../../panels/playerView';
import { PartnerName, PartnerPregnancy, PastLife } from './PartnerLife';
import { SharedRecords } from './SharedRecords';

function Period({ partner }: { partner: PlayerPartner }) {
  const first = partner.history.find(row => row.status !== 'unconfirmed' && row.status !== 'ended');
  const last = partner.history.at(-1)!;
  const prior = partner.history.at(-2);
  return <div className="partner-period">
    <strong>{partnerStatus[prior?.status ?? 'unconfirmed']} · {last.endedBy ? partnerEnding[last.endedBy] : '关系结束'}</strong>
    <span>{first ? '确立' : '建档'}于 {dateTime((first ?? partner.history[0]).at)} 至 {dateTime(last.at)}</span>
    {last.reason && last.reason !== (last.endedBy && partnerEnding[last.endedBy]) && <p>{last.reason}</p>}
  </div>;
}

export function PartnerHistory({ previous, onPerson, diaries }: {
  previous: PlayerPartner[]; onPerson: (id: string) => void; diaries: (segmentId: string) => ReactNode;
}) {
  const [selected, setSelected] = useState<string>();
  const [reading, setReading] = useState(false);
  const pane = useRef<HTMLDivElement>(null);
  const last = useRef<{ id: string; top: number } | null>(null);
  const partner = previous.find(row => row.id === selected);
  function scrollPane() {
    return pane.current?.closest<HTMLElement>('.mobile-archive .modal-body, .archive .partner-content, .history-reading');
  }
  useLayoutEffect(() => {
    const scroll = scrollPane();
    if (!last.current || !scroll) return;
    if (partner) {
      scroll.scrollTop = 0;
      pane.current?.querySelector('button')?.focus({ preventScroll: true });
    } else {
      const id = last.current.id;
      scroll.scrollTop = last.current.top;
      Array.from(pane.current!.querySelectorAll('button')).find(button => button.dataset.episode === id)?.focus({ preventScroll: true });
      last.current = null;
    }
  }, [partner?.id, reading]);

  return <div className="partner-history" ref={pane}>
    {!previous.length && <p className="partner-blank">暂无已结束的伴侣档案</p>}
    {partner ? <>
      <div className="partner-return">
        <button type="button" onClick={() => { setReading(false); setSelected(undefined); }}>← 返回历史档案</button>
        <button type="button" onClick={() => setReading(!reading)}>{reading ? '查看这段共同记录' : '查看这段日记'}</button>
      </div>
      <div className="partner-episode">
        <PartnerName partner={partner} onPerson={onPerson} />
        <Period partner={partner} />
      </div>
      {reading ? diaries(partner.id) : <>
        {partner.livingSituation && <p className="partner-past-home">共同生活 {partner.livingSituation.text}</p>}
        <PastLife partner={partner} />
        <PartnerPregnancy partner={partner} archived />
        <SharedRecords partner={partner} onPerson={onPerson} />
      </>}
    </> : previous.map(row => <section key={row.id} className="partner-episode" aria-label={row.person.name + '的历史档案'}>
      <PartnerName partner={row} onPerson={onPerson} />
      <Period partner={row} />
      <button className="partner-open" data-episode={row.id} type="button" onClick={() => {
        last.current = { id: row.id, top: scrollPane()?.scrollTop ?? 0 };
        setSelected(row.id);
      }}>查阅档案 <span aria-hidden="true">›</span></button>
    </section>)}
  </div>;
}
