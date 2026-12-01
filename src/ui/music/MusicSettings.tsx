import { useEffect, useState } from 'react';
import { musicLicense, officialMusic } from '../../services/music/catalog';
import { addTrack, canReadTrack, removeTrack, renameTrack, type LocalTrack } from '../../services/music/library';
import type { MusicMode, MusicOrder } from '../../services/music/preferences';
import { useMusicPlayer, useMusicSnapshot } from './MusicProvider';
import './music-settings.css';

const catalog = officialMusic.filter(track => track.id !== 'home');
const timeText = (value: number) => `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, '0')}`;

export function MusicSettings() {
  const player = useMusicPlayer();
  const state = useMusicSnapshot(player);
  const { preferences, library, scene } = state;
  const selectedId = state.playing ? state.id ?? player.target() : player.target() ?? state.id;
  const official = officialMusic.find(track => track.id === selectedId);
  const current = official ?? library.find(track => track.id === selectedId);
  const duration = state.id === selectedId ? state.duration : 0;
  const position = duration ? state.time : 0;
  const playlist = preferences.playlists.find(item => item.id === preferences.playlist);
  const [playlistName, setPlaylistName] = useState('');
  const [importing, setImporting] = useState(false);
  const [status, setStatus] = useState('');
  const options = [...officialMusic, ...library];
  const cityOptions = [...catalog.map(track => ({ id: track.id as string, label: track.city })), ...(scene.official === 'custom' && scene.id !== 'custom' ? [scene] : [])];
  const queue = player.queue();

  useEffect(() => {
    void player.refreshLibrary();
    return () => player.stopAudition();
  }, [player]);

  async function importFiles(files: File[]) {
    if (!files.length) return;
    setImporting(true);
    let imported = 0, unreadable = 0, storageError = 0;
    for (const file of files) {
      try {
        if (!await canReadTrack(file)) { ++unreadable; continue; }
        await addTrack(file);
        ++imported;
      } catch { ++storageError; }
    }
    await player.refreshLibrary(true);
    setStatus([`已导入 ${imported} 首`, unreadable ? `${unreadable} 个文件无法解码` : '',
      storageError ? `${storageError} 个文件未能保存` : ''].filter(Boolean).join('，') + '。');
    setImporting(false);
  }

  async function updateTrack(track: LocalTrack, title?: string) {
    try {
      if (title === undefined) {
        await removeTrack(track.id);
        const { preferences: latest } = player.snapshotOf();
        player.change({
          bindings: Object.fromEntries(Object.entries(latest.bindings).filter(([, id]) => id !== track.id)),
          playlists: latest.playlists.map(list => ({ ...list, tracks: list.tracks.filter(id => id !== track.id) })),
          ...(latest.track === track.id && { track: 'home' }),
        });
      } else {
        await renameTrack(track, title);
      }
      await player.refreshLibrary(true);
      setStatus(title === undefined ? '已从本机音乐库删除。' : '曲名已保存。');
    } catch { setStatus('暂时无法保存到本机音乐库。'); }
  }

  function editPlaylist(action: 'new' | 'rename') {
    const title = playlistName.trim();
    if (!title) return;
    if (action === 'new') {
      const next = { id: crypto.randomUUID(), title, tracks: [] };
      player.change({ playlists: [...preferences.playlists, next], playlist: next.id });
    } else if (playlist) player.change({ playlists: preferences.playlists.map(item => item.id === playlist.id ? { ...item, title } : item) });
    setPlaylistName('');
  }

  function toggleInPlaylist(id: string, checked: boolean) {
    if (!playlist) return;
    const tracks = checked ? [...playlist.tracks, id] : playlist.tracks.filter(track => track !== id);
    player.change({ playlists: preferences.playlists.map(item => item.id === playlist.id ? { ...item, tracks } : item) });
  }

  return (
    <div className="music-console">
      <section className="music-player" aria-label="背景音乐播放器">
        <div className="music-now">
          <div>
            <span className="music-label">{state.preview ? '试听中' : preferences.mode === 'city' ? scene.label + ' · 背景音乐' : preferences.mode === 'fixed' ? '指定曲目' : '个人音乐库'}</span>
            <h4 data-testid="music-now-playing">{current?.title ?? '暂无曲目'}</h4>
            {official && <p>{official.artist}</p>}
          </div>
          <label className="toggle"><input type="checkbox" checked={preferences.enabled}
            onChange={event => player.change({ enabled: event.target.checked })}/>背景音乐</label>
        </div>
        <div className="music-progress">
          <span>{timeText(position)}</span>
          <input type="range" min={0} max={duration || 1} step={0.05} value={position} disabled={!duration}
            aria-label="播放进度" onInput={event => player.seek(Number(event.currentTarget.value))}/>
          <span>{timeText(duration)}</span>
        </div>
        <div className="music-controls">
          <button type="button" disabled={!queue.length} onClick={() => player.step(-1)}>上一首</button>
          <button type="button" className="music-primary" disabled={!selectedId}
            onClick={() => state.playing ? player.pause() : player.play()}>{state.playing ? '暂停' : '播放'}</button>
          <button type="button" disabled={!queue.length} onClick={() => player.step(1)}>下一首</button>
          {state.preview && <button type="button" onClick={() => player.stopAudition()}>结束试听</button>}
        </div>
        <div className="music-volume"><span>背景音量</span><input type="range" aria-label="背景音量" min={0} max={100} value={Math.round(preferences.volume * 100)}
          onInput={event => player.change({ volume: Number(event.currentTarget.value) / 100 })}/><output>{Math.round(preferences.volume * 100)}%</output></div>
        {state.notice && <p role="status">{state.notice}</p>}
        {!state.owned && preferences.enabled && !state.notice && <p className="muted">仅在一个标签页播放。可切回播放中的页面或关闭该页面。</p>}
      </section>

      <section className="music-section" aria-labelledby="music-mode-title">
        <h4 id="music-mode-title">播放方式</h4>
        <div className="music-settings-grid">
          <label>播放模式<select value={preferences.mode} onChange={event => player.change({ mode: event.target.value as MusicMode })}>
            <option value="city">自动跟随城市</option><option value="fixed">指定曲目</option><option value="library">个人音乐库</option>
          </select></label>
          <label>播放顺序<select value={preferences.order} onChange={event => player.change({ order: event.target.value as MusicOrder })}>
            <option value="single">单曲循环</option><option value="list">列表循环</option><option value="shuffle">随机播放</option>
          </select></label>
          {preferences.mode === 'fixed' && <label>指定曲目<select value={preferences.track} onChange={event => player.change({ track: event.target.value })}>
            {options.map(track => <option key={track.id} value={track.id}>{track.title}</option>)}
          </select></label>}
          {preferences.mode === 'library' && <label>当前列表<select value={preferences.playlist} onChange={event => player.change({ playlist: event.target.value })}>
            <option value="">所有本地曲目</option>
            {preferences.playlists.map(list => <option key={list.id} value={list.id}>{list.title}</option>)}
          </select></label>}
        </div>
        {preferences.mode === 'city' && <p className="muted">在首页和创角使用主题曲，进入存档后跟随开局城市。</p>}
      </section>

      <section className="music-section" aria-labelledby="music-catalog-title">
        <h4 id="music-catalog-title">官方曲目</h4>
        <ul className="music-track-list">{officialMusic.map(track => <li key={track.id}>
          <div><small>{track.city}</small><strong>{track.title}</strong><span>{track.artist}</span></div>
          <div className="music-actions">
            {track.source && <a href={track.source} target="_blank" rel="noreferrer">FMA 来源</a>}
            {track.url ? <button type="button" aria-label={'试听 ' + track.title} onClick={() => player.audition(track.id)}>试听</button> : <span className="muted">音频待导入</span>}
          </div>
        </li>)}</ul>
        <p className="muted">官方曲目许可 <a href={musicLicense} target="_blank" rel="noreferrer">CC BY 4.0</a></p>
      </section>

      <section className="music-section" aria-labelledby="music-library-title">
        <h4 id="music-library-title">个人音乐库</h4>
        <p className="muted">音乐文件与歌单保存在本机浏览器。</p>
        <label className="music-upload">导入音乐<input type="file" multiple accept="audio/*,.mp3,.ogg,.opus,.m4a,.aac,.wav,.flac,.weba" disabled={importing}
          onChange={event => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ''; void importFiles(files); }}/></label>
        {(importing || status || state.libraryError) && <p role="status">{importing ? '正在导入音乐…' : state.libraryError ?? status}</p>}
        {!library.length && <p className="muted">还没有本地曲目。</p>}
        <ul className="music-track-list">{library.map(track => <LibraryTrack key={track.id} track={track}
          audition={() => player.audition(track.id)} save={title => void updateTrack(track, title)} remove={() => void updateTrack(track)}
          playlist={playlist?.title} inPlaylist={playlist?.tracks.includes(track.id)} changeMembership={checked => toggleInPlaylist(track.id, checked)}/>)}</ul>
        <div className="music-playlists">
          <label>编辑歌单<select value={preferences.playlist} onChange={event => player.change({ playlist: event.target.value })}>
            <option value="">所有本地曲目</option>
            {preferences.playlists.map(list => <option key={list.id} value={list.id}>{list.title}</option>)}
          </select></label>
          <label>歌单名称<input value={playlistName} onChange={event => setPlaylistName(event.target.value)}/></label>
          <div className="music-controls">
            <button type="button" disabled={!playlistName.trim()} onClick={() => editPlaylist('new')}>新建歌单</button>
            {playlist && <><button type="button" disabled={!playlistName.trim()} onClick={() => editPlaylist('rename')}>重命名歌单</button>
              <button type="button" onClick={() => player.change({ playlist: '', playlists: preferences.playlists.filter(list => list.id !== playlist.id) })}>删除歌单</button></>}
          </div>
        </div>
      </section>

      <section className="music-section" aria-labelledby="music-cities-title">
        <h4 id="music-cities-title">城市配乐</h4>
        <p className="muted">选择「自动跟随城市」时生效。自定义城市可共用一首配乐，也可为当前城市单独绑定。</p>
        <div className="music-settings-grid">{cityOptions.map(city => <label key={city.id}>{city.label}配乐
          <select value={preferences.bindings[city.id] ?? ''} onChange={event => {
            const bindings = { ...preferences.bindings };
            if (event.target.value) bindings[city.id] = event.target.value;
            else delete bindings[city.id];
            player.change({ bindings });
          }}>
            <option value="">{city.id === scene.id && city.id !== scene.official ? '跟随自定义城市配乐' : '默认官方曲目'}</option>
            {options.map(track => <option key={track.id} value={track.id}>{track.title}</option>)}
          </select>
        </label>)}</div>
      </section>
    </div>
  );
}

function LibraryTrack({ track, audition, save, remove, playlist, inPlaylist, changeMembership }: {
  track: LocalTrack; audition: () => void; save: (title: string) => void; remove: () => void;
  playlist?: string; inPlaylist?: boolean; changeMembership: (checked: boolean) => void;
}) {
  const [name, setName] = useState<string>();
  return <li>
    <div>{name === undefined ? <strong>{track.title}</strong> :
      <label>新曲名<input value={name} onChange={event => setName(event.target.value)}/></label>}
      {playlist && <label className="music-member"><input type="checkbox" checked={inPlaylist ?? false}
        onChange={event => changeMembership(event.target.checked)}/>加入「{playlist}」</label>}</div>
    <div className="music-actions">
      {name === undefined ? <>
        <button type="button" aria-label={'试听 ' + track.title} onClick={audition}>试听</button>
        <button type="button" onClick={() => setName(track.title)}>重命名</button>
        <button type="button" onClick={remove}>删除</button>
      </> : <>
        <button type="button" disabled={!name.trim()} onClick={() => { save(name); setName(undefined); }}>保存曲名</button>
        <button type="button" onClick={() => setName(undefined)}>取消</button>
      </>}
    </div>
  </li>;
}
