import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTalentId, talentFieldLimits, type CustomTalent } from '../domain/protagonist/customTalent';
import { talentDefinitions } from '../domain/protagonist/talents';
import { request, transaction } from '../services/storage/idb';
import {
  exportTalentJson, maxCustomTalents, maxTalentFileBytes, parseTalentJson, readTalentFile,
  talentDatabaseName, talentLibrary, TalentLibraryError,
} from '../services/storage/talentLibrary';

function sample(): CustomTalent {
  return {
    id: createTalentId(), name: '见微', coreDomain: '观察与谈判', mechanismName: '线索比对',
    introduction: '留意对方反复停顿的地方。\n\nTry a different angle.\n🪶', mechanism: '把新线索与旧记录交叉验证。',
    longTermImpact: '养成交叉验证的习惯。', boundary: '只依据已接触的信息。末尾留空  ',
  };
}

beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); });
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('自定义天赋文件', () => {
  it('单份文件的版本、命名空间和七项原文往返，解析本身不创建或写入本机库', async () => {
    const talent = sample();
    const text = exportTalentJson(talent);
    expect(JSON.parse(text)).toEqual({ format: 'heijin-custom-talent', version: 1, talent });
    expect(parseTalentJson(text)).toEqual(talent);
    expect(await readTalentFile(new File(['\uFEFF', text], '见微.json'))).toEqual(talent);
    expect(await indexedDB.databases()).toEqual([]);
  });

  it('各字段写满且转义后仍可导回', async () => {
    const talent = sample();
    for (const key of Object.keys(talentFieldLimits) as (keyof typeof talentFieldLimits)[])
      talent[key] = '\u0000'.repeat(talentFieldLimits[key] - 1) + '字';
    const file = new Blob([exportTalentJson(talent)]);
    expect(file.size).toBeLessThan(maxTalentFileBytes);
    expect(await readTalentFile(file)).toEqual(talent);
  });

  it('拒绝伪造官方标识、缺项、空白、超长、额外字段、未知格式和未知版本', async () => {
    const talent = sample();
    const envelope = JSON.parse(exportTalentJson(talent));
    for (const value of [
      { ...envelope, version: 2 }, { ...envelope, format: 'heijin-backup' }, { ...envelope, extra: true },
      ...[talentDefinitions[0], { ...talent, id: 'custom:abc' }, { ...talent, mechanism: undefined },
        { ...talent, boundary: '  \n' }, { ...talent, name: '文'.repeat(talentFieldLimits.name + 1) },
        { ...talent, concept: '构思不属于定义' }].map(talent => ({ ...envelope, talent })),
    ]) expect(() => parseTalentJson(JSON.stringify(value))).toThrow(TalentLibraryError);
    expect(() => parseTalentJson('{')).toThrow(TalentLibraryError);
    expect(() => exportTalentJson({ ...talent, name: '' })).toThrow(TalentLibraryError);
    await expect(readTalentFile(new Blob([Uint8Array.of(0xff)]))).rejects.toMatchObject({ code: 'invalid' });
    expect(await indexedDB.databases()).toEqual([]);
  });

  it('按 UTF-8 字节限制并在读取前拒绝大文件', async () => {
    const large = new File(['中'.repeat(Math.floor(maxTalentFileBytes / 3) + 1)], '大文件.json');
    const read = vi.spyOn(large, 'arrayBuffer');
    await expect(readTalentFile(large)).rejects.toThrow('64 KB');
    expect(read).not.toHaveBeenCalled();
    expect(() => parseTalentJson('中'.repeat(Math.floor(maxTalentFileBytes / 3) + 1))).toThrow('64 KB');
  });
});

describe('跨存档共用的本地天赋库', () => {
  it('八个官方模板都能复制。保存、编辑和删除副本不会改动官方目录或打开主存档', async () => {
    const snapshot = structuredClone(talentDefinitions);
    for (const original of talentDefinitions) {
      const copy = { ...original, id: createTalentId() };
      const edited = { ...copy, name: '我的' + original.name };
      expect(await talentLibrary.save(copy)).toBe('created');
      expect(await talentLibrary.save(edited, copy)).toBe('updated');
      expect(await talentLibrary.list()).toEqual([edited]);
      await talentLibrary.remove(edited);
    }
    expect(await talentLibrary.list()).toEqual([]);
    expect(talentDefinitions).toEqual(snapshot);
    expect(await indexedDB.databases()).toEqual([{ name: talentDatabaseName, version: 1 }]);
  });

  it('导入相同文件幂等，同 ID 不同内容不可覆盖，另存副本同时保留两份', async () => {
    const next = sample();
    const old = { ...next, mechanismName: '另一套机制' };
    const imported = parseTalentJson(exportTalentJson(next));
    await talentLibrary.save(old);
    expect(await talentLibrary.save(parseTalentJson(exportTalentJson(old)))).toBe('unchanged');
    await expect(talentLibrary.save(imported)).rejects.toMatchObject({ code: 'conflict' });
    const copy = { ...imported, id: createTalentId() };
    await expect(talentLibrary.save(copy, old)).rejects.toMatchObject({ code: 'invalid' });
    expect(await talentLibrary.save(copy)).toBe('created');
    expect(await talentLibrary.list()).toEqual(expect.arrayContaining([old, copy]));
  });

  it('两个读者同时编辑同一份时，只有一个提交。失败方不能用旧内容删除赢家或复活已删除的记录', async () => {
    await talentLibrary.save(sample());
    const [[left], [right]] = await Promise.all([talentLibrary.list(), talentLibrary.list()]);
    const updates = [{ ...left, name: '左' }, { ...right, boundary: '右' }];
    const outcomes = await Promise.allSettled([
      talentLibrary.save(updates[0], left), talentLibrary.save(updates[1], right),
    ]);
    expect(outcomes).toEqual(expect.arrayContaining([
      { status: 'fulfilled', value: 'updated' },
      { status: 'rejected', reason: expect.objectContaining({ code: 'conflict' }) },
    ]));
    const winner = updates[outcomes.findIndex(result => result.status === 'fulfilled')];
    await expect(talentLibrary.remove(left)).rejects.toMatchObject({ code: 'conflict' });
    expect(await talentLibrary.list()).toEqual([winner]);
    await talentLibrary.remove(winner);
    await expect(talentLibrary.save(right, winner)).rejects.toMatchObject({ code: 'conflict' });
    await expect(talentLibrary.remove(winner)).rejects.toMatchObject({ code: 'conflict' });
    expect(await talentLibrary.list()).toEqual([]);
  });

  it('并发新增仍受总量限制，满库可以编辑和删除', async () => {
    const first = sample();
    await talentLibrary.save(first);
    const db = await request(indexedDB.open(talentDatabaseName));
    try {
      await transaction(db, ['talents'], 'readwrite', async tx => {
        for (let i = 1; i < maxCustomTalents - 1; i++) tx.objectStore('talents').add(sample());
      });
    } finally { db.close(); }
    const added = await Promise.allSettled([talentLibrary.save(sample()), talentLibrary.save(sample())]);
    expect(added).toEqual(expect.arrayContaining([
      { status: 'fulfilled', value: 'created' },
      { status: 'rejected', reason: expect.objectContaining({ code: 'full' }) },
    ]));
    expect(await talentLibrary.list()).toHaveLength(maxCustomTalents);
    const updated = { ...first, name: '换名' };
    expect(await talentLibrary.save(updated, first)).toBe('updated');
    await talentLibrary.remove(updated);
    expect(await talentLibrary.save(sample())).toBe('created');
  });

  it('损坏记录原样保留并单独报告，其他定义可用，禁止导入时覆盖损坏的同 ID 记录', async () => {
    const good = sample(), broken = sample();
    await talentLibrary.save(good);
    const db = await request(indexedDB.open(talentDatabaseName));
    const raw = { id: broken.id, name: '未完成' };
    try {
      await transaction(db, ['talents'], 'readwrite', tx => request(tx.objectStore('talents').add(raw)));
      const report = vi.fn();
      expect(await talentLibrary.list(report)).toEqual([good]);
      expect(report).toHaveBeenCalledWith(1);
      await expect(talentLibrary.save(broken)).rejects.toMatchObject({ code: 'invalid' });
      expect(await request(db.transaction('talents').objectStore('talents').get(broken.id))).toEqual(raw);
    } finally { db.close(); }
  });

  it('提交后发出无正文的通知，重复导入和回滚不发通知，焦点刷新和取消订阅有效', async () => {
    const setItem = vi.fn();
    const view = Object.assign(new EventTarget(), { localStorage: { setItem } });
    vi.stubGlobal('window', view);
    const refresh = vi.fn();
    const stop = talentLibrary.subscribe(refresh);
    const talent = sample();
    await talentLibrary.save(talent);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledWith('heijin.talents.changed', expect.stringMatching(/^[0-9a-f-]{36}$/));
    await talentLibrary.save(talent);
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => { throw new DOMException('', 'QuotaExceededError'); });
    await expect(talentLibrary.save({ ...talent, name: '未提交' }, talent)).rejects.toMatchObject({ code: 'quota' });
    expect(await talentLibrary.list()).toEqual([talent]);
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    view.dispatchEvent(Object.assign(new Event('storage'), { key: 'heijin.talents.changed' }));
    view.dispatchEvent(new Event('focus'));
    expect(refresh).toHaveBeenCalledTimes(3);
    stop();
    await talentLibrary.remove(talent);
    view.dispatchEvent(new Event('focus'));
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('未来库版本和权限错误不会被当成空库或触发重建', async () => {
    const newer = await request(indexedDB.open(talentDatabaseName, 2));
    newer.close();
    await expect(talentLibrary.list()).rejects.toMatchObject({ code: 'version' });
    await expect(talentLibrary.save(sample())).rejects.toMatchObject({ code: 'version' });
    expect(await indexedDB.databases()).toEqual([{ name: talentDatabaseName, version: 2 }]);
    vi.stubGlobal('indexedDB', undefined);
    await expect(talentLibrary.list()).rejects.toMatchObject({ code: 'unavailable' });
  });
});
