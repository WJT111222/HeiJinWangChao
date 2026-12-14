import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { exportNativeText } from '../domain/worldbook/export';
import { importWorldbookValue } from '../domain/worldbook/importWorldbook';
import { defaultWorldbookPreferences } from '../domain/worldbook/preferences';
import { conservativeTokens } from '../domain/worldbook/triggerSupport';
import { AiClient } from '../services/ai/client';
import { completeCreation } from '../services/ai/creationCompletion';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { runStageRequest } from '../services/ai/runtime';
import { MAX_ENABLED_BOOKS, WorldbookLibrary } from '../services/storage/worldbookLibrary';
import { recentInjections } from '../services/worldbook/injection';
import { runImportJob } from '../services/worldbook/libraryJob';
import { talentPromptInput } from './fixtures/talentPrompt';
import { characterCardV2 } from './fixtures/worldbooks';

afterEach(() => vi.unstubAllGlobals());

async function openLibrary() {
  const opened = await WorldbookLibrary.open();
  if (!opened.ok) throw Error(opened.code);
  return opened.library;
}

async function importBook(value: unknown) {
  const result = await runImportJob({ id: 1, kind: 'import-install', text: JSON.stringify(value) });
  if (!result.ok) throw Error(JSON.stringify(result));
  return result;
}

it('逐本安装到 16 本，混用、替换和重启后仍以书籍 ID 区分普通书与主书', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const lib = await openLibrary();
  const installed: Array<{ bookId: string; versionId: string }> = [];
  try {
    for (let index = 1; index <= MAX_ENABLED_BOOKS; index++) {
      const { summary } = await importBook({ name: '同名使用手册', entries: [
        { uid: 3, comment: '同名条目', key: ['钟楼'], content: '唯一资料-' + index },
      ] });
      expect(summary.status).toBe('installed');
      installed.push(summary);
      expect(await lib.setEnabled(summary.bookId, true)).toEqual({ ok: true, enabled: true });
      if ([3, 5, 10, 16].includes(index)) {
        const shelf = await lib.shelf();
        if (!shelf.ok) throw Error(shelf.code);
        expect(shelf.selection.slots).toEqual([true, true]);
        expect(shelf.books).toHaveLength(index);
        expect(shelf.books.every(row => row.enabled && row.latest?.entryCount === 1)).toBe(true);
      }
    }
    expect(new Set(installed.map(item => item.bookId)).size).toBe(16);
    const [a, b, replacement] = installed;
    expect(await lib.setSlot(0, null, true)).toEqual({ ok: true });
    const revised = await lib.reviseBook(a.bookId, { purpose: 'main' }, { baseVersionId: a.versionId });
    expect(revised).toMatchObject({ ok: true, changed: true, book: { purpose: 'main' } });
    expect(await lib.worldview()).toMatchObject({ slots: [a.bookId, true] });
    expect(await lib.setSlot(1, b.bookId, true)).toEqual({ ok: true });
    const custom = await lib.worldview();
    expect(custom.slots).toEqual([a.bookId, b.bookId]);
    expect(custom.books.map(book => book.bookId).sort()).toEqual([a.bookId, b.bookId].sort());
    expect(await lib.setSlot(1, replacement.bookId, b.bookId)).toEqual({ ok: true });
    expect(await lib.setEnabled(b.bookId, true)).toEqual({ ok: true, enabled: true });
    expect(await lib.worldview()).toMatchObject({ slots: [a.bookId, replacement.bookId] });
    expect(await lib.setOfficial()).toEqual({ ok: true });
    expect(await lib.setEnabled(replacement.bookId, true)).toEqual({ ok: true, enabled: true });
    if (!revised.ok) throw Error(revised.code);
    expect(await lib.reviseBook(a.bookId, { purpose: 'ordinary' }, { baseVersionId: revised.release.versionId })).toMatchObject({ ok: true, changed: true });
    expect(await lib.setEnabled(a.bookId, true)).toEqual({ ok: true, enabled: true });
  } finally { lib.close(); }

  const reopened = await openLibrary();
  try {
    const restored = await reopened.worldview();
    expect(Object.values(restored.official)).toEqual([true, true]);
    expect(restored.books).toHaveLength(0);
    const shelf = await reopened.shelf();
    if (!shelf.ok) throw Error(shelf.code);
    expect(shelf.selection.slots).toEqual([true, true]);
    expect(shelf.books).toHaveLength(16);
    expect(shelf.books.filter(book => book.enabled)).toHaveLength(16);
    for (const [index, { bookId }] of installed.entries()) {
      const row = shelf.books.find(item => item.book.bookId === bookId)!;
      expect(await reopened.getRelease(bookId, row.book.latestVersionId)).toMatchObject({
        ok: true, release: { entries: [{ entryId: '3', keys: ['钟楼'], content: '唯一资料-' + (index + 1) }] },
      });
    }
  } finally { reopened.close(); }
});

it('格式样本逐项对照书数、条目数及原始内容，合集拒绝有明确原因', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const dictionary = { name: '清册', entries: { any: { uid: 17, key: ['港口'], content: '第一处记录' } } };
  const array = { name: '备查', entries: Array.from({ length: 320 }, (_, i) => ({
    uid: i < 2 ? 17 : i, key: ['街区-' + i], content: '数组资料-' + i,
  })) };
  const card = characterCardV2();
  const native = await importWorldbookValue({ name: '本地版本', entries: dictionary.entries });
  if (!native.ok) throw Error('native fixture');
  const outcomes = [];
  for (const value of [dictionary, array, card, JSON.parse(exportNativeText(native.release))]) outcomes.push(await importBook(value));
  expect(outcomes.map(result => result.summary.entryCount)).toEqual([1, 320, 3, 1]);
  expect(outcomes[1].notices).toContainEqual(expect.objectContaining({ code: 'duplicate_uid', entryRef: '1' }));
  expect(outcomes[2].notices).toContainEqual(expect.objectContaining({ code: 'card_content_skipped' }));
  expect((await importBook(JSON.parse(exportNativeText(native.release)))).summary.status).toBe('already_installed');

  for (const [value, reason] of [
    [[dictionary, array], '暂不支持数组形式的多书合集'],
    [{ container: { worldbooks: [dictionary, array] } }, '若是嵌套合集'],
  ] as const) {
    expect(await runImportJob({ id: 1, kind: 'import-install', text: JSON.stringify(value) })).toMatchObject({
      ok: false, code: 'import_failed', notices: [expect.objectContaining({ message: expect.stringContaining(reason) })],
    });
  }
  const lib = await openLibrary();
  try {
    const shelf = await lib.shelf();
    if (!shelf.ok) throw Error(shelf.code);
    expect(shelf.books).toHaveLength(4);
    const [objectRelease, arrayRelease, cardRelease, nativeRelease] = await Promise.all(outcomes.map(async ({ summary }) => {
      const read = await lib.getRelease(summary.bookId, summary.versionId);
      if (!read.ok || !read.release) throw Error('read fixture');
      return read.release;
    }));
    expect(objectRelease.entries).toMatchObject([{ entryId: '17', keys: ['港口'], content: '第一处记录' }]);
    expect(new Set(arrayRelease.entries.map(entry => entry.entryId)).size).toBe(320);
    expect(arrayRelease.entries.map(entry => [entry.sourceUid, entry.keys, entry.content]))
      .toEqual(array.entries.map(entry => [entry.uid, entry.key, entry.content]));
    expect(cardRelease.entries.map(entry => [entry.keys, entry.content]))
      .toEqual(card.data.character_book.entries.map(entry => [entry.keys, entry.content]));
    expect(cardRelease.source.payload).toEqual(card.data.character_book);
    expect(nativeRelease.entries).toEqual(native.release.entries);
    expect(nativeRelease.contentHash).toBe(native.release.contentHash);
    expect(shelf.books.every(row => !row.enabled)).toBe(true);
  } finally { lib.close(); }
});

it('真实 HTTP 报文保留跨书同 ID、同书多条及递归资料，预算裁减保留主书优先级', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const lib = await openLibrary();
  const requests: Array<{ method?: string; body: string }> = [];
  const mock = createServer(async (req, res) => {
    req.setEncoding('utf8');
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ method: req.method, body });
    res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":{"message":"capture complete"}}');
  });
  await new Promise<void>(resolve => mock.listen(0, '127.0.0.1', resolve));
  try {
    const address = mock.address();
    if (!address || typeof address === 'string') throw Error('mock address');
    const channel = { ...newChannel('openai'), baseUrl: 'http://127.0.0.1:' + address.port + '/v1' };
    const config = defaultAiConfig();
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: 'fixture' };
    const store = { getItem: () => 'fixture-credential', setItem() {}, removeItem() {} };
    const vault = new CredentialVault(store, store);
    vault.set(channel.id, 'fixture-credential');
    const client = new AiClient(fetch);
    const main = await lib.createBook('河港主书');
    if (!main.ok) throw Error(main.code);
    const changed = await lib.reviseBook(main.book.bookId, { purpose: 'main', add: [
      { entryId: 'base', constant: true, content: 'WIRE_MAIN_BASE' },
      { entryId: 'key', keys: ['物流'], content: 'WIRE_MAIN_KEY' },
    ] }, { baseVersionId: main.release.versionId });
    expect(changed).toMatchObject({ ok: true, changed: true });
    expect(await lib.setSlot(0, main.book.bookId, true)).toEqual({ ok: true });
    const ordinary = [];
    for (const [name, entries] of [
      ['甲卷', [
        { uid: 11, key: ['物流'], content: 'WIRE_A_FIRST 引发铃声' },
        { uid: 11, key: ['物流'], content: 'WIRE_A_SECOND' },
        { uid: 24, key: ['物流'], group: '港口班次', groupOverride: true, order: 200, content: 'WIRE_GROUP_WIN' },
      ]],
      ['乙卷', [
        { uid: 11, key: ['物流'], content: 'WIRE_B_SAME_ID' },
        { uid: 12, key: ['引发铃声'], content: 'WIRE_RECURSE_TWO 接续鼓声' },
        { uid: 24, key: ['物流'], group: '港口班次', content: 'WIRE_GROUP_LOST' },
      ]],
      ['丙卷', [
        { uid: 11, key: ['接续鼓声'], content: 'WIRE_RECURSE_THREE' },
        { uid: 12, constant: true, content: 'WIRE_ORDINARY_CONSTANT' },
        { uid: 13, key: ['物流'], useProbability: true, probability: 0, content: 'WIRE_PROBABILITY_LOST' },
        { uid: 14, key: ['物流'], useProbability: true, probability: 100, content: 'WIRE_PROBABILITY_WIN' },
      ]],
    ] as const) {
      const { summary } = await importBook({ name, entries: entries.map(entry => ({ comment: '同名条目', ...entry })) });
      ordinary.push(summary.bookId);
      expect(await lib.setEnabled(summary.bookId, true)).toEqual({ ok: true, enabled: true });
    }
    const prefs = { ...defaultWorldbookPreferences, recursive: true };
    expect(await lib.savePreferences(prefs)).toEqual({ ok: true });
    const view = await lib.worldview();
    const send = async (generate: () => Promise<unknown>) => {
      const before = requests.length;
      await expect(generate()).rejects.toMatchObject({ code: 'rejected', status: 400 });
      expect(requests).toHaveLength(before + 1);
      expect(requests[before].method).toBe('POST');
      return requests[before].body;
    };
    const assertFull = (wire: string) => {
      for (const marker of ['WIRE_MAIN_BASE', 'WIRE_MAIN_KEY', 'WIRE_A_FIRST', 'WIRE_A_SECOND', 'WIRE_B_SAME_ID',
        'WIRE_GROUP_WIN', 'WIRE_RECURSE_TWO', 'WIRE_RECURSE_THREE', 'WIRE_ORDINARY_CONSTANT', 'WIRE_PROBABILITY_WIN']) {
        expect(wire.split(marker), marker).toHaveLength(2);
      }
      expect(wire).not.toMatch(/WIRE_GROUP_LOST|WIRE_PROBABILITY_LOST/);
      expect(recentInjections()[0].loops).toBeGreaterThanOrEqual(3);
    };
    const run = (stage: 'story' | 'entities' | 'variables' | 'world') =>
      runStageRequest({ ...talentPromptInput(stage, 'regular'), worldview: view }, config, vault, { stream: false }, client);
    for (const stage of ['story', 'entities', 'variables', 'world'] as const) assertFull(await send(() => run(stage)));
    assertFull(await send(() => completeCreation({
      kind: 'appearance', person: { name: '林舟', age: '26', gender: '男' }, appearance: '负责物流的港口调度员',
    }, config, vault, { signal: new AbortController().signal }, client)));

    for (const id of ordinary) expect(await lib.setEnabled(id, false)).toMatchObject({ ok: true });
    const onlyMain = await send(() => run('story'));
    await lib.savePreferences({ ...prefs, budgetCap: 0 });
    const base = await send(() => run('story'));
    expect(base).toContain('WIRE_MAIN_BASE');
    expect(base).not.toContain('WIRE_MAIN_KEY');
    const budgetCap = conservativeTokens(onlyMain) - conservativeTokens(base);
    expect(budgetCap).toBeGreaterThan(0);
    for (const id of ordinary) expect(await lib.setEnabled(id, true)).toMatchObject({ ok: true });
    await lib.savePreferences({ ...prefs, budgetCap });
    expect(await send(() => run('story'))).toBe(onlyMain);
    expect(recentInjections()[0]).toMatchObject({ included: 1, optionalTokens: budgetCap });
    expect(requests).toHaveLength(8);
    if (process.env.WORLDBOOK_MULTI_HTTP_EVIDENCE) {
      writeFileSync(process.env.WORLDBOOK_MULTI_HTTP_EVIDENCE, JSON.stringify({
        budgetCap,
        requests: requests.map(({ method, body }, index) => ({
          label: ['story', 'entities', 'variables', 'world', 'creation.appearance', 'only-main-keyword', 'zero-budget', 'pruned'][index],
          method, bytes: Buffer.byteLength(body), markers: body.match(/WIRE_[A-Z_]+/g) ?? [],
        })),
      }, null, 2) + '\n');
    }
  } finally {
    lib.close();
    mock.closeAllConnections();
    mock.close();
  }
});
