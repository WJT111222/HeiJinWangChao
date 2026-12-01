import { musicScene, officialMusic, type MusicScene } from './catalog';
import { localTracks, trackAudio, type LocalTrack } from './library';
import { MusicOwnership } from './ownership';
import { defaultMusic, musicKey, musicLibraryKey, readMusicPreferences, type MusicPreferences } from './preferences';

type PlayingAudio = {
  id: string; node: HTMLAudioElement; objectUrl?: string;
  source?: MediaElementAudioSourceNode; gain?: GainNode;
};

const fadeTime = 450;
export interface MusicSnapshot {
  preferences: MusicPreferences;
  scene: MusicScene;
  library: LocalTrack[];
  id?: string;
  preview?: string;
  playing: boolean;
  time: number;
  duration: number;
  notice?: string;
  libraryError?: string;
  owned: boolean;
}

export class MusicPlayer {
  private listeners = new Set<() => void>();
  private snapshot: MusicSnapshot = {
    preferences: defaultMusic(), scene: musicScene(), library: [], playing: false, time: 0, duration: 0, owned: false,
  };
  private foreground?: PlayingAudio;
  private fading?: PlayingAudio;
  private candidate?: PlayingAudio;
  private pending?: string;
  private context?: AudioContext;
  private animation?: number;
  private fadeFinish?: number;
  private sequence = 0;
  private running = false;
  private interacted = false;
  private paused = false;
  private manual?: string;
  private ownership?: MusicOwnership;
  private libraryRevision = 0;

  snapshotOf = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private update(patch: Partial<MusicSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  start() {
    this.running = true;
    this.update({ preferences: readMusicPreferences() });
    this.ownership = new MusicOwnership(owned => {
      this.update({ owned });
      if (owned) this.reconcile();
      else this.suspend();
    });
    this.ownership.start();
    this.ownership.setEnabled(this.snapshot.preferences.enabled);
    window.addEventListener('storage', this.onStorage);
    window.addEventListener('pointerup', this.firstInteraction, true);
    window.addEventListener('keydown', this.firstInteraction, true);
    const preferences = this.snapshot.preferences;
    if (preferences.mode === 'library' || preferences.track.startsWith('local-') ||
        Object.values(preferences.bindings).some(id => id.startsWith('local-'))) void this.refreshLibrary();
  }

  stop() {
    this.running = false;
    this.ownership?.stop();
    this.ownership = undefined;
    window.removeEventListener('storage', this.onStorage);
    window.removeEventListener('pointerup', this.firstInteraction, true);
    window.removeEventListener('keydown', this.firstInteraction, true);
    this.suspend();
    this.disposeAudio(this.foreground);
    this.foreground = undefined;
    if (this.context) void this.context.close().catch(() => undefined);
    this.context = undefined;
    this.interacted = false;
    this.update({ id: undefined, preview: undefined, time: 0, duration: 0, playing: false });
  }

  private onStorage = (event: StorageEvent) => {
    if (event.key === musicKey || event.key === null) this.setPreferences(readMusicPreferences());
    if (event.key === musicLibraryKey || event.key === null) void this.refreshLibrary();
  };

  setScene(scene: MusicScene) {
    if (scene.id === this.snapshot.scene.id && scene.label === this.snapshot.scene.label) return;
    this.manual = undefined;
    this.update({ scene, preview: undefined });
    this.ownership?.setEnabled(this.snapshot.preferences.enabled);
    this.reconcile();
  }

  change(patch: Partial<MusicPreferences>) {
    const settings = { ...readMusicPreferences(this.snapshot.preferences), ...patch };
    this.setPreferences(settings);
    try { localStorage.setItem(musicKey, JSON.stringify(settings)); }
    catch { this.update({ notice: '音乐偏好仅在当前页面生效。' }); }
  }

  private setPreferences(preferences: MusicPreferences) {
    const previous = this.snapshot.preferences;
    const newSource = previous.mode !== preferences.mode || previous.track !== preferences.track ||
      previous.playlist !== preferences.playlist;
    if (newSource) this.manual = undefined;
    this.update({ preferences, ...(newSource || !preferences.enabled ? { preview: undefined } : {}) });
    this.ownership?.setEnabled(preferences.enabled || Boolean(this.snapshot.preview));
    if (this.foreground) {
      this.foreground.node.loop = preferences.order === 'single' && !this.snapshot.preview;
      this.adjust(this.foreground, preferences.volume);
    }
    this.reconcile();
  }

  async refreshLibrary(notify = false) {
    const revision = ++this.libraryRevision;
    try {
      const library = await localTracks();
      if (!this.running || this.libraryRevision !== revision) return;
      const preview = this.snapshot.preview;
      this.update({ library, libraryError: undefined,
        ...(preview?.startsWith('local-') && !library.some(track => track.id === preview) ? { preview: undefined } : {}) });
      this.reconcile();
      if (notify) {
        try { localStorage.setItem(musicLibraryKey, crypto.randomUUID()); } catch { /* Library is independently persisted. */ }
      }
    } catch {
      if (this.running && revision === this.libraryRevision) this.update({ libraryError: '暂时无法读取本机音乐库。' });
    }
  }

  queue() {
    const { preferences, library } = this.snapshot;
    if (preferences.mode !== 'library') return [
      ...officialMusic.filter(track => track.url).map(track => track.id),
      ...library.map(track => track.id),
    ];
    const active = preferences.playlists.find(list => list.id === preferences.playlist);
    const ids = library.map(track => track.id);
    return active ? active.tracks.filter(id => ids.includes(id)) : ids;
  }

  target() {
    const { preview, preferences, scene, library } = this.snapshot;
    const exists = (id: string | undefined) => id && (officialMusic.some(track => track.id === id) || library.some(track => track.id === id));
    if (preview) return preview;
    if (preferences.mode === 'fixed') return exists(preferences.track) ? preferences.track : scene.official;
    if (preferences.mode === 'library') {
      const queue = this.queue();
      return queue.includes(preferences.track) ? preferences.track : queue[0];
    }
    const configured = preferences.bindings[scene.id] ?? preferences.bindings[scene.official];
    if (exists(this.manual)) return this.manual;
    return exists(configured) ? configured : scene.official;
  }

  step(delta: number) {
    const ids: string[] = this.queue();
    if (!ids.length) return;
    const current = this.snapshot.id ?? this.target();
    const idx = ids.indexOf(current ?? '');
    const next = this.snapshot.preferences.order === 'shuffle' && ids.length > 1
      ? ids.filter(id => id !== current)[Math.floor(Math.random() * (ids.length - (idx < 0 ? 0 : 1)))]
      : ids[(idx < 0 ? (delta < 0 ? ids.length - 1 : 0) : (idx + delta + ids.length) % ids.length)];
    this.engage();
    this.update({ preview: undefined });
    this.paused = false;
    if (this.snapshot.preferences.mode === 'city') {
      this.manual = next;
      this.reconcile();
    } else if (next === this.snapshot.preferences.track && next === this.snapshot.id) {
      this.seek(0);
      this.reconcile();
    } else this.change({ track: next });
  }

  play() {
    this.engage();
    this.paused = false;
    if (!this.snapshot.preferences.enabled && !this.snapshot.preview) this.change({ enabled: true });
    this.reconcile();
  }

  pause() {
    this.paused = true;
    this.suspend();
  }

  audition(id: string) {
    this.engage();
    this.paused = false;
    this.update({ preview: id });
    this.ownership?.setEnabled(true);
    this.reconcile();
  }

  stopAudition() {
    if (!this.snapshot.preview) return;
    this.update({ preview: undefined });
    this.ownership?.setEnabled(this.snapshot.preferences.enabled);
    this.reconcile();
  }

  seek(time: number) {
    const node = this.foreground?.node;
    if (!node || !Number.isFinite(node.duration)) return;
    const position = Math.max(0, Math.min(node.duration, time));
    node.currentTime = position;
    this.update({ time: position });
  }

  private firstInteraction = () => {
    if (!this.interacted && (this.snapshot.preferences.enabled || this.snapshot.preview)) {
      this.engage();
      this.reconcile();
    }
  };

  private engage() {
    this.interacted = true;
    try {
      this.context ??= typeof AudioContext === 'function' ? new AudioContext() : undefined;
      if (this.context?.state !== 'running') void this.context?.resume().catch(() => undefined);
    } catch { /* HTMLAudioElement remains available if the gain graph cannot start. */ }
  }

  private suspend() {
    ++this.sequence;
    this.pending = undefined;
    this.disposeAudio(this.candidate);
    this.candidate = undefined;
    this.clearFade();
    this.foreground?.node.pause();
    this.update({ playing: false });
  }

  private reconcile() {
    if (!this.running || !this.interacted || this.paused || !this.snapshot.owned ||
        (!this.snapshot.preferences.enabled && !this.snapshot.preview)) return;
    const id = this.target();
    if (!id) {
      this.suspend();
      this.disposeAudio(this.foreground);
      this.foreground = undefined;
      this.update({ id: undefined, time: 0, duration: 0, notice: '当前列表没有可播放的音乐。' });
      return;
    }
    if (this.pending === id) return;
    this.pending = id;
    if (this.candidate?.id !== id) {
      this.disposeAudio(this.candidate);
      this.candidate = undefined;
    }
    void this.load(id, ++this.sequence);
  }

  private async load(id: string, sequence: number) {
    const valid = () => this.running && sequence === this.sequence;
    let target = this.foreground?.id === id ? this.foreground : this.candidate;
    try {
      if (!target) {
        const track = officialMusic.find(item => item.id === id);
        let url = track?.url, objectUrl: string | undefined;
        if (!track) {
          const blob = await trackAudio(id);
          if (!valid()) return;
          if (blob) url = objectUrl = URL.createObjectURL(blob);
        }
        if (!url) {
          // A partial development build can be missing a bundled official asset.
          this.suspend();
          this.disposeAudio(this.foreground);
          this.foreground = undefined;
          this.update({ id: undefined, time: 0, duration: 0, notice: '这首曲目当前不可播放。' });
          return;
        }
        target = this.createAudio(id, url, objectUrl);
        this.candidate = target;
        this.adjust(target, 0);
      }
      if (target.node.paused) await target.node.play();
      if (!valid()) return;
      const previous = this.foreground;
      this.foreground = target;
      this.candidate = undefined;
      target.node.loop = this.snapshot.preferences.order === 'single' && !this.snapshot.preview;
      if (previous !== target) this.crossfade(previous, target);
      else this.adjust(target, this.snapshot.preferences.volume);
      this.update({ id, playing: !target.node.paused, time: target.node.currentTime,
        duration: Number.isFinite(target.node.duration) ? target.node.duration : 0, notice: undefined });
    } catch (error) {
      if (!valid()) return;
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        // Safari can require another gesture after an asynchronous Blob read. Keep that
        // media element so the next Play action can call play() within the gesture.
        this.clearFade();
        this.foreground?.node.pause();
        this.update({ playing: false, notice: '浏览器等待播放授权，点击「播放」即可。' });
      } else {
        if (target !== this.foreground) this.disposeAudio(target);
        this.candidate = undefined;
        this.update({ notice: '音乐暂时无法播放，请重试或选择另一首。' });
      }
    } finally {
      if (valid()) this.pending = undefined;
    }
  }

  private createAudio(id: string, url: string, objectUrl: string | undefined): PlayingAudio {
    const node = new Audio();
    const track: PlayingAudio = { id, node, objectUrl };
    if (this.context) {
      try {
        const gain = this.context.createGain(), source = this.context.createMediaElementSource(node);
        source.connect(gain).connect(this.context.destination);
        track.gain = gain;
        track.source = source;
      } catch { /* Use media-element volume when Web Audio is unavailable. */ }
    }
    node.preload = 'none';
    node.hidden = true;
    node.src = url;
    document.body.append(node);
    const observe = () => {
      if (this.foreground === track) this.update({ playing: !node.paused && !node.ended,
        time: node.currentTime, duration: Number.isFinite(node.duration) ? node.duration : 0 });
    };
    node.onplay = node.onpause = node.ontimeupdate = node.ondurationchange = node.onseeked = observe;
    node.onended = () => {
      if (this.foreground !== track) return;
      observe();
      if (this.snapshot.preview) this.stopAudition();
      else if (this.snapshot.preferences.order !== 'single') this.step(1);
    };
    node.onerror = () => {
      if (this.foreground === track) this.update({ playing: false, notice: '播放中断，请重试或选择另一首。' });
    };
    return track;
  }

  private adjust(track: PlayingAudio, volume: number, delay = 0) {
    if (track.gain && this.context) {
      const gain = track.gain.gain, now = this.context.currentTime;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(gain.value, now);
      if (delay) gain.linearRampToValueAtTime(volume, now + delay / 1000);
      else gain.setValueAtTime(volume, now);
    } else {
      try { track.node.volume = volume; } catch { /* Hardware volume only on some devices. */ }
    }
  }

  private crossfade(previous: PlayingAudio | undefined, current: PlayingAudio) {
    this.clearFade();
    this.fading = previous;
    if (!previous || previous.node.paused) {
      this.adjust(current, this.snapshot.preferences.volume, fadeTime);
      this.clearFade();
      return;
    }
    if (current.gain && previous.gain) {
      this.adjust(current, this.snapshot.preferences.volume, fadeTime);
      this.adjust(previous, 0, fadeTime);
    } else {
      const started = performance.now(), previousVolume = previous.node.volume;
      const frame = (now: number) => {
        const part = Math.min((now - started) / fadeTime, 1);
        this.adjust(current, this.snapshot.preferences.volume * part);
        this.adjust(previous, previousVolume * (1 - part));
        if (part < 1) this.animation = requestAnimationFrame(frame);
      };
      this.animation = requestAnimationFrame(frame);
    }
    this.fadeFinish = window.setTimeout(() => this.clearFade(), fadeTime + 40);
  }

  private clearFade() {
    window.clearTimeout(this.fadeFinish);
    if (this.animation !== undefined) cancelAnimationFrame(this.animation);
    this.animation = undefined;
    this.disposeAudio(this.fading);
    this.fading = undefined;
  }

  private disposeAudio(track?: PlayingAudio) {
    if (!track) return;
    track.node.onplay = track.node.onpause = track.node.ontimeupdate = track.node.ondurationchange = track.node.onseeked = null;
    track.node.onended = track.node.onerror = null;
    track.node.pause();
    track.node.removeAttribute('src');
    track.node.load();
    track.node.remove();
    track.source?.disconnect();
    track.gain?.disconnect();
    if (track.objectUrl) URL.revokeObjectURL(track.objectUrl);
  }
}
