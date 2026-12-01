import { describe, expect, it } from 'vitest';
import { officialCityIds } from '../domain/openingCity';
import { musicScene, officialMusic } from '../services/music/catalog';
import { addTrack, localTracks, musicDatabaseName, removeTrack, renameTrack, trackAudio } from '../services/music/library';
import { request } from '../services/storage/idb';
import { defaultMusic } from '../services/music/preferences';

describe('城市配乐', () => {
  it('首页、八座官方城市及自定义城市使用开局身份配乐', () => {
    expect(officialMusic.map(track => track.id).sort()).toEqual(['home', 'custom', ...officialCityIds].sort());
    expect(officialMusic.every(track => track.source?.startsWith('https://freemusicarchive.org/music/'))).toBe(true);
    expect(musicScene()).toEqual({ id: 'home', official: 'home', label: '首页' });
    for (const id of officialCityIds) expect(musicScene({ openingCityId: id }).official).toBe(id);
    expect(musicScene({ openingCityId: 'cn-440300', openingCityProfile: { name: '深圳', region: '广东' } }))
      .toEqual({ id: 'cn-440300', official: 'custom', label: '深圳' });
    expect(musicScene({ openingCityId: null }).official).toBe('custom');
    expect(defaultMusic()).toMatchObject({ mode: 'city', order: 'single', volume: 0.25 });
  });

  it('曲目及 Blob 保存在独立库，重命名保留音频，删除同步回收音频', async () => {
    await request(indexedDB.deleteDatabase(musicDatabaseName));
    const contents = new Uint8Array([42, 12, 9, 6]);
    try {
      await addTrack(new File([contents], '码头.wav', { type: 'audio/wav' }));
      const [saved] = await localTracks();
      expect(saved).toMatchObject({ title: '码头', filename: '码头.wav' });
      expect(Object.keys(saved)).toEqual(['id', 'filename', 'title', 'added']);
      await renameTrack(saved, '江面');
      expect(await localTracks()).toEqual([{ ...saved, title: '江面' }]);
      expect(new Uint8Array(await (await trackAudio(saved.id))!.arrayBuffer())).toEqual(contents);
      await removeTrack(saved.id);
      expect(await trackAudio(saved.id)).toBeUndefined();
      expect(await localTracks()).toEqual([]);
    } finally { await request(indexedDB.deleteDatabase(musicDatabaseName)); }
  });
});
