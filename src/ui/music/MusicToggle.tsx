import { useSyncExternalStore } from 'react';
import { useMusicPlayer } from './MusicProvider';
import './music-toggle.css';

export function MusicToggle() {
  const player = useMusicPlayer();
  const enabled = useSyncExternalStore(player.subscribe, () => player.snapshotOf().preferences.enabled);

  return <button type="button" className="music-quick-button" aria-label="背景音乐" aria-pressed={enabled}
    title={enabled ? '关闭背景音乐' : '开启背景音乐'} onClick={() => player.setEnabled(!enabled)}>
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 9h4l5-4v14l-5-4h-4z"/>
      {enabled ? <path d="M16 9a4.25 4.25 0 0 1 0 6m2.8-8.4a7.4 7.4 0 0 1 0 10.8"/> : <path d="m16 10 4 4m0-4-4 4"/>}
    </svg>
  </button>;
}

export function MusicHeaderActions({ onSettings }: { onSettings: () => void }) {
  return <div className="music-header-actions">
    <button type="button" className="music-quick-button" aria-label="设置快捷入口" title="打开设置" onClick={onSettings}>
      <span aria-hidden="true">设</span>
    </button>
    <MusicToggle/>
  </div>;
}
