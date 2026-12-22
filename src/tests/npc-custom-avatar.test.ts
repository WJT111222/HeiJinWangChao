import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { z } from 'zod';
import { IdSchema } from '../domain/common';
import { SaveRepository } from '../services/storage/saveRepository';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { prepareAvatarBytes } from '../services/images/avatarImage';
import { parseImages } from '../services/images/library';
import { slotSchema, targetFor, targetSchema } from '../services/images/model';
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
  it('本地上传标记 source=upload，支持停用恢复，且对新旧客户端保持备份双向兼容', async () => {
    const repo = await SaveRepository.open();
    const targetRepo = await SaveRepository.open('fresh-compat', new IDBFactory());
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

      // Exported backup omits source from strict Picture metadata and stores uploadedAvatarIds on the save entry.
      const exported = await repo.exportBackup([s.saveId]);
      expect(exported[0].images?.pictures[0].source).toBeUndefined();
      expect(exported[0].uploadedAvatarIds).toEqual([firstId]);

      // Self-compare stays 'same' (no false imageDifference).
      const selfComparison = await repo.compareBackup(exported[0]);
      expect(selfComparison.kind).toBe('same');

      const jsonText = await serializeBackup(exported, 'heijinwangchao');
      const rawJson = JSON.parse(jsonText) as {
        checksum?: string;
        saves: Array<{ images?: { pictures: Array<Record<string, unknown>> }; uploadedAvatarIds?: unknown }>;
      };

      // Simulate old main client's strict metaSchema (without `source`) and sha256 checksum verification.
      const oldMetaSchema = z.strictObject({
        id: IdSchema,
        target: targetSchema,
        slot: slotSchema,
        created: z.string().max(80),
        bytes: z.number().int().positive(),
        mime: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
        current: z.boolean(),
        album: z.string().max(256).optional(),
      });
      const oldPortableSchema = z.strictObject({
        saveId: IdSchema,
        createdAt: z.string(),
        pictures: z.array(oldMetaSchema),
        anchors: z.array(z.strictObject({ target: targetSchema, text: z.string().max(4000) })),
        files: z.array(z.strictObject({ id: IdSchema, data: z.string() })),
      });
      expect(rawJson.saves[0].images?.pictures[0]).not.toHaveProperty('source');
      expect(() => oldPortableSchema.parse(rawJson.saves[0].images)).not.toThrow();
      if (rawJson.checksum) {
        const expectedDigest =
          'sha256:' + createHash('sha256').update(JSON.stringify(rawJson.saves)).digest('hex');
        expect(rawJson.checksum).toBe(expectedDigest);
      }

      // New client restores source='upload' via uploadedAvatarIds when parsing and importing into a fresh repo.
      const parsed = await parseBackup(jsonText, undefined);
      const entry = parsed.entries[0];
      expect(entry.ok).toBe(true);
      if (entry.ok) {
        expect(entry.uploadedAvatarIds).toEqual([firstId]);
        expect(entry.images?.pictures[0].source).toBe('upload');
        expect(parseImages(entry.images, s).pictures[0].source).toBe('upload');
        const cmp = await targetRepo.compareBackup(entry);
        expect(cmp.kind).toBe('new');
        await targetRepo.importBackup(entry, cmp.confirmation);
        const importedImages = await targetRepo.images.read(s.saveId);
        expect(importedImages.library.pictures[0].source).toBe('upload');
      }

      // Legacy backup (no source, no uploadedAvatarIds) imports cleanly with source=undefined.
      const legacySaves = [{ ...rawJson.saves[0] }];
      delete legacySaves[0].uploadedAvatarIds;
      const legacyJson = JSON.stringify({ ...rawJson, checksum: undefined, saves: legacySaves });
      const parsedLegacy = await parseBackup(legacyJson);
      expect(parsedLegacy.entries[0].ok).toBe(true);
      if (parsedLegacy.entries[0].ok) {
        expect(parsedLegacy.entries[0].images?.pictures[0].source).toBeUndefined();
      }

      // Malformed uploadedAvatarIds degrades gracefully without blocking save/image import.
      const badMetaSaves = [{ ...rawJson.saves[0], uploadedAvatarIds: 'invalid' }];
      const parsedBadMeta = await parseBackup(
        JSON.stringify({ ...rawJson, checksum: undefined, saves: badMetaSaves }),
      );
      expect(parsedBadMeta.entries[0].ok).toBe(true);
      if (parsedBadMeta.entries[0].ok) {
        expect(parsedBadMeta.entries[0].images?.pictures[0].source).toBeUndefined();
      }
    } finally {
      repo.close();
      targetRepo.close();
    }
  });

  it('prepareAvatarBytes 拒绝非法格式并保留合法小图', async () => {
    await expect(prepareAvatarBytes(new Uint8Array())).rejects.toThrow('16 MiB');
    await expect(prepareAvatarBytes(new TextEncoder().encode('<svg/>'))).rejects.toThrow('PNG');
    expect(await prepareAvatarBytes(bytes)).toEqual(bytes);
  });

  it('resolveSpeakerAvatar 不依赖当前在场状态，按回合身份与唯一性安全解析历史对白头像', () => {
    const npcs = [
      { id: 'npc-1', name: '沈宁', aliases: ['阿宁'] },
      { id: 'npc-2', name: '陈默', aliases: ['阿默'] },
      { id: 'npc-3', name: '陈默', aliases: [] },
      { id: 'npc-4', name: '张新', aliases: [], formerNames: ['张旧'] },
      { id: 'npc-5', name: '张旧', aliases: [] },
    ];
    // Protagonist matches player directly
    expect(resolveSpeakerAvatar('林舟', true, 'hero', npcs)).toEqual({ kind: 'player', id: 'hero' });
    // Unique turn identity disambiguates duplicate names without relying on onScene
    expect(
      resolveSpeakerAvatar('陈默', false, 'hero', npcs, { turnNpcIds: new Set(['npc-2']) }),
    ).toEqual({ kind: 'npc', id: 'npc-2' });
    // Both duplicate-named NPCs in the same turn -> ambiguous -> falls back to default text avatar
    expect(
      resolveSpeakerAvatar('陈默', false, 'hero', npcs, { turnNpcIds: new Set(['npc-2', 'npc-3']) }),
    ).toBeUndefined();
    // Renamed NPC in turnNpcIds does NOT steal a newer NPC who now holds the old name
    expect(
      resolveSpeakerAvatar('张旧', false, 'hero', npcs, { turnNpcIds: new Set(['npc-4']) }),
    ).toBeUndefined();
    // Global fallback without turnNpcIds rejects duplicate names, formerNames collisions, and retired names
    expect(resolveSpeakerAvatar('陈默', false, 'hero', npcs)).toBeUndefined();
    expect(resolveSpeakerAvatar('张旧', false, 'hero', npcs)).toBeUndefined();
    expect(
      resolveSpeakerAvatar('沈宁', false, 'hero', npcs, { formerNames: new Set(['沈宁']) }),
    ).toBeUndefined();
    expect(resolveSpeakerAvatar('阿宁', false, 'hero', npcs)).toEqual({ kind: 'npc', id: 'npc-1' });
    expect(resolveSpeakerAvatar('陌生人', false, 'hero', npcs)).toBeUndefined();
  });
});
