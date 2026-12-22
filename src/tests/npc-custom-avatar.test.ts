import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { SaveRepository } from '../services/storage/saveRepository';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { prepareAvatarBytes } from '../services/images/avatarImage';
import { parseImages } from '../services/images/library';
import { targetFor } from '../services/images/model';
import { decode } from '../services/images/raster';
import { resolveSpeakerAvatar } from '../ui/game/StoryReadingView';
import { game, npc, story } from './fixtures/game';

const png =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAJUlEQVR4nGMwd/GHo40TwuAIlzjDINRAjCJk8cGoYRAG60iMBwCD3jCQMEj40QAAAABJRU5ErkJggg==';
const bytes = decode(png);

function storage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => m.set(k, v),
    removeItem: (k: string) => m.delete(k),
  };
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('sessionStorage', storage());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('NPC 自定义头像', () => {
  it('本地上传标记 source=upload，支持停用恢复与备份往返', async () => {
    const repo = await SaveRepository.open();
    try {
      const s = game('save-npc-avatar');
      s.openingTimePending = undefined;
      s.openingInitializationPending = undefined;
      s.turnNumber = 1;
      s.revision = 1;
      s.npc['npc-a'] = { ...npc(), id: 'npc-a', name: '沈宁' };
      s.journal = [
        {
          turnId: 'turn-1',
          revision: 1,
          relatedActorRefs: [{ kind: 'npc', id: 'npc-a' }],
          scene: { worldClock: s.worldClock, locationId: 'chongqing' },
          story: { ...story, turnKind: 'opening' },
        },
      ];
      await repo.importBackup({ state: s }, (await repo.compareBackup({ state: s })).confirmation);
      const { instance } = await repo.loadGame(s.saveId);
      const scope = { saveId: s.saveId, createdAt: s.createdAt, instance };
      const target = targetFor(s, 'npc', 'npc-a')!;

      await repo.images.save(scope, target, 'avatar', bytes, undefined, undefined, 'upload');
      let loaded = await repo.images.read(s.saveId);
      expect(loaded.library.pictures).toHaveLength(1);
      expect(loaded.library.pictures[0]).toMatchObject({
        slot: 'avatar',
        current: true,
        source: 'upload',
      });

      const firstId = loaded.library.pictures[0].id;
      await repo.images.edit(scope, firstId, 'clear');
      loaded = await repo.images.read(s.saveId);
      expect(loaded.library.pictures).toHaveLength(1);
      expect(loaded.library.pictures[0].current).toBe(false);

      await repo.images.edit(scope, firstId, 'use');
      loaded = await repo.images.read(s.saveId);
      expect(loaded.library.pictures[0].current).toBe(true);

      const exported = await repo.exportBackup([s.saveId]);
      const parsed = await parseBackup(await serializeBackup(exported, 'heijinwangchao'));
      const entry = parsed.entries[0];
      expect(entry.ok).toBe(true);
      if (entry.ok) {
        expect(entry.images?.pictures[0].source).toBe('upload');
        expect(parseImages(entry.images, s).pictures[0].source).toBe('upload');
      }
    } finally {
      repo.close();
    }
  });

  it('prepareAvatarBytes 拒绝非法格式并保留合法小图', async () => {
    await expect(prepareAvatarBytes(new Uint8Array())).rejects.toThrow('16 MiB');
    await expect(prepareAvatarBytes(new TextEncoder().encode('<svg/>'))).rejects.toThrow('PNG');
    expect(await prepareAvatarBytes(bytes)).toEqual(bytes);
  });

  it('resolveSpeakerAvatar 按姓名、别名与在场唯一性安全解析对话头像', () => {
    const npcs = [
      { id: 'npc-1', name: '沈宁', aliases: ['阿宁'], onScene: true },
      { id: 'npc-2', name: '陈默', aliases: ['阿默'], onScene: false },
      { id: 'npc-3', name: '陈默', aliases: [], onScene: true },
      { id: 'npc-4', name: '路人甲', aliases: ['甲'], onScene: false },
      { id: 'npc-5', name: '路人乙', aliases: ['甲'], onScene: false },
    ];
    expect(resolveSpeakerAvatar('林舟', true, 'hero', npcs)).toEqual({ kind: 'player', id: 'hero' });
    expect(resolveSpeakerAvatar('沈宁', false, 'hero', npcs)).toEqual({ kind: 'npc', id: 'npc-1' });
    expect(resolveSpeakerAvatar('阿宁', false, 'hero', npcs)).toEqual({ kind: 'npc', id: 'npc-1' });
    expect(resolveSpeakerAvatar('陈默', false, 'hero', npcs)).toEqual({ kind: 'npc', id: 'npc-3' });
    expect(resolveSpeakerAvatar('甲', false, 'hero', npcs)).toBeUndefined();
    expect(resolveSpeakerAvatar('陌生人', false, 'hero', npcs)).toBeUndefined();
  });
});
