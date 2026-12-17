import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { PartnerRef } from '../../../domain/pureLove/schema';
import { canEnd } from '../../../domain/pureLove/validation';
import type { PlayerView } from '../../panels/playerView';
import { RosterPerson } from '../../panels/NpcPanel';
import type { PartnerSelectionControls } from './usePartnerSelection';
import './partnerSelection.css';

type Management = { selection: PartnerSelectionControls; children?: ReactNode };
type Partners = NonNullable<PlayerView['pureLove']>;
type Contact = Partners['candidates'][number];

function scrollHost(element: HTMLElement | null) {
  return element?.closest<HTMLElement>('.modal-body') ?? element?.closest<HTMLElement>('.partner-content');
}

export function PartnerSelection({ view, ...props }: Management & { view: PlayerView }) {
  const love = view.pureLove;
  if (!love) return null;
  // A different episode, even with the same NPC, cannot inherit a pending choice.
  const key = JSON.stringify([props.selection.owner, love.active?.id, love.active?.status]);
  return <Selection key={key} love={love} {...props} />;
}

function Selection({ love, selection, children }: Management & { love: Partners }) {
  const { active } = love;
  const [mode, setMode] = useState<'profile' | 'choose' | 'unbind'>('profile');
  const [error, setError] = useState('');
  const opener = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const priorScroll = useRef<number | undefined>(undefined);
  const { blocked, pending } = selection;
  const reason = pending ? '正在保存伴侣档案…' : blocked;
  const formal = active && !canEnd(active.status, 'unbound');

  useLayoutEffect(() => {
    if (mode === 'choose') {
      back.current?.focus({ preventScroll: true });
      const pane = scrollHost(back.current);
      if (pane) pane.scrollTop = 0;
    } else if (priorScroll.current !== undefined) {
      const pane = scrollHost(opener.current);
      if (pane) pane.scrollTop = priorScroll.current;
      priorScroll.current = undefined;
      opener.current?.focus({ preventScroll: true });
    }
  }, [mode]);

  function choose() {
    priorScroll.current = scrollHost(opener.current)?.scrollTop;
    setMode('choose');
  }

  async function save(contact: Contact | null) {
    if (reason) return;
    setError('');
    const origin = back.current ?? opener.current;
    const pane = scrollHost(origin);
    const failure = await selection.change(contact && { npcId: contact.id, identityKey: contact.identityKey });
    if (failure) { setError(failure); return; }
    if (origin?.isConnected) {
      if (pane) pane.scrollTop = 0;
      origin.closest('.partner-album')?.querySelector<HTMLElement>('.partner-pages [aria-pressed=true]')?.focus({ preventScroll: true });
    }
  }

  if (mode === 'choose') return <ContactDirectory candidates={love.candidates} active={active?.person.name}
    back={<button type="button" className="paper-back" ref={back} onClick={() => { setMode('profile'); setError(''); }}>← 返回人物近况</button>}
    reason={reason} error={error} onSave={save} />;

  if (!active) return <section className="partner-empty">
    <h3>尚未指定伴侣</h3>
    <p>可从联系人中选择一人，记录彼此的生活。故事中双方确立关系后，也会自动建档。</p>
    <button className="primary" ref={opener} disabled={Boolean(reason)} onClick={choose}>指定伴侣</button>
    {reason && <small role="status">{reason}</small>}
  </section>;

  return <>
    {children}
    <footer className="partner-management">
      {formal ? <p>双方已确立关系。关系结束前，不能手动更换档案对象或解除绑定。</p>
        : mode === 'unbind' ? <>
          <p>解除与{active.person.name}的档案绑定？原有资料会收入历史档案，人物关系保持不变。修改后将无法撤回上一回合。</p>
          <div>
            <button ref={opener} disabled={pending} onClick={() => { setMode('profile'); setError(''); }}>取消</button>
            <button disabled={Boolean(reason)} onClick={() => void save(null)}>确认解除</button>
          </div>
        </> : <>
          <p>双方尚未确立关系，可更换或解除档案绑定。</p>
          <div>
            <button ref={opener} disabled={Boolean(reason)} onClick={choose}>更换伴侣</button>
            <button disabled={Boolean(reason)} onClick={() => setMode('unbind')}>解除绑定</button>
          </div>
        </>}
      {!formal && reason && <small role="status">{reason}</small>}
      {error && <small role="alert">{error}</small>}
    </footer>
  </>;
}

function ContactDirectory({ candidates, active, back, reason, error, onSave }: {
  candidates: Contact[]; active?: string; back: ReactNode; reason?: string; error: string; onSave: (person: Contact) => void;
}) {
  const [query, setQuery] = useState('');
  const [choice, setChoice] = useState<PartnerRef>();
  const needle = query.trim().toLocaleLowerCase();
  const matches = candidates.filter(person => [person.name, ...person.aliases].some(name => name.toLocaleLowerCase().includes(needle)));
  return <section className="partner-contacts">
    {back}
    <h3>{active ? '更换伴侣' : '指定伴侣'}</h3>
    <p>仅指定档案的记录对象，不代表双方已建立恋爱关系，也不会改变人物原有的感情。</p>
    {active && <p>更换后，{active}的记录和日记会收入历史档案。</p>}
    {reason && <p role="status">{reason}</p>}
    {!candidates.length ? <p className="empty">暂无其他符合条件的联系人。只可选择已确认成年、符合「设置 → 写作 → 私密设置」中性别偏好的人物。</p> : <>
      <label className="f-label">搜索联系人
        <input className="f-input search" type="search" placeholder="姓名或别名" value={query} onChange={e => { setQuery(e.target.value); setChoice(undefined); }} />
      </label>
      <ul className="npc-people" aria-label="可选联系人">{matches.map(person => {
        const selected = choice?.npcId === person.id && choice.identityKey === person.identityKey;
        const facts = [person.age + ' 岁', person.identity || '身份未记录', '好感度 ' + (person.affinity ?? '尚未确认')].join(' · ');
        return <li key={person.id} className="npc-directory-row">
          <RosterPerson id={person.id} name={person.name} action="选择联系人" selected={selected}
            description={facts + '，' + person.relationshipText}
            select={() => setChoice(selected ? undefined : { npcId: person.id, identityKey: person.identityKey })}>
            <span className="txt"><strong>{person.name}</strong><small>{facts}</small><small>{person.relationshipText || '关系尚未记录'}</small></span>
          </RosterPerson>
          {selected && <div className="partner-choice">
            <small>从下一回合开始记录。修改后将无法撤回上一回合。</small>
            <button className="primary" disabled={Boolean(reason)} onClick={() => onSave(person)}>{active ? '确认更换' : '确认指定'}</button>
            {error && <small role="alert">{error}</small>}
          </div>}
        </li>;
      })}</ul>
      {!matches.length && <p className="empty">没有找到符合条件的联系人。</p>}
    </>}
  </section>;
}
