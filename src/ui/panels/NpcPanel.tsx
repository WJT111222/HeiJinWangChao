import { ListRemovalButton } from '../ListRemoval';
import type { ListRemovalControls } from '../game/useListRemoval';
import type { ReactNode } from 'react';
import { useImages } from '../images/ImageScope';
import { ImageAvatar, ImageEntry, NpcAvatarEntry, Portraits } from '../images/ImageGallery';
import { useEffect, useId, useRef, useState } from 'react';
import { Detail, Empty } from '../Dialog';
import { dateTime } from './playerView';
import type { ObservedMemory, PlayerView } from './playerView';
import { organizationNpcIds } from './organizationView';
import { RecordList } from './WorldRecord';
import { isProtagonistOnly } from '../../domain/systemFlow/publicity';
import { phoneContactLabels } from '../../domain/npc/contacts';
import { formatBirthDate } from '../../domain/birthdays';

export type NpcManagement = { change: (id: string) => void; pendingId?: string; message: string };
type Person = PlayerView['npc'][number];
const dollVisibility = '灵偶 · 仅你可见';
const nature = { observed: '亲历 / 观察', reported: '转述（未核实）', suspected: '推测（未确认）', unknown: '认知来源未分类' };
const gender = { female: '女', male: '男', unknown: '未记录' };
const placeRole = { home: '住处', work: '工作地点', frequent: '经常活动' };

function Star({ person, management }: { person: Person; management?: NpcManagement }) {
  return <button className={`npc-star ${person.kind === 'special' ? 'is-special' : ''}`} type="button"
    aria-label={`${person.kind === 'special' ? '取消特殊身份' : '设为特殊人物'}：${person.name}`}
    aria-pressed={person.kind === 'special'} disabled={!management || Boolean(management.pendingId)}
    onClick={() => management?.change(person.id)}>
    <span aria-hidden="true">{person.kind === 'special' ? '★' : '☆'}</span>
  </button>;
}

/** Human-readable source links, not raw ID/provenance objects. Does not rewrite a record. */
export function PersonMemory({ memory, view, person }: { memory: ObservedMemory; view: PlayerView; person: Person }) {
  const turns = memory.sourceTurnIds.map(id => view.journal.find(t => t.turnId === id)).filter(t => t !== undefined);
  return <article className="entry npc-memory">
    <span className="tag">{memory.layer}</span>{' '}<span>{nature[memory.knowledgeKind ?? 'unknown']}</span>
    <p className="muted">{memory.createdAtGameTime ? dateTime(memory.createdAtGameTime) : '历史回合时间未记录'} · {memory.visibility === 'internal' ? '内部世界记录 · 不代表任何角色已知' : memory.visibility === 'npc_private' ? '人物私有记录 · 不代表主角已知' : '主角已知记录'}</p>
    <p className="prose">{memory.text}</p>
    {memory.knowledgeSource && <p className="prose">知识来源：{memory.knowledgeSource}</p>}
    <details><summary>来源与认知</summary>
      <p>{turns.length ? turns.map(t => `第 ${t.turnNumber} 回合`).join('、') : '来源回合未记录或原文暂不可用'}</p>
      {memory.affectedEntityRefs.length > 0 && <p>相关人物／组织：{memory.affectedEntityRefs.map(ref => ref.kind === 'protagonist' ? view.protagonist.name : ref.kind === 'npc' ? view.npc.find(n => n.id === ref.id)?.name ?? '历史人物' : view.organizations.find(o => o.id === ref.id)?.name ?? '历史组织').join('、')}</p>}
      {memory.npcProvenance && <p>总结依据：{memory.npcProvenance.sourceMemoryIds.map(id => {
        const index = person.memories.findIndex(m => m.id === id);
        return index < 0 ? '原始来源暂不可用' : `第 ${index + 1} 条人物原始记忆`;
      }).join('、')}</p>}
    </details>
  </article>;
}

export function PrivateProfile({ person }: { person: Person }) {
  const adult = person.age === undefined || person.age >= 18;
  const eligible = person.kind === 'special' && adult && (person.gender === 'female' || person.gender === 'male');
  if (!eligible) return null;
  const profile = person.privateProfile;
  const isMale = person.gender === 'male';
  const title = isMale ? '私密档案' : '香闺秘档';
  return <section className="npc-section" aria-label={title}><h4>{title}</h4>
    {profile ? <dl>
      <Detail label="身材描述">{profile.bodyDescription || '未记录'}</Detail>
      <Detail label={isMale ? '上身与腰腹' : '胸部描述'}>{profile.chestDescription || '未记录'}</Detail>
      <Detail label="臀部">{profile.assDescription || '未记录'}</Detail>
      {isMale
        ? <Detail label="阴茎描述">{profile.penisDescription || '未记录'}</Detail>
        : <Detail label="小穴描述">{profile.pussyDescription || '未记录'}</Detail>}
      <Detail label={isMale ? '是否处男' : '是否处女'}>{profile.isVirgin === true ? '是' : profile.isVirgin === false ? '否' : '未记录'}</Detail>
      <Detail label="初次经历对象">{profile.firstExperienceTarget || '未记录'}</Detail>
      <Detail label="初次经历时间">{profile.firstExperienceTime || '未记录'}</Detail>
      <Detail label="初次性经历">{profile.firstExperienceText || '尚未记录初次经历'}</Detail>
    </dl> : <Empty>私密档案尚未建立</Empty>}
  </section>;
}

export function RosterPerson({ id, name, selected, select, description, action = '查看人物', children }: {
  id: string; name: string; selected: boolean; select: () => void; description?: string; action?: string; children: ReactNode;
}) {
  const view = useImages();
  const props = { 'data-npc-id': id, 'aria-label': action + '：' + name, 'aria-description': description, 'aria-pressed': selected, onClick: select };
  const letter = Array.from(name)[0];
  if (!view?.current('npc', id, 'avatar')) return <button className="person-row" {...props}>
    <span className="avatar" aria-hidden="true">{letter}</span>{children}</button>;
  return <div className="person-row illustrated-person" aria-current={selected || undefined}>
    <span className="avatar"><ImageAvatar kind="npc" id={id}>{letter}</ImageAvatar></span>
    <button className="roster-text" {...props}>{children}</button>
  </div>;
}
function sectionBoundary(pane: HTMLElement, head: HTMLElement) {
  return (head.dataset.longHeading === 'true' ? pane.getBoundingClientRect().top : head.getBoundingClientRect().bottom) + 12;
}

export function NpcPanel({ view, management, removal, initialId, onOpenOrganization, desktop = false, onSelect, onBack, familyMemberId }: { view: PlayerView; management?: NpcManagement; removal?: ListRemovalControls; initialId?: string; onOpenOrganization?: (id: string) => void; desktop?: boolean; onSelect?: (id: string) => void; onBack?: () => void; familyMemberId?: string }) {
  const anchorId = useId();
  const [activeSection, setActiveSection] = useState('profile');
  const heading = useRef<HTMLElement>(null), mobileNav = useRef<HTMLElement>(null);
  const returnPerson=useRef<string|undefined>(undefined);
  const [query, setQuery] = useState(''), [filter, setFilter] = useState('all');
  const [personId, setPersonId] = useState<string | undefined>(initialId), [page, setPage] = useState(0);
  const directory = useRef<HTMLDivElement>(null), detail = useRef<HTMLElement>(null);
  const directoryScroll = useRef(0), backButton = useRef<HTMLButtonElement>(null), detailTitle = useRef<HTMLHeadingElement>(null);
  const selected = view.npc.find(p => p.id === personId);
  const deleteButton = (person: Person) => removal && <ListRemovalButton controls={removal} kind="npc"
    id={person.id} name={person.name} protection={removal.npcProtection(person.id)} />;
  useEffect(() => {
    if (!selected) return;
    const pane = desktop?detail.current:detail.current?.closest<HTMLElement>('.modal-body'), head = desktop?heading.current:mobileNav.current;
    if (!pane || !head) return;
    const update = () => {
      const sections = [...pane.querySelectorAll<HTMLElement>('[data-npc-section]')];
      if (!head.isConnected) return;
      const boundary = sectionBoundary(pane, head);
      let active = sections[0]?.dataset.npcSection ?? 'profile';
      for (const section of sections) if (section.getBoundingClientRect().top <= boundary) active = section.dataset.npcSection!;
      if (pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 2) active = sections.at(-1)?.dataset.npcSection ?? active;
      setActiveSection(active);
    };
    const size = () => {
      // Exceptionally tall names remain complete without pinning over the dossier.
      const long = head.scrollHeight > pane.clientHeight * .4;
      head.dataset.longHeading = String(long);
      pane.style.setProperty('--npc-head', `${long ? 0 : head.offsetHeight + 16}px`);
      update();
    };
    const observer = new ResizeObserver(size); observer.observe(head); observer.observe(pane);
    pane.addEventListener('scroll', update, {passive:true}); size();
    return () => { observer.disconnect(); pane.removeEventListener('scroll',update); };
  }, [desktop, selected]);
  const linkedTasks = selected?.kind === 'special' ? view.tasks.filter(t => t.actorRef?.kind === 'npc' && t.actorRef.id === selected.id || selected.offscreenTaskIds.includes(t.id)) : [];
  const needle = query.trim().toLocaleLowerCase();
  const matches = view.npc.filter(p => (filter === 'all' || p.kind === filter) &&
    [p.name, ...p.aliases, p.identity].some(text => text?.toLocaleLowerCase().includes(needle)));
  const currentPage = Math.min(page, Math.max(0, Math.ceil(matches.length / 20) - 1));
  useEffect(() => { if (initialId) setPersonId(initialId); }, [initialId]);
  useEffect(() => {
    if (personId && detail.current) {
      const pane=desktop?detail.current:detail.current.closest<HTMLElement>('.modal-body');if(pane)pane.scrollTop=0;
      setActiveSection('profile');
      const target = backButton.current?.getClientRects().length ? backButton.current : detailTitle.current;
      target?.focus({ preventScroll: true });
    }
    else if (directory.current) {const pane=desktop?directory.current:directory.current.closest<HTMLElement>('.modal-body');if(pane)pane.scrollTop=directoryScroll.current;if(!desktop)[...directory.current.querySelectorAll<HTMLElement>('[data-npc-id]')].find(b=>b.dataset.npcId===returnPerson.current)?.focus({preventScroll:true});}
  }, [personId,desktop]);
  function select(id: string) { if (directory.current?.getClientRects().length) directoryScroll.current = (desktop?directory.current:directory.current.closest<HTMLElement>('.modal-body'))?.scrollTop??0;returnPerson.current=id; setPersonId(id); onSelect?.(id); }
  const location = (id?: string) => view.locations.find(p => p.id === id)?.name ?? '未记录';
  return <div className="npc-panel" data-detail={Boolean(selected)}>
    {management?.message && <p className="npc-feedback" role="status">{management.message}</p>}
    {management?.pendingId && <p role="status">正在保存人物重要性…</p>}
    <div className="npc-layout">
      <div className="npc-directory" ref={directory}>
        <div className="npc-directory-tools">
          <h3>人物名录 <small>{view.npc.length}</small></h3>
          <label className="search">搜索人物<input className={desktop ? 'f-input search' : undefined} value={query} maxLength={4000} placeholder="姓名、别名、身份或职业"
            onChange={e => { setQuery(e.target.value); setPage(0); }} /></label>
          <label>人物筛选<select className={desktop ? 'f-select' : undefined} aria-label="人物筛选" value={filter} onChange={e => { setFilter(e.target.value); setPage(0); }}>
            <option value="all">全部人物</option><option value="special">特殊人物</option><option value="ordinary">普通人物</option>
          </select></label>
        </div>
        <ul className="npc-people" aria-label="人物名录">{matches.slice(currentPage * 20, (currentPage + 1) * 20).map(person => <li key={person.id} className="npc-directory-row" data-kind={person.kind}>
          <RosterPerson id={person.id} name={person.name} description={isProtagonistOnly(person) ? dollVisibility : undefined} selected={person.id === personId} select={() => select(person.id)}>
            <span className={desktop ? 'txt' : undefined}><strong title={person.name}>{person.name}</strong>{isProtagonistOnly(person) && <small>{dollVisibility}</small>}<small>{person.identity || '身份未记录'}</small><small>{person.relationshipText}</small>
              <small>{desktop ? <><span className={`pill ${person.onScene ? 'on' : ''}`}>{person.onScene ? '本幕在场' : '场外人物'}</span>{person.lastInteractionAt && <time>{dateTime(person.lastInteractionAt)}</time>}</> : <>{person.onScene ? '本幕在场' : '场外人物'}{person.lastInteractionAt ? ` · ${dateTime(person.lastInteractionAt)}` : ''}</>}</small></span>
          </RosterPerson><Star person={person} management={management} />{deleteButton(person)}
        </li>)}</ul>
        {!matches.length && <Empty>{view.npc.length ? '暂无符合条件的人物' : '尚无正式人物档案'}</Empty>}
        {matches.length > 20 && <div className="memory-pagination"><button disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>上一页人物</button><span>第 {currentPage + 1} 页</span><button disabled={(currentPage + 1) * 20 >= matches.length} onClick={() => setPage(currentPage + 1)}>下一页人物</button></div>}
      </div>
      <section className="npc-detail" ref={detail} aria-label="人物详情">
        {selected ? <div key={selected.id}>
          {desktop ? <header className="npc-detail-heading" ref={heading}>
            <div className="nd-hero"><div className="nd-portrait"><span className="seal"><ImageAvatar kind="npc" id={selected.id}>{Array.from(selected.name)[0]}</ImageAvatar></span></div>
            <div className="nd-name"><h3 ref={detailTitle} tabIndex={-1}>{selected.name}</h3><span className="pill gold">{selected.kind === 'special' ? '特殊人物' : '普通人物'}</span>{isProtagonistOnly(selected) && <span className="pill gold">{dollVisibility}</span>}
            <div className="facts"><span>年龄 <b>{selected.age ?? '未记录'}</b></span><span>性别 <b>{gender[selected.gender ?? 'unknown']}</b></span><span>当前位置 <b>{location(selected.locationId)}</b></span><span>{selected.onScene ? '本幕在场' : '场外人物'}</span><span>最近互动 <b>{selected.lastInteractionAt ? dateTime(selected.lastInteractionAt) : '未记录'}</b></span></div></div>
            <div className="nd-rel"><div className="top">关系倾向 <b className={selected.affinity === null ? 'null' : selected.affinity < 0 ? 'neg' : undefined}>{selected.affinity === null ? '尚未确认' : selected.affinity}</b></div><AffinityMeter value={selected.affinity} /><div className="scale" aria-hidden="true"><span>-100</span><span>0</span><span>+100</span></div><p>与主角关系：{selected.relationshipText}</p></div><div className="npc-management-actions"><Star person={selected} management={management} />{deleteButton(selected)}</div></div>
            <nav className="nd-tabs" aria-label="人物资料分节">{[['profile','人物档案'],['contact','联系与地点'],...(selected.kind === 'special' ? [['special','特殊人物资料']] : []),['known','已知信息'],['memory','记忆与总结']].map(([key,label]) => <button key={key} aria-current={activeSection === key ? 'true' : undefined} aria-controls={`${anchorId}-${key}`} onClick={() => {
              const pane = detail.current, head = heading.current, target = document.getElementById(`${anchorId}-${key}`);
              if (!pane || !head || !target) return;
              // 对最终滚动距离向上取整，避免分节顶端因像素取整停在判定线下方。
              const top = Math.ceil(pane.scrollTop + target.getBoundingClientRect().top - sectionBoundary(pane, head));
              pane.scrollTo({ top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
              setActiveSection(key);
            }}>{label}</button>)}</nav>
          </header> : <header className="npc-detail-heading">
            <button className="npc-back" ref={backButton} onClick={onBack ?? (() => setPersonId(undefined))}>← {onBack ? view.pureLove ? '返回伴侣档案' : '返回后宫' : '返回人物名录'}</button>
            <div className="npc-detail-title"><div><span className="avatar"><ImageAvatar kind="npc" id={selected.id}>{Array.from(selected.name)[0]}</ImageAvatar></span><span className="tag">{selected.kind === 'special' ? '特殊人物' : '普通人物'}</span>{isProtagonistOnly(selected) && <span className="tag">{dollVisibility}</span>}<h3 ref={detailTitle} tabIndex={-1}>{selected.name}</h3></div><div className="npc-management-actions"><Star person={selected} management={management} />{deleteButton(selected)}</div></div>
          </header>}
          {!desktop&&<nav className="paper-section-nav" aria-label="人物资料分节" ref={mobileNav}>{[['profile','人物档案'],['contact','联系与地点'],...(selected.kind==='special'?[['special','特殊人物资料']]:[]),['known','已知信息'],['memory','记忆与总结']].map(([key,label])=><button key={key} aria-current={activeSection===key?'true':undefined} aria-controls={`${anchorId}-${key}`} onClick={()=>{const pane=detail.current?.closest<HTMLElement>('.modal-body'),target=document.getElementById(`${anchorId}-${key}`);if(pane&&target)pane.scrollTo({top:pane.scrollTop+target.getBoundingClientRect().top-pane.getBoundingClientRect().top-(mobileNav.current?.offsetHeight??0)-8,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});setActiveSection(key);}}>{label}</button>)}</nav>}
          <div className="npc-image-actions">
            <NpcAvatarEntry id={selected.id} />
            <ImageEntry kind="npc" id={selected.id} home={familyMemberId === selected.id}/>
          </div>
          <section className="npc-section" data-npc-section="profile" id={`${anchorId}-profile`}><h4>人物档案</h4>
            <Portraits kind="npc" id={selected.id} home={familyMemberId === selected.id}/>
            <dl>
            <Detail label="别名">{selected.aliases.join('、') || '未记录'}</Detail>
            <Detail label="年龄">{selected.age ?? '未记录'}</Detail>
            {selected.birthDate && <Detail label="生日">{formatBirthDate(selected.birthDate)}</Detail>}<Detail label="性别">{gender[selected.gender ?? 'unknown']}</Detail>
            <Detail label="身份">{selected.identity || '未记录'}</Detail>
            <Detail label="与主角关系">{selected.relationshipText}</Detail><Detail label="关系倾向">{selected.affinity === null ? '尚未确认' : selected.affinity}</Detail>
            <Detail label="场景状态">{selected.onScene ? '本幕在场' : '场外人物'}</Detail><Detail label="当前位置">{location(selected.locationId)}</Detail>
            <Detail label="最近互动">{selected.lastInteractionAt ? dateTime(selected.lastInteractionAt) : '未记录'}</Detail>
            <Detail label="外貌">{selected.appearance || '未记录'}</Detail><Detail label="性格">{selected.temperament || '未记录'}</Detail>
            <Detail label="能力">{selected.skills.join('、') || '未记录'}</Detail><Detail label="身体状态">{selected.healthText || '未记录'}</Detail>
            <Detail label="个人背景">{selected.background || '未记录'}</Detail>
          </dl></section>
          <section className="npc-section" data-npc-section="contact" id={`${anchorId}-contact`}><h4>联系与常驻地点</h4>
            <p>联系人：<span className={desktop ? `pill ${selected.phoneContact?.status === 'known' ? 'on' : selected.phoneContact?.status === 'invalid' ? 'warn' : ''}` : undefined}>{phoneContactLabels[selected.phoneContact?.status ?? 'unknown']}</span></p>{selected.phoneContact?.note && <p className="prose">{selected.phoneContact.note}</p>}
            {selected.usualLocations?.length ? <ul>{selected.usualLocations.map((place, i) => <li key={i}>{placeRole[place.role]}：{location(place.locationId)} <span className="tag">{place.knownToProtagonist ? '主角已知' : '世界记录／主角未知'}</span></li>)}</ul> : <Empty>常驻地点未记录</Empty>}
          </section>
          {selected.kind === 'special' && <section className="npc-section" data-npc-section="special" id={`${anchorId}-special`}><h4>特殊人物资料</h4>
            {selected.profilePending && <p className="npc-pending" role="status">特殊人物资料待完善，将在后续正常剧情的 Variables 阶段尝试补充。</p>}
            <dl><Detail label="详细经历">{selected.detailedBackground || '未记录'}</Detail><Detail label="个人目标">{selected.activeGoals.join('；') || '未记录'}</Detail><Detail label="习惯">{selected.habits.join('；') || '未记录'}</Detail></dl>
            <h4>人物关系网</h4>
            {selected.relationshipNetwork?.length ? <div className={desktop ? 'npc-relations' : undefined}>{selected.relationshipNetwork.map((relation, i) => {
              const target = relation.npcId ? view.npc.find(n => n.id === relation.npcId) : undefined;
              const name = target?.name ?? relation.name;
              return <article className="entry" key={i}>
                {target ? <button className="npc-relation-link" onClick={() => select(target.id)}>{name}</button> : <strong>{name}</strong>}
                <p>{relation.relationship} · {selected.name}对{name}的好感：{relation.affinity ?? '未知'}</p>{desktop && <AffinityMeter value={relation.affinity ?? null} />}<p className="prose">{relation.description || '未记录'}</p>
              </article>;
            })}</div> : <Empty>尚无已记录关系</Empty>}
            <h4>关联任务</h4>{linkedTasks.length ? <ul className={desktop ? 'tasks' : undefined}>{linkedTasks.map(task => <li key={task.id}>{task.goal}</li>)}</ul> : <Empty>暂无专属任务</Empty>}
          </section>}
          {onOpenOrganization && <section className="npc-section"><h4>已确认关联组织</h4>
            {view.organizations.filter(org => organizationNpcIds(org).includes(selected.id)).map(org => <p key={org.id}><button onClick={() => onOpenOrganization(org.id)}>{org.name}</button></p>)}
          </section>}
          <PrivateProfile person={selected} />
          {selected.profile && <details className="npc-section"><summary>创角原始设定（不替代当前状态）</summary><dl>
            <Detail label="原始姓名">{selected.authoredProfile?.name || '未记录'}</Detail><Detail label="原始身份">{selected.authoredProfile?.identity || '未记录'}</Detail>
            <Detail label="原始关系">{selected.authoredProfile?.relationshipText || '未记录'}</Detail><Detail label="原始年龄">{selected.profile.age ?? '未记录'}</Detail>
            <Detail label="外貌">{selected.profile.appearance}</Detail><Detail label="性格">{selected.profile.temperament}</Detail><Detail label="能力">{selected.profile.skills.join('、')}</Detail><Detail label="个人经历">{selected.profile.background}</Detail>
          </dl></details>}
          <div className={desktop ? "npc-section" : undefined} data-npc-section="known" id={`${anchorId}-known`}>{desktop && <h4>人物已知信息</h4>}<RecordList key={`${selected.id}:knowledge`} label="人物已知信息" entries={selected.knownInformation} text={info => `${info.text} ${info.source}`} render={info => <article className="entry"><p className="prose">{info.text}</p><p className="prose">来源：{info.source}</p><time>{dateTime(info.learnedAt)}</time></article>} /></div>
          <div className={desktop ? "npc-section" : undefined} data-npc-section="memory" id={`${anchorId}-memory`}>{desktop && <h4>人物记忆与总结</h4>}<RecordList key={`${selected.id}:memory`} label="人物记忆与总结" entries={view.memories.filter(m => m.ownerNpcId === selected.id)} text={m => `${m.text} ${m.knowledgeSource ?? ''}`} render={memory => <PersonMemory memory={memory} view={view} person={selected} />} /></div>
        </div> : <Empty>选择人物，查看完整资料与独立认知。</Empty>}
      </section>
    </div>
  </div>;
}

export function AffinityMeter({value}: {value: number | null}) { const v = value === null ? null : Math.max(-100,Math.min(100,value)); return <div className={`meter ${v === null ? 'null' : v < 0 ? 'neg' : ''}`} aria-hidden="true">{v !== null && <i style={{left:`${v < 0 ? 50 + v / 2 : 50}%`,width:`${Math.abs(v)/2}%`}} />}</div>; }
