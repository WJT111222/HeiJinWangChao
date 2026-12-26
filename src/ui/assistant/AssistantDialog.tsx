import { useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { SaveRepository } from '../../services/storage/saveRepository';
import type { WorkflowView } from '../../assistant/readContext';
import { FeedbackComposer } from './FeedbackReminder';
import { Exchange } from './Exchange';
import type { AssistantProfileState, AssistantScope } from '../../assistant/threads';
import type { Settings } from '../settings/model';
import { Dialog } from '../Dialog';
import { useAssistant } from './useAssistant';
import { AssistantApiSettings } from './AssistantApiSettings';
import { DesktopIntroduction, Emblem, PhoneIntroduction, Portrait } from './Introduction';
import { Conversations } from './Conversations';
import { DesktopComposer, PhoneComposer } from './Composer';
import { useDesktopFeedback } from '../Feedback';
import { Icon } from './Icon';
import { CharacterPicker } from './CharacterPicker';
import type { useAssistantProfile } from './useAssistantProfile';
import './assistant.css';
import './character.css';

export type DialogProps = {
  faultNotice?: React.ReactNode;
  actions: import('../../assistant/actions').ActionHost; repository?: SaveRepository; workflow: RefObject<WorkflowView | undefined>;
  scope: AssistantScope; settings: Settings; onClose: () => void;
};

export function AssistantDialog({ controller, ...props }: DialogProps & {
  controller: ReturnType<typeof useAssistantProfile>;
}) {
  const { profile, commit, isCurrent } = controller;
  // A different character needs a fresh controller, conversation history and task authorization.
  return <AssistantChat key={profile.active ? profile.custom?.id : 'official'} {...props} profile={profile} commit={commit} isCurrent={isCurrent} />;
}

function AssistantChat({ faultNotice, scope, settings, repository, workflow, actions, onClose, profile, commit, isCurrent }: DialogProps & {
  profile: AssistantProfileState; isCurrent: () => Promise<boolean>;
  commit: (previous: AssistantProfileState, next: AssistantProfileState) => Promise<void>;
}) {
  const custom = profile.active ? profile.custom : undefined;
  // Keep the revision the editor opened, even if another tab refreshes our profile.
  const [picking, setPicking] = useState<AssistantProfileState>();
  const desktop = useDesktopFeedback();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [apiOpen, setApiOpen] = useState(false);
  const chat = useAssistant(scope, settings, { repository, actions, isCurrent, get workflow() { return workflow.current; } }, custom);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(true);
  const [away, setAway] = useState(false);
  const id = chat.current?.id;
  function toLatest() {
    follow.current = true;
    setAway(false);
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }
  useLayoutEffect(() => {
    follow.current = true;
    setAway(false);
  }, [id]);
  useLayoutEffect(() => {
    if (follow.current && list.current) list.current.scrollTop = chat.current ? list.current.scrollHeight : 0;
  }, [chat.current]);
  useLayoutEffect(() => {
    const transcript = list.current;
    if (!transcript || !id) return;
    // Keep the last line in view as the keyboard or a multiline draft changes the reading area.
    const observer = new ResizeObserver(() => {
      if (follow.current) transcript.scrollTop = transcript.scrollHeight;
    });
    observer.observe(transcript);
    return () => observer.disconnect();
  }, [id]);
  function send(regenerate = false) {
    toLatest();
    void chat.send(regenerate);
  }

  const intro = !chat.current;
  const context = scope ? '当前存档' : '游戏首页';
  const introduction = { custom, inGame: !!scope, onPick(text: string) {
    chat.setInput(text);
    input.current?.focus();
  } };
  const latest = away && chat.current && <button className="fs-latest" aria-label="回到最新回复"
    title="回到最新回复" onClick={toLatest}><Icon name="down" />{desktop && '回到最新回复'}</button>;
  const composer = { input, chat, send, inGame: !!scope };
  const history = <button className="fs-open-history" aria-label="会话管理" aria-haspopup="dialog" title="会话管理"
    onClick={() => setHistoryOpen(true)}><Icon name="history" /><span>会话管理</span></button>;
  const api = <button type="button" className="assistant-api-open" aria-haspopup="dialog"
    onClick={() => setApiOpen(true)}><Icon name="settings" />API 设置</button>;
  const character = <button type="button" className="fs-switch" aria-label="切换助手" title="切换助手或编辑形象"
    aria-haspopup="dialog" onClick={() => setPicking(profile)}>
    <b>{chat.name}</b><Icon name="down" />
    {!desktop && <span>{context} · 独立会话</span>}
  </button>;
  const heading = desktop ? <>
    {character}
    <div className="fs-location">{context}<i />独立会话</div>
    {intro ? history : latest}{api}
  </> : <>
    {history}
    {character}
    {!intro && <button className="fs-quick-new" disabled={!chat.ready} aria-label="新建会话" onClick={() => chat.select('')}>
      <Icon name="plus" />
    </button>}
    {api}
  </>;

  return <><Dialog title="智能助手" seal={custom ? '伴' : '浮'} className={'assistant-dialog ' + (desktop ? 'fs-desktop' : 'fs-phone') + (intro ? ' fs-welcome' : '')}
    mobileVariant="sheet" sheetFull fitVisualViewport headerAction={heading} closeLabel="关闭智能助手" onClose={onClose}>
    <FeedbackComposer value={{ present: chat.presentFeedback, busy: chat.busy || !!chat.input }}>
      {faultNotice}
    </FeedbackComposer>
    <div className={intro ? 'fs-spread assistant-intro' : 'fs-spread'}>
      {desktop && (intro ? <Portrait custom={custom} /> : <Conversations chat={chat} />)}
      <section className="fs-page">
        {chat.clearError && <p role="alert">未能清除本地记录，可以从历史会话中再次选择清除。</p>}
        {chat.memoryOnly && <p role="alert">会话存储不可用，部分更改可能无法在刷新后保留。</p>}
        <div className="fs-reading">
          <div className="assistant-transcript" ref={list} role="region" aria-label="对话记录" tabIndex={0} onScroll={event => {
            const node = event.currentTarget;
            follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 50;
            setAway(!follow.current);
          }}>
            {!chat.ready ? <p className="fs-loading" role="status"><Emblem />正在读取会话…</p>
              : intro ? desktop ? <DesktopIntroduction {...introduction} /> : <PhoneIntroduction {...introduction} />
              : chat.current?.turns.map(turn => <Exchange key={turn.id} turn={turn} phone={!desktop} custom={custom} />)}
          </div>
        </div>
        {desktop ? <DesktopComposer {...composer} /> : <PhoneComposer {...composer} latest={latest} />}
      </section>
    </div>
  </Dialog>
  {historyOpen && <Dialog className="fs-history-dialog" title="会话管理" eyebrow={context + ' · 独立会话'} seal="叙"
    closeLabel="关闭会话管理" mobileVariant="sheet" onClose={() => setHistoryOpen(false)}>
    <Conversations chat={chat} dismiss={() => setHistoryOpen(false)} />
  </Dialog>}
  {picking && <CharacterPicker profile={picking} running={chat.busy} onClose={() => setPicking(undefined)}
    onChange={next => {
      if (custom || next.active) chat.stop();
      return commit(picking, next);
    }} />}
  {apiOpen && <AssistantApiSettings custom={!!custom} timeoutSeconds={settings.runtime.timeoutSeconds}
    onClose={() => { setApiOpen(false); chat.refreshModel(); }} />}
  </>;
}
