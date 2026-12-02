export const musicKey = 'heijin.background-music.preferences.v1';
export const musicLibraryKey = 'heijin.background-music.library.v1';

export type MusicMode = 'city' | 'fixed' | 'library';
export type MusicOrder = 'single' | 'list' | 'shuffle';
export interface Playlist { id: string; title: string; tracks: string[] }
export interface MusicPreferences {
  enabled: boolean;
  volume: number;
  mode: MusicMode;
  order: MusicOrder;
  track: string;
  playlist: string;
  bindings: Record<string, string>;
  playlists: Playlist[];
}
export const defaultMusic = (): MusicPreferences => ({
  enabled: true, volume: 0.25, mode: 'city', order: 'single',
  track: 'home', playlist: '', bindings: {}, playlists: [],
});
export function readMusicPreferences(fallback = defaultMusic()): MusicPreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(musicKey) ?? 'null') as Partial<MusicPreferences> | null;
    if (!saved) return fallback;
    return { ...fallback, ...saved, bindings: saved.bindings ?? fallback.bindings,
      playlists: Array.isArray(saved.playlists) ? saved.playlists : fallback.playlists,
      volume: Number.isFinite(saved.volume) ? Math.max(0, Math.min(1, saved.volume!)) : fallback.volume };
  } catch { return fallback; }
}
