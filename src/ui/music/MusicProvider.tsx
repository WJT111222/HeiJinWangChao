import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { MusicPlayer } from '../../services/music/player';
import { musicScene } from '../../services/music/catalog';

const MusicContext = createContext<MusicPlayer | undefined>(undefined);

export function MusicProvider({ save, children }: { save?: Parameters<typeof musicScene>[0]; children: ReactNode }) {
  const [player] = useState(() => new MusicPlayer());
  const { id, official, label } = musicScene(save);
  useEffect(() => {
    player.start();
    return () => player.stop();
  }, [player]);
  useEffect(() => player.setScene({ id, official, label }), [id, official, label, player]);
  return <MusicContext.Provider value={player}>{children}</MusicContext.Provider>;
}

export function useMusicPlayer() {
  const player = useContext(MusicContext);
  if (!player) throw new Error('背景音乐设置需要全局播放器');
  return player;
}

export function useMusicSnapshot(player: MusicPlayer) {
  return useSyncExternalStore(player.subscribe, player.snapshotOf, player.snapshotOf);
}
