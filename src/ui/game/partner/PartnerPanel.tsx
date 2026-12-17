import { useRef, useState } from 'react';
import type { GameState } from '../../../domain/state';
import { Dialog } from '../../Dialog';
import { NpcPanel, type NpcManagement } from '../../panels/NpcPanel';
import type { PlayerView } from '../../panels/playerView';
import type { Settings } from '../../settings/model';
import type { DiarySource } from '../DiaryControls';
import { DiaryList, DiaryShelf } from './DiaryShelf';
import { PartnerHistory } from './PartnerHistory';
import { PartnerLife } from './PartnerLife';
import { PartnerSelection } from './PartnerSelection';
import { SharedRecords } from './SharedRecords';
import type { PartnerSelectionControls } from './usePartnerSelection';
import './partner.css';

const pages = ['人物近况', '共同记录', '伴侣日记', '历史档案'] as const;
export type PartnerAccess =
  | { diary: DiarySource; selection: PartnerSelectionControls }
  | { snapshot: GameState; display: Settings['display'] };

export function PartnerPanel({ view, access, management, onLocation }: {
  view: PlayerView; access: PartnerAccess; management?: NpcManagement; onLocation?: (id: string) => void;
}) {
  const [page, setPage] = useState<typeof pages[number]>('人物近况');
  const [person, setPerson] = useState<string>();
  const opener = useRef<HTMLElement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  if (!view.pureLove) return null;
  const { active, previous } = view.pureLove;
  const showPerson = (id: string) => {
    opener.current = document.activeElement as HTMLElement;
    setPerson(id);
  };
  const closePerson = () => setPerson(undefined);
  const life = active && <PartnerLife view={view} partner={active} onPerson={showPerson} onLocation={onLocation} />;
  const diaries = (segmentId?: string) => 'diary' in access
    ? <DiaryShelf diary={access.diary} segmentId={segmentId} />
    : <DiaryList state={access.snapshot} display={access.display} segmentId={segmentId} />;

  return <div className="partner-album" ref={root}>
    <nav className="partner-pages" aria-label="伴侣档案分节">
      {pages.map(name => <button key={name} type="button" aria-pressed={page === name} onClick={() => {
        if (name === page) return;
        const outer = root.current?.closest<HTMLElement>('.mobile-archive .modal-body, .history-reading');
        if (outer) outer.scrollTop = 0;
        setPage(name);
      }}>{name}</button>)}
    </nav>
    <div className="partner-content" key={page}>
      {page === '人物近况' && ('selection' in access
        ? <PartnerSelection view={view} selection={access.selection}>{life}</PartnerSelection>
        : life ?? <p className="partner-blank">此时尚未指定伴侣</p>)}
      {page === '共同记录' && (active
        ? <SharedRecords key={active.id} partner={active} onPerson={showPerson} />
        : <p className="partner-blank">{previous.length ? '过往的共同记录可在历史档案中查阅。' : '暂无共同记录'}</p>)}
      {page === '伴侣日记' && diaries()}
      {page === '历史档案' && <PartnerHistory previous={previous} onPerson={showPerson} diaries={diaries} />}
    </div>
    {person && <Dialog title="NPC 人物档案" tone="paper" paperPalette className="npc-dialog household-profile"
      mobileVariant="sheet" sheetFull seal="人" closeLabel="关闭人物档案并返回伴侣档案"
      onClose={closePerson} returnFocus={() => opener.current}>
      <NpcPanel view={view} initialId={person} management={management} onBack={closePerson} />
    </Dialog>}
  </div>;
}
