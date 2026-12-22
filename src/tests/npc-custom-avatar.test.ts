import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { z } from 'zod';
import { IdSchema } from '../domain/common';
import { SaveRepository } from '../services/storage/saveRepository';
import { parseBackup, readBackupFile, serializeBackup } from '../services/storage/backup';
import { prepareAvatarBytes } from '../services/images/avatarImage';
import { normalizeBackupImages, parseImages } from '../services/images/library';
import type { Job } from '../services/images/library';
import { slotSchema, targetFor, targetSchema } from '../services/images/model';
import { decode } from '../services/images/raster';
import { resolveSpeakerAvatar } from '../ui/game/StoryReadingView';
import { game, npc, story } from './fixtures/game';

const png =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAJUlEQVR4nGMwd/GHo40TwuAIlzjDINRAjCJk8cGoYRAG60iMBwCD3jCQMEj40QAAAABJRU5ErkJggg==';
const bytes = decode(png);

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

describe('NPC 自定义头像与图片备份兼容', () => {
  it('完整保留混合来源图片（AI生成、手动上传、旧版未知来源），支持直接导出对象导入、文件序列化导入、自身比较、覆盖恢复及旧客户端双向兼容', async () => {
    const primaryFactory = new IDBFactory();
    const directFactory = new IDBFactory();
    const fileFactory = new IDBFactory();
    const legacyFactory = new IDBFactory();
    const repo = await SaveRepository.open('primary-compat', primaryFactory);
    const directRepo = await SaveRepository.open('direct-compat', directFactory);
    const fileRepo = await SaveRepository.open('file-compat', fileFactory);
    const legacyRepo = await SaveRepository.open('legacy-compat', legacyFactory);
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
      const npcTarget = targetFor(s, 'npc', 'npc-a')!;
      const playerTarget = targetFor(s, 'player', s.protagonist.id)!;
      const storyTarget = targetFor(s, 'story', 'turn-1')!;
      const placeTarget = targetFor(s, 'place', 'chongqing')!;

      // 1. Upload NPC custom avatar (source = 'upload'), test clear & use
      await repo.images.save(scope, npcTarget, 'avatar', bytes, undefined, undefined, 'upload');
      let loaded = await repo.images.read(s.saveId);
      const npcAvatarId = loaded.library.pictures[0].id;
      expect(loaded.library.pictures[0]).toMatchObject({ slot: 'avatar', current: true, source: 'upload' });
      await repo.images.edit(scope, npcAvatarId, 'clear');
      expect((await repo.images.read(s.saveId)).library.pictures[0].current).toBe(false);
      await repo.images.edit(scope, npcAvatarId, 'use');
      expect((await repo.images.read(s.saveId)).library.pictures[0].current).toBe(true);

      // 2. Upload non-NPC manual image (player bust, source = 'upload') and person anchor
      await repo.images.anchor(scope, playerTarget, '黑色风衣');
      await repo.images.save(scope, playerTarget, 'bust', bytes, undefined, undefined, 'upload');

      // 3. Save AI-generated story illustration via Job lifecycle (source = 'generated') + album
      const aiJob: Job = {
        id: 'job-story-1',
        saveId: s.saveId,
        target: storyTarget,
        slot: 'illustration',
        phase: '等待',
        message: '',
        time: 100,
        automatic: false,
        scope,
      };
      expect(await repo.images.enqueue(aiJob)).toBe(true);
      await repo.images.phase(aiJob, '图片保存');
      await repo.images.save(scope, storyTarget, 'illustration', bytes, undefined, aiJob);

      // 4. Save legacy unknown-source image (place location, source omitted / undefined)
      await repo.images.save(scope, placeTarget, 'location', bytes);

      loaded = await repo.images.read(s.saveId);
      expect(loaded.library.pictures).toHaveLength(4);
      const [, playerBust, aiStory, legacyPlace] = loaded.library.pictures;
      await repo.images.edit(scope, aiStory.id, 'album', '山城夜雨');
      expect(playerBust.source).toBe('upload');
      expect(aiStory.source).toBe('generated');
      expect(legacyPlace.source).toBeUndefined();
      expect(Object.hasOwn(legacyPlace, 'source')).toBe(false);

      const expectedSources = {
        [npcAvatarId]: 'upload',
        [playerBust.id]: 'upload',
        [aiStory.id]: 'generated',
      } as const;

      const assertMixedCollection = (pictures: typeof loaded.library.pictures) => {
        expect(pictures).toHaveLength(4);
        const byId = new Map(pictures.map((p) => [p.id, p]));
        expect(byId.get(npcAvatarId)?.source).toBe('upload');
        expect(byId.get(npcAvatarId)?.current).toBe(true);
        expect(byId.get(playerBust.id)?.source).toBe('upload');
        expect(byId.get(aiStory.id)?.source).toBe('generated');
        expect(byId.get(aiStory.id)?.album).toBe('山城夜雨');
        const legacy = byId.get(legacyPlace.id)!;
        expect(legacy.source).toBeUndefined();
        expect(Object.hasOwn(legacy, 'source')).toBe(false);
      };

      // Exported object strips `source` from every strict Picture and records known sources in `imageSources`.
      const [exported] = await repo.exportBackup([s.saveId]);
      expect(exported.images?.pictures.every((p) => !Object.hasOwn(p, 'source'))).toBe(true);
      expect(() => oldPortableSchema.parse(exported.images)).not.toThrow();
      expect(exported.imageSources).toEqual(expectedSources);

      // Unmodified save self-comparison returns 'same' (zero false imageDifference).
      const selfComparison = await repo.compareBackup(exported);
      expect(selfComparison.kind).toBe('same');

      // Direct exported object import into a fresh repository succeeds (unified compareBackup & importBackup normalization).
      const directNewCmp = await directRepo.compareBackup(exported);
      expect(directNewCmp.kind).toBe('new');
      await directRepo.importBackup(exported, directNewCmp.confirmation);
      assertMixedCollection((await directRepo.images.read(s.saveId)).library.pictures);
      expect((await directRepo.compareBackup(exported)).kind).toBe('same');

      // Tampering with imageSources after compareBackup invalidates the confirmation token.
      const tamperedCmp = await directRepo.compareBackup(exported);
      await expect(
        directRepo.importBackup(
          { ...exported, imageSources: { [npcAvatarId]: 'generated' } },
          tamperedCmp.confirmation,
          { overwrite: true },
        ),
      ).rejects.toMatchObject({ code: 'IMPORT_CONFIRMATION_INVALID' });

      // Modifying local images triggers `differences.images = true`, and direct object overwrite import restores everything.
      const { instance: liveInstance } = await repo.loadGame(s.saveId);
      const liveScope = { saveId: s.saveId, createdAt: s.createdAt, instance: liveInstance };
      await repo.images.edit(liveScope, playerBust.id, 'delete');
      await repo.images.edit(liveScope, npcAvatarId, 'clear');
      const diffCmp = await repo.compareBackup(exported);
      expect(diffCmp.kind).toBe('overwrite');
      if (diffCmp.kind === 'overwrite') {
        expect(diffCmp.differences).toEqual({ state: false, draft: false, images: true });
      }
      await expect(repo.importBackup(exported, diffCmp.confirmation)).rejects.toMatchObject({
        code: 'SAVE_EXISTS',
      });
      await repo.importBackup(exported, (await repo.compareBackup(exported)).confirmation, {
        overwrite: true,
      });
      assertMixedCollection((await repo.images.read(s.saveId)).library.pictures);
      expect((await repo.compareBackup(exported)).kind).toBe('same');

      // File serialization: compatible with old client's strict metaSchema + sha256 checksum.
      const jsonText = await serializeBackup([exported], 'heijinwangchao');
      const rawJson = JSON.parse(jsonText) as {
        checksum?: string;
        saves: Array<{ images?: { pictures: Array<Record<string, unknown>> }; imageSources?: unknown }>;
      };
      expect(rawJson.saves[0].images?.pictures.every((p) => !Object.hasOwn(p, 'source'))).toBe(true);
      expect(rawJson.saves[0].imageSources).toEqual(expectedSources);
      expect(() => oldPortableSchema.parse(rawJson.saves[0].images)).not.toThrow();
      if (rawJson.checksum) {
        const expectedDigest =
          'sha256:' + createHash('sha256').update(JSON.stringify(rawJson.saves)).digest('hex');
        expect(rawJson.checksum).toBe(expectedDigest);
      }

      // File deserialization via readBackupFile: self-compare 'same', new import, overwrite import, and reopen (refresh) recovery.
      const parsedFromFile = await readBackupFile(new Blob([jsonText], { type: 'application/json' }));
      expect(parsedFromFile.checksum).toBe('valid');
      const fileEntry = parsedFromFile.entries[0];
      expect(fileEntry.ok).toBe(true);
      if (!fileEntry.ok) throw new Error(fileEntry.code);
      expect(fileEntry.imageSources).toEqual(expectedSources);
      assertMixedCollection(fileEntry.images!.pictures);
      assertMixedCollection(parseImages(fileEntry.images, s).pictures);
      assertMixedCollection(normalizeBackupImages(fileEntry, s)!.pictures);
      expect((await repo.compareBackup(fileEntry)).kind).toBe('same');

      const fileNewCmp = await fileRepo.compareBackup(fileEntry);
      expect(fileNewCmp.kind).toBe('new');
      await fileRepo.importBackup(fileEntry, fileNewCmp.confirmation);
      assertMixedCollection((await fileRepo.images.read(s.saveId)).library.pictures);

      // Mutate fileRepo locally, overwrite-import from fileEntry, then close & reopen DB to simulate browser reload.
      const { instance: fileInstance } = await fileRepo.loadGame(s.saveId);
      await fileRepo.images.edit(
        { saveId: s.saveId, createdAt: s.createdAt, instance: fileInstance },
        aiStory.id,
        'delete',
      );
      const fileOverwriteCmp = await fileRepo.compareBackup(fileEntry);
      expect(fileOverwriteCmp.kind).toBe('overwrite');
      await fileRepo.importBackup(fileEntry, fileOverwriteCmp.confirmation, { overwrite: true });
      fileRepo.close();

      const reopenedFileRepo = await SaveRepository.open('file-compat', fileFactory);
      try {
        const afterReload = await reopenedFileRepo.images.read(s.saveId);
        assertMixedCollection(afterReload.library.pictures);
        expect(afterReload.library.anchors[0]?.text).toBe('黑色风衣');
        expect((await reopenedFileRepo.compareBackup(fileEntry)).kind).toBe('same');
      } finally {
        reopenedFileRepo.close();
      }

      // Old client backup (no `source` on pictures, no `imageSources`) imports losslessly with `source === undefined`.
      const legacySave = { ...rawJson.saves[0] };
      delete legacySave.imageSources;
      const parsedLegacy = await parseBackup(
        JSON.stringify({ ...rawJson, checksum: undefined, saves: [legacySave] }),
      );
      const legacyEntry = parsedLegacy.entries[0];
      expect(legacyEntry.ok).toBe(true);
      if (!legacyEntry.ok) throw new Error(legacyEntry.code);
      expect(legacyEntry.imageSources).toBeUndefined();
      expect(legacyEntry.images?.pictures.every((p) => !Object.hasOwn(p, 'source'))).toBe(true);
      await legacyRepo.importBackup(legacyEntry, (await legacyRepo.compareBackup(legacyEntry)).confirmation);
      const legacyLoaded = await legacyRepo.images.read(s.saveId);
      expect(legacyLoaded.library.pictures).toHaveLength(4);
      expect(legacyLoaded.library.pictures.every((p) => !Object.hasOwn(p, 'source'))).toBe(true);
      const [reExportedLegacy] = await legacyRepo.exportBackup([s.saveId]);
      expect(reExportedLegacy.imageSources).toBeUndefined();
      expect((await legacyRepo.compareBackup(reExportedLegacy)).kind).toBe('same');

      // Malformed or partially invalid `imageSources` degrades gracefully without blocking import.
      const parsedBadString = await parseBackup(
        JSON.stringify({ ...rawJson, checksum: undefined, saves: [{ ...rawJson.saves[0], imageSources: 'bad' }] }),
      );
      expect(parsedBadString.entries[0].ok).toBe(true);
      if (parsedBadString.entries[0].ok) {
        expect(parsedBadString.entries[0].images?.pictures.every((p) => !Object.hasOwn(p, 'source'))).toBe(true);
      }
      const parsedPartial = await parseBackup(
        JSON.stringify({
          ...rawJson,
          checksum: undefined,
          saves: [
            {
              ...rawJson.saves[0],
              imageSources: { [npcAvatarId]: 'upload', [aiStory.id]: 'invalid-kind', unknownId: 'generated' },
            },
          ],
        }),
      );
      expect(parsedPartial.entries[0].ok).toBe(true);
      if (parsedPartial.entries[0].ok) {
        const pics = parsedPartial.entries[0].images!.pictures;
        expect(pics.find((p) => p.id === npcAvatarId)?.source).toBe('upload');
        expect(pics.find((p) => p.id === aiStory.id)?.source).toBeUndefined();
      }
    } finally {
      repo.close();
      directRepo.close();
      fileRepo.close();
      legacyRepo.close();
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
