import { useState } from 'react';
import { Dialog } from './Dialog';
import type { ListRemoval } from '../domain/listRemoval';
import type { ListRemovalControls, useListRemoval } from './game/useListRemoval';
import './list-removal.css';

const labels = { item: '物品', contact: '联系人', npc: '人物', location: '地点' };
const confirmations = {
  item: '将删除该物品及其全部持有数量。',
  contact: '将删除联系方式、私聊会话及未送达私聊消息，人物档案会保留。',
  npc: '将删除人物档案、联系方式与私聊，历史原文和记忆文字会保留。撤回到删除前的回合可恢复。',
  location: '将删除此地点并整理相关地点引用。撤回到删除前的回合可恢复。',
};

export function ListRemovalButton({ controls, kind, id, name, protection, label }: ListRemoval & {
  controls: ListRemovalControls; name: string; protection?: string; label?: string;
}) {
  const reason = protection ?? controls.blocked;
  const [showReason, setShowReason] = useState(false);
  return <button type="button" className="list-removal-button"
    aria-label={label ?? `删除${labels[kind]}：${name}`}
    aria-disabled={reason ? true : undefined} aria-description={reason} title={reason}
    onBlur={() => setShowReason(false)}
    onClick={event => {
      event.stopPropagation();
      if (reason) setShowReason(visible => !visible);
      else controls.request({ kind, id, name }, event.currentTarget);
    }}>
    {label ?? <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7" />
    </svg>}
    {reason && showReason && <span className="list-removal-reason" aria-hidden="true">{reason}</span>}
  </button>;
}

export function ListRemovalDialog({ removal }: { removal: ReturnType<typeof useListRemoval> }) {
  const { selection, pending, error, cancel, confirm } = removal;
  if (!selection) return null;
  const { target, opener, basis } = selection;
  const location = target.kind === 'location' ? basis.state.locations[target.id] : undefined;
  const children = location ? Object.values(basis.state.locations).filter(place => place.parentId === location.id) : [];
  return <Dialog paperPalette tone="paper" title={`删除「${target.name}」？`} small feedback="warn" seal="删" mobileVariant="confirm"
    closeDisabled={pending} onClose={cancel} returnFocus={() => opener.isConnected ? opener : null}>
    <p>{confirmations[target.kind]}</p>
    {!!children.length && <>
      <p>{location?.parentId ? `以下直接下级将移至「${basis.state.locations[location.parentId].name}」：`
        : '以下直接下级将成为顶层地点：'}</p>
      <ul aria-label="受影响的下级地点">{children.map(place => <li key={place.id}>{place.name}</li>)}</ul>
    </>}
    {error && <p role="alert">{error}</p>}
    <div className="feedback-actions">
      <button type="button" disabled={pending} onClick={cancel}>取消</button>
      <button type="button" className="feedback-danger" disabled={pending || Boolean(error || removal.controls.blocked)}
        onClick={() => void confirm()}>{pending ? '正在删除…' : '确认删除'}</button>
    </div>
  </Dialog>;
}
