import { musicScene, officialMusic, type MusicScene } from './catalog';
import { localTracks, trackAudio, type LocalTrack } from './library';
import { MusicOwnership } from './ownership';
import { defaultMusic, musicKey, musicLibraryKey, readMusicPreferences, type MusicPreferences } from './preferences';

type PlayingAudio = {
  id: string; node: HTMLAudioElement; objectUrl?: string;
  source?: MediaElementAudioSourceNode; gain?: GainNode;
  animation?: number;
  ramp?: { start: number; end: number; from: number; to: number };
};

const fadeTime = 450;
const firstFadeTime = 3000;
const muteFadeTime = 220;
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
  private muteTimer?: number;
  private fadeFinish?: number;
  private sequence = 0;
  private running = false;
  private interacted = false;
  private needsGesture = false;
  private firstPlayback = true;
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
      else {
        this.suspend();
        if (!this.snapshot.preferences.enabled && !this.snapshot.preview) this.syncOwnership();
      }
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
    this.needsGesture = false;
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
    this.syncOwnership();
    this.reconcile();
  }

  setEnabled(enabled: boolean) {
    if (enabled) this.engage();
    this.change({ enabled });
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
    const turningOff = previous.enabled && !preferences.enabled;
    if (newSource) this.manual = undefined;
    this.update({ preferences, ...(newSource || turningOff ? { preview: undefined } : {}) });
    if (turningOff) {
      this.fadeOutAndPause();
      return;
    }
    const unmuting = preferences.enabled && !previous.enabled;
    const interruptingMute = unmuting && this.cancelMute();
    if (unmuting) this.paused = false;
    const track = this.foreground;
    if (track) {
      track.node.loop = preferences.order === 'single' && !this.snapshot.preview;
      if (interruptingMute && track.id === this.target()) {
        this.adjust(track, preferences.volume, fadeTime);
      } else if (preferences.volume !== previous.volume && (preferences.enabled || this.snapshot.preview)) {
        this.adjust(track, preferences.volume, Math.max(0, (track.ramp?.end ?? 0) - this.audioTime(track)));
      }
    }
    this.syncOwnership();
    this.reconcile();
  }

  private syncOwnership() {
    this.ownership?.setEnabled(this.snapshot.preferences.enabled || Boolean(this.snapshot.preview) || this.muteTimer !== undefined);
  }

  private fadeOutAndPause() {
    this.cancelLoad();
    const track = this.foreground;
    if (!track || track.node.paused || !this.snapshot.owned) {
      this.suspend();
      this.syncOwnership();
      return;
    }
    this.adjust(track, 0, muteFadeTime);
    if (this.fading) this.adjust(this.fading, 0, muteFadeTime);
    // Hold the existing playback lease until the last audible track has paused.
    this.muteTimer = window.setTimeout(() => {
      this.suspend();
      this.syncOwnership();
    }, muteFadeTime);
  }

  private cancelMute() {
    if (this.muteTimer === undefined) return false;
    window.clearTimeout(this.muteTimer);
    this.muteTimer = undefined;
    return true;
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
    this.syncOwnership();
  }

  audition(id: string) {
    this.engage();
    this.paused = false;
    const interruptingMute = this.cancelMute();
    this.update({ preview: id });
    if (interruptingMute && this.foreground?.id === id) this.adjust(this.foreground, this.snapshot.preferences.volume, fadeTime);
    this.syncOwnership();
    this.reconcile();
  }

  stopAudition() {
    if (!this.snapshot.preview) return;
    this.update({ preview: undefined });
    this.syncOwnership();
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
    this.needsGesture = false;
    try {
      this.context ??= typeof AudioContext === 'function' ? new AudioContext() : undefined;
      if (this.context?.state !== 'running') void this.context?.resume().catch(() => undefined);
    } catch { /* HTMLAudioElement remains available if the gain graph cannot start. */ }
  }

  private cancelLoad() {
    ++this.sequence;
    this.pending = undefined;
    this.disposeAudio(this.candidate);
    this.candidate = undefined;
  }

  private suspend() {
    this.cancelLoad();
    this.cancelMute();
    this.clearFade();
    if (this.foreground) {
      this.adjust(this.foreground, 0);
      this.foreground.node.pause();
    }
    this.update({ playing: false });
  }

  private reconcile() {
    if (!this.running || !this.interacted || this.needsGesture || this.paused || !this.snapshot.owned ||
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
    if (!this.pending && this.foreground?.id === id && !this.foreground.node.paused && !this.foreground.node.ended) {
      this.foreground.node.loop = this.snapshot.preferences.order === 'single' && !this.snapshot.preview;
      return;
    }
    // A new overlapping switch only needs the foreground and its replacement.
    // Retire the older outgoing source before starting another media pipeline.
    this.clearFade();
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
      const resuming = target.node.paused;
      if (resuming) await target.node.play();
      if (!valid()) return;
      const previous = this.foreground;
      this.foreground = target;
      this.candidate = undefined;
      target.node.loop = this.snapshot.preferences.order === 'single' && !this.snapshot.preview;
      const startFade = this.firstPlayback ? firstFadeTime : fadeTime;
      this.firstPlayback = false;
      if (previous !== target) this.crossfade(previous, target, startFade);
      else if (resuming) this.adjust(target, this.snapshot.preferences.volume, startFade);
      this.update({ id, playing: !target.node.paused, time: target.node.currentTime,
        duration: Number.isFinite(target.node.duration) ? target.node.duration : 0, notice: undefined });
    } catch (error) {
      if (!valid()) return;
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        // Asset or settings updates can reconcile while the player is awaiting a gesture.
        // Keep the element ready for the next explicit playback action.
        this.needsGesture = true;
        this.clearFade();
        if (this.foreground) {
          this.adjust(this.foreground, 0);
          this.foreground.node.pause();
        }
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
      if (!this.snapshot.preferences.enabled && !this.snapshot.preview) return;
      if (this.snapshot.preview) this.stopAudition();
      else if (this.snapshot.preferences.enabled && this.snapshot.preferences.order !== 'single') this.step(1);
    };
    node.onerror = () => {
      if (this.foreground === track) this.update({ playing: false, notice: '播放中断，请重试或选择另一首。' });
    };
    return track;
  }

  private audioTime(track: PlayingAudio) {
    return track.gain && this.context ? this.context.currentTime * 1000 : performance.now();
  }

  private rampLevel(track: PlayingAudio, now: number) {
    const ramp = track.ramp;
    if (!ramp) return track.gain?.gain.value ?? track.node.volume;
    const progress = ramp.end > ramp.start ? Math.min(1, Math.max(0, (now - ramp.start) / (ramp.end - ramp.start))) : 1;
    return ramp.from + (ramp.to - ramp.from) * progress;
  }

  private adjust(track: PlayingAudio, volume: number, delay = 0) {
    const start = this.audioTime(track);
    const from = this.rampLevel(track, start);
    track.ramp = { start, end: start + delay, from, to: volume };
    if (track.gain) {
      const parameter = track.gain.gain;
      parameter.cancelScheduledValues(start / 1000);
      parameter.setValueAtTime(delay ? from : volume, start / 1000);
      if (delay) parameter.linearRampToValueAtTime(volume, (start + delay) / 1000);
      return;
    }
    if (track.animation !== undefined) cancelAnimationFrame(track.animation);
    const frame = () => {
      const now = this.audioTime(track);
      try { track.node.volume = this.rampLevel(track, now); } catch { /* Hardware volume only on some devices. */ }
      track.animation = now < start + delay ? requestAnimationFrame(frame) : undefined;
    };
    frame();
  }

  private crossfade(previous: PlayingAudio | undefined, current: PlayingAudio, fadeIn: number) {
    this.clearFade();
    this.adjust(current, this.snapshot.preferences.volume, fadeIn);
    if (!previous || previous.node.paused) {
      this.disposeAudio(previous);
      return;
    }
    this.fading = previous;
    this.adjust(previous, 0, fadeTime);
    this.fadeFinish = window.setTimeout(() => this.clearFade(), fadeTime + 40);
  }

  private clearFade() {
    window.clearTimeout(this.fadeFinish);
    this.disposeAudio(this.fading);
    this.fading = undefined;
  }

  private disposeAudio(track?: PlayingAudio) {
    if (!track) return;
    if (track.animation !== undefined) cancelAnimationFrame(track.animation);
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
