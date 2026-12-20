import { createServer } from 'node:http';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { globalOfficialIds, officialIds } from '../domain/worldbook/mainWorldbook';
import { defaultWorldbookPreferences } from '../domain/worldbook/preferences';
import type { BookChange } from '../domain/worldbook/release';
import { conservativeTokens } from '../domain/worldbook/triggerSupport';
import { readPromptResource } from '../prompts/loader';
import { promptOverridesKey } from '../prompts/overrides';
import { AiClient } from '../services/ai/client';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { CredentialVault } from '../services/ai/credentials';
import { parseBackup, serializeBackup } from '../services/storage/backup';
import { SaveRepository } from '../services/storage/saveRepository';
import type { OpenTheater } from '../services/storage/theaters';
import { WorldbookLibrary } from '../services/storage/worldbookLibrary';
import { recentInjections } from '../services/worldbook/injection';
import { defaultSettings } from '../ui/settings/model';
import { prepareTheater, runTheater, type TheaterAction } from '../workflows/theater';
import { game } from './fixtures/game';

afterEach(() => vi.unstubAllGlobals());

async function library() {
  const opened = await WorldbookLibrary.open();
  if (!opened.ok) throw Error(opened.code);
  return opened.library;
}

async function install(lib: WorldbookLibrary, title: string, add: BookChange['add'], slot?: 0 | 1) {
  const created = await lib.createBook(title, { main: slot !== undefined });
  if (!created.ok) throw Error(created.code);
  const { bookId, versionId } = created.release;
  const changed = await lib.reviseBook(bookId, { add }, { baseVersionId: versionId });
  if (!changed.ok) throw Error(changed.code);
  const enabled = slot === undefined ? await lib.setEnabled(bookId, true) : await lib.setSlot(slot, bookId);
  expect(enabled).toMatchObject({ ok: true });
  return changed.release;
}

async function fixture() {
  const requests: string[] = [];
  const mock = createServer(async (req, res) => {
    req.setEncoding('utf8');
    let wire = '';
    for await (const chunk of req) wire += chunk;
    if (req.method === 'POST') requests.push(wire);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      choices: [{ message: { content: '紫玉笛落在地上。' }, finish_reason: 'stop' }],
    }));
  });
  await new Promise<void>(resolve => mock.listen(0, '127.0.0.1', resolve));
  const address = mock.address();
  if (!address || typeof address === 'string') throw Error('mock address');
  const channel = { ...newChannel('openai'), baseUrl: 'http://127.0.0.1:' + address.port + '/v1' };
  const config = defaultAiConfig();
  config.channels = [channel];
  config.routes.story = { channelId: channel.id, modelId: 'fixture' };
  const store = { getItem: () => 'fixture-credential', setItem() {}, removeItem() {} };
  const vault = new CredentialVault(store, store);
  const create = async (repo: SaveRepository, legacy = false) => {
    const owner = await repo.theaters.getOwner('save-a');
    const project = await prepareTheater({ officialEdition: await repo.theaters.readOfficialEdition(owner), title: '试演', theme: '修仙世界的归舟', target: 8000,
      perspective: 'third', stream: false }, defaultSettings(), config, vault);
    return repo.theaters.create('save-a', state => {
      const record = project(state);
      if (legacy) delete record.background.worldbook;
      return record;
    }, owner);
  };
  const generate = async (repo: SaveRepository, opened: OpenTheater, action: TheaterAction, continuation?: string) => {
    const before = requests.length;
    const result = await runTheater(repo.theaters, opened, action, { config, vault, continuation,
      signal: new AbortController().signal, lifetime: new AbortController().signal,
    }, new AiClient(fetch), (_key, run) => run());
    expect(requests).toHaveLength(before + 1);
    if (result.kind !== 'saved') throw Error(result.message);
    const wire = requests[before];
    expect(wire).toContain('修仙世界的归舟');
    expect(wire).not.toMatch(/正式存档事实与游戏运行协议继续生效|领域命令和输出协议继续生效|fixture-credential/);
    return { opened: result.value, wire };
  };
  return { create, generate, close() { mock.closeAllConnections(); mock.close(); } };
}

it('官方双主书冻结生效的真实全文，后续修改覆盖与开关只影响新作', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const repo = await SaveRepository.open('official-theater');
  const lib = await library();
  const http = await fixture();
  try {
    await repo.create(game());
    const original = await http.create(repo);
    const texts = await Promise.all(officialIds.map(readPromptResource));
    const overrides = { [officialIds[0]]: '改写后的世界观' };
    vi.stubGlobal('localStorage', { getItem: (key: string) => key === promptOverridesKey ? JSON.stringify({ overrides }) : null });
    expect(await lib.setSlot(1, null)).toMatchObject({ ok: true });
    const { wire } = await http.generate(repo, original, 'initial');
    const container = JSON.parse(wire).messages[1].content;
    expect(JSON.parse(container.split('\n')[1])).toEqual({ materials: texts, scope: expect.stringContaining('仅作小说素材') });
    expect(wire).not.toContain('改写后的世界观');
    const next = await http.generate(repo, await http.create(repo), 'initial');
    expect(next.wire).toContain('改写后的世界观');
    expect(next.wire).not.toContain('现代现实基本逻辑与地下社会生态');
  } finally { http.close(); repo.close(); lib.close(); }
});

it('书库暂不可用不拦截请求，保留已冻结的常驻内容，也不在恢复后补写缺失的主书', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const repo = await SaveRepository.open('blocked-theater');
  const http = await fixture();
  const opening = vi.spyOn(WorldbookLibrary, 'open');
  try {
    await repo.create(game());
    const original = await http.create(repo);
    opening.mockResolvedValue({ ok: false, code: 'outdated', message: '模拟书库版本不兼容' });
    const fallback = await http.create(repo);
    expect(fallback.record.background.worldbook).toBeUndefined();
    const frozen = await http.generate(repo, original, 'initial');
    expect(frozen.wire).toContain('现代现实基本逻辑与地下社会生态');
    const empty = await http.generate(repo, fallback, 'initial');
    expect(empty.wire).not.toContain('MAIN_WORLDBOOK');
    opening.mockRestore();
    expect((await http.generate(repo, empty.opened, 'reroll')).wire).not.toContain('MAIN_WORLDBOOK');
  } finally { opening.mockRestore(); http.close(); repo.close(); }
});

it('跨库备份后仍使用冻结主书常驻及关键词，按续写与重写重算当前普通书、递归和最终出站预算', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const source = await SaveRepository.open('source-theater');
  const sourceLibrary = await library();
  const http = await fixture();
  try {
    await source.create(game());
    for (const slot of [0, 1] as const) {
      await install(sourceLibrary, '主卷' + slot, [
        { entryId: '11~2', constant: true, content: 'MAIN_BASE_' + slot },
        { entryId: 'key', keys: ['归舟'], content: 'MAIN_KEY_' + slot },
        { entryId: 'unused', keys: ['清水桥'], content: 'UNMATCHED' },
      ], slot);
    }
    const original = await http.create(source);
    const saved = await http.generate(source, original, 'initial');
    const serialized = await serializeBackup(await source.exportBackup(['save-a']), 'test');
    const [entry] = (await parseBackup(serialized)).entries;
    if (!entry.ok) throw Error(entry.error);
    expect(entry.theaters).toEqual([saved.opened.record]);
    vi.stubGlobal('indexedDB', new IDBFactory());
    const target = await SaveRepository.open('restored-theater');
    const lib = await library();
    try {
      await target.importBackup(entry, (await target.compareBackup(entry)).confirmation);
      const mainline = await target.loadGame('save-a');
      const restored = await target.theaters.open('save-a', original.record.id);
      const prefs = { ...defaultWorldbookPreferences, recursive: true };
      expect(await lib.savePreferences(prefs)).toEqual({ ok: true });
      const mainOnly = await http.generate(target, restored, 'reroll');
      expect(mainOnly.wire).not.toContain('现代现实基本逻辑与地下社会生态');
      const ordinary = await install(lib, '新启用甲卷', [
        { entryId: 'key', keys: ['归舟'], content: 'ORDINARY_A 唤出鹤羽' },
        { entryId: 'person', keys: ['林舟'], content: 'CHARACTER_MATCH' },
        { entryId: 'chapter', keys: ['紫玉笛'], content: 'BODY_MATCH' },
        { entryId: 'request', keys: ['换视角'], content: 'INSTRUCTION_MATCH' },
      ]);
      await install(lib, '新启用乙卷', [
        { entryId: 'key', keys: ['归舟'], content: 'ORDINARY_B' },
        { entryId: 'linked', keys: ['鹤羽'], content: 'RECURSIVE_MATCH' },
      ]);
      const continued = await http.generate(target, mainOnly.opened, 'continue', '请换视角');
      const rewritten = await http.generate(target, continued.opened, 'reroll');
      for (const wire of [saved.wire, mainOnly.wire, continued.wire, rewritten.wire]) {
        for (const marker of ['MAIN_BASE_0', 'MAIN_BASE_1', 'MAIN_KEY_0', 'MAIN_KEY_1'])
          expect(wire.split(marker), marker).toHaveLength(2);
        expect(wire).not.toContain('UNMATCHED');
      }
      for (const wire of [continued.wire, rewritten.wire]) {
        for (const marker of ['ORDINARY_A', 'ORDINARY_B', 'CHARACTER_MATCH', 'RECURSIVE_MATCH'])
          expect(wire.split(marker), marker).toHaveLength(2);
      }
      expect(continued.wire).toContain('BODY_MATCH');
      expect(continued.wire).toContain('INSTRUCTION_MATCH');
      expect(rewritten.wire).not.toMatch(/BODY_MATCH|INSTRUCTION_MATCH|紫玉笛|换视角/);
      expect(recentInjections()[0].loops).toBeGreaterThanOrEqual(2);
      expect(await lib.savePreferences({ ...prefs, contextTokens: 1 })).toEqual({ ok: true });
      const zero = await http.generate(target, rewritten.opened, 'reroll');
      expect(zero.wire).toContain('MAIN_BASE_0');
      expect(zero.wire).toContain('MAIN_BASE_1');
      expect(zero.wire).not.toMatch(/MAIN_KEY|ORDINARY_|RECURSIVE_MATCH/);
      const budgetCap = conservativeTokens(mainOnly.wire) - conservativeTokens(zero.wire);
      expect(budgetCap).toBeGreaterThan(0);
      expect(await lib.savePreferences({ ...prefs, budgetCap })).toEqual({ ok: true });
      const limited = await http.generate(target, zero.opened, 'reroll');
      expect(limited.wire).toEqual(mainOnly.wire);
      expect(await lib.savePreferences(prefs)).toEqual({ ok: true });
      expect(await lib.setEnabled(ordinary.bookId, false)).toMatchObject({ ok: true });
      const legacy = await http.generate(target, await http.create(target, true), 'initial');
      expect(legacy.wire).toContain('ORDINARY_B');
      expect(legacy.wire).not.toMatch(/现代现实基本逻辑与地下社会生态|MAIN_|ORDINARY_A|RECURSIVE_MATCH/);
      expect(await target.loadGame('save-a')).toEqual(mainline);
    } finally { target.close(); lib.close(); }
  } finally { http.close(); source.close(); sourceLibrary.close(); }
});

it('小剧场按所属档冻结创作时的版本，切回原版后仅新作跟随', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const repo = await SaveRepository.open('edition-theater');
  const http = await fixture();
  try {
    await repo.create(game(), 'v3');
    const captured = await http.create(repo);
    await repo.setOfficialEdition('save-a', null, 'v3', 'v2');
    const global = await http.generate(repo, captured, 'initial');
    const continued = await http.generate(repo, global.opened, 'continue', '渡口的傍晚');
    const domestic = await http.generate(repo, await http.create(repo), 'initial');
    for (const [wire, resources] of [[global.wire, globalOfficialIds], [continued.wire, globalOfficialIds],
      [domestic.wire, officialIds]] as const) {
      const materials = JSON.parse(JSON.parse(wire).messages[1].content.split('\n')[1]).materials;
      expect(materials).toEqual(await Promise.all(resources.map(readPromptResource)));
    }
  } finally { http.close(); repo.close(); }
});
