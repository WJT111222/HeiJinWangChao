import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { afterEach, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createSystemConfig } from '../domain/systemFlow/templates';
import { officialIds } from '../domain/worldbook/mainWorldbook';
import { DEFAULT_TRIGGER_SETTINGS } from '../domain/worldbook/trigger';
import { blankEntry } from '../domain/worldbook/entryFields';
import { request, transaction } from '../services/storage/idb';
import { runWorldbookTrigger } from '../domain/worldbook/trigger';
import { conservativeTokens } from '../domain/worldbook/triggerSupport';
import { EMPTY_TIMED_STATE } from '../domain/worldbook/timedEffects';
import { defaultWorldbookPreferences } from '../domain/worldbook/preferences';
import { importWorldbookValue } from '../domain/worldbook/importWorldbook';
import { LibraryReader } from '../services/worldbook/libraryReader';
import { recentInjections } from '../services/worldbook/injection';
import { buildStagePreviews } from '../prompts/preview';
import { WORLDBOOK_LIBRARY_DB, WorldbookLibrary } from '../services/storage/worldbookLibrary';
import { prepareStoryWorldbook, storyTriggerInput } from '../services/worldbook/storyWorldbook';
import { completeCreation, type CreationCompletionInput } from '../services/ai/creationCompletion';
import { runStageRequest } from '../services/ai/runtime';
import { AiClient } from '../services/ai/client';
import { readFailureDiagnostic } from '../services/ai/failureDiagnostic';
import { CredentialVault } from '../services/ai/credentials';
import { defaultAiConfig, newChannel } from '../services/ai/configuration';
import { talentPromptInput } from './fixtures/talentPrompt';
import { npcMemoryState } from './fixtures/npcMemory';

afterEach(() => vi.unstubAllGlobals());

async function library() {
  const opened = await WorldbookLibrary.open();
  if (!opened.ok) throw Error('open');
  return opened.library;
}
const longFoundation = 'WB_BASE_830' + '潮'.repeat(1800);
async function book(lib: WorldbookLibrary, main: boolean) {
  const out = await lib.createBook(main ? '基础卷' : '补充卷');
  if (!out.ok) throw Error(out.code);
  const result = await lib.reviseBook(
    out.book.bookId,
    {
      purpose: main ? 'main' : 'ordinary',
      add: [
        ...(main ? [{ entryId: 'base', constant: true, content: longFoundation }] : []),
        { entryId: 'hit', keys: ['物流'], content: main ? 'WB_MAIN_KEY_219' : 'WB_HIT_471' },
        { entryId: 'miss', keys: ['不会出现的暗语'], content: 'WB_MISS_870' },
        { entryId: 'disabled', keys: ['物流'], disabled: true, content: 'WB_OFF_382' },
        ...(!main ? [{ entryId: 'huge', keys: ['物流'], content: 'WB_OVER_540' + '汉'.repeat(12000), order: 1 }] : []),
      ],
    },
    { baseVersionId: out.release.versionId }
  );
  if (!result.ok) throw Error(result.code);
  return result.book.bookId;
}
it('默认双官方占满时，直接启用第三本失败且保留书籍', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const lib = await library();
  try {
    const id = await book(lib, true);
    expect(await lib.setEnabled(id, true)).toMatchObject({ ok: false, code: 'slots_full' });
    expect(await lib.shelf()).toMatchObject({ books: [{ enabled: false }] });
  } finally {
    lib.close();
  }
});
it('启用的书缺少摘要时返回诊断，不误报为没有启用任何书', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const lib = await library();
  const db = await request(indexedDB.open(WORLDBOOK_LIBRARY_DB));
  try {
    const id = await book(lib, false);
    await lib.setEnabled(id, true);
    await transaction(db, ['summaries'], 'readwrite', (tx) => request(tx.objectStore('summaries').clear()));
    const scan = storyTriggerInput(talentPromptInput('story', 'regular'), 'normal');
    expect(await prepareStoryWorldbook(scan)).toMatchObject({ status: 'skipped', reason: 'missing_version' });
  } finally {
    db.close();
    lib.close();
  }
});
it('扫描与注入深度独立于即时记忆窗口', () => {
  const input = talentPromptInput('story', 'regular', undefined, 8);
  input.settings.memory.immediateWindowSize = 1;
  const scan = storyTriggerInput(input, 'normal');
  expect.soft(scan.contextTokens).toBe(128000);
  expect.soft(scan.messages.length).toBeGreaterThanOrEqual(6);
  expect
    .soft(DEFAULT_TRIGGER_SETTINGS)
    .toMatchObject({ scanDepth: 6, budgetCap: 16384, budgetPercent: 25, recursive: false });
  expect(blankEntry('new').depth).toBe(6);
});
it('本地 HTTP 服务逐项核对四阶段和开局设定的最终请求，尾部命中、无漏发或重发', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const lib = await library();
  const sent: string[] = [];
  let contextRejected = false;
  let completion: string | undefined;
  const server = createServer(async (req, res) => {
    let body = '';
    req.setEncoding('utf8');
    for await (const part of req) body += part;
    sent.push(body);
    if (completion !== undefined) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: completion }, finish_reason: 'stop' }] }));
      return;
    }
    res.writeHead(400, { 'content-type': 'application/json' });
    const error = contextRejected
      ? { code: 'context_length_exceeded', type: 'invalid_request_error', message: 'maximum context length exceeded' }
      : { message: 'captured' };
    res.end(JSON.stringify({ error }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('listen');
    const config = defaultAiConfig(),
      channel = {
        ...newChannel('openai'),
        baseUrl: 'http://127.0.0.1:' + address.port + '/v1',
        defaultModel: 'wb-mock',
      };
    config.channels = [channel];
    config.routes.story = { channelId: channel.id, modelId: channel.defaultModel };
    const port = { getItem: () => 'fixture-only-secret', setItem() {}, removeItem() {} };
    const vault = new CredentialVault(port, port);
    vault.set(channel.id, 'fixture-only-secret');
    const client = new AiClient(fetch);
    await lib.setOfficial(officialIds[0], false);
    for (const main of [true, false])
      expect(await lib.setEnabled(await book(lib, main), true)).toMatchObject({ ok: true });
    const view = await lib.worldview();
    const evidence: unknown[] = [];
    const verify = async (label: string, generate: Promise<unknown>) => {
      const n = sent.length;
      await generate.catch((error) => {
        if (sent.length === n) throw error;
      });
      expect(sent.length, label).toBe(n + 1);
      const body = sent[n];
      for (const marker of ['WB_BASE_830', 'WB_MAIN_KEY_219', 'WB_HIT_471'])
        expect.soft(body.split(marker).length - 1, label + ' ' + marker).toBe(1);
      expect.soft(body, label).not.toMatch(/WB_(MISS|OFF|OVER)_/);
      const report = recentInjections()[0];
      expect(report.wireTokens).toBe(conservativeTokens(body));
      expect(report?.notes.join()).toContain('预算不足');
      expect(JSON.stringify(report)).not.toMatch(/WB_BASE_830|WB_MAIN_KEY_219|WB_OVER_540|fixture-only-secret|物流/);
      evidence.push({
        label,
        bytes: Buffer.byteLength(body),
        markers: body.match(/WB_\w+_\d+/g),
        ...report.budget,
        used: report.used,
        optionalTokens: report.optionalTokens,
        included: report.included,
        wireTokens: report.wireTokens,
      });
    };
    const stages = (['story', 'entities', 'variables', 'world'] as const)
      .map(stage => ({ ...talentPromptInput(stage, 'regular'), worldview: view }));
    for (const input of stages) {
      await verify(
        input.stage,
        runStageRequest(input, config, vault, { presetSelection: null, stream: false }, client)
      );
    }
    const brief = '资料'.repeat(4100) + '物流',
      person = { name: '顾明', age: '29', gender: '男' };
    const tasks: CreationCompletionInput[] = [
      { kind: 'city', person, cityName: '月港', cityRegion: '东陆', cityIntro: brief },
      { kind: 'appearance', person, appearance: brief },
      { kind: 'personality', person, personality: brief },
      {
        kind: 'profession',
        person,
        profession: brief,
        professionDescription: '',
        professionSkills: '',
        professionLongTermImpact: '',
      },
      { kind: 'background', person, background: brief, profession: '', personality: '' },
      {
        kind: 'talent', person, action: 'fill', idea: brief, city: '', profession: '', era: '', background: '', worldview: '',
        draft: { name: '辨迹', coreDomain: '', mechanismName: '', introduction: '', mechanism: '', longTermImpact: '', boundary: '' },
      },
      {
        kind: 'companion',
        person,
        brief,
        city: '',
        profession: '',
        background: '',
        companion: {
          name: '',
          age: '',
          identity: '',
          relationship: '',
          appearance: '',
          personality: '',
          skills: '',
          background: '',
        },
      },
      {
        kind: 'system',
        person,
        config: createSystemConfig('custom'),
        city: '',
        profession: '',
        background: '',
        idea: brief,
      },
      {
        kind: 'worldview',
        person,
        action: 'expand',
        cityName: '月港',
        cityDescription: '',
        era: '',
        profession: '',
        background: '',
        opening: '',
        companion: '',
        brief,
      },
    ];
    for (const input of tasks)
      await verify(
        input.kind,
        completeCreation(input, config, vault, { signal: new AbortController().signal }, client)
      );
    if (process.env.WORLDBOOK_EVIDENCE)
      writeFileSync(process.env.WORLDBOOK_EVIDENCE, JSON.stringify(evidence, null, 2) + '\n');
    await verify(
      'profession-context',
      completeCreation(
        { kind: 'appearance', person, appearance: '短发' },
        config,
        vault,
        { signal: new AbortController().signal, worldbookContext: ['物流 · LOCAL_ONLY_WB'] },
        client
      )
    );
    expect(sent.at(-1)).not.toContain('LOCAL_ONLY_WB');
    const input = { ...talentPromptInput('story', 'regular'), worldview: view };
    const preview = (await buildStagePreviews(input, config)).story;
    if (!preview.ok) throw Error(preview.reason);
    expect(preview.injection?.budget).toEqual(recentInjections().find((r) => r.channel === 'story')?.budget);
    expect(JSON.parse(sent[0]).messages).toEqual(preview.prompt.messages);
    // Exactly seven tokens remain after reserving this request's real input, output and wrappers.
    const budget = preview.injection!.budget;
    const contextTokens = budget.input + budget.output + budget.overhead + 7;
    await lib.savePreferences({ ...defaultWorldbookPreferences, contextTokens });
    const before = sent.length;
    await expect(runStageRequest(input, config, vault, { stream: false }, client)).rejects.toThrow();
    expect(sent).toHaveLength(before + 1);
    expect(sent.at(-1)).toContain('WB_BASE_830');
    expect(sent.at(-1)).toContain('WB_MAIN_KEY_219');
    expect(sent.at(-1)).not.toMatch(/WB_(HIT|OVER)_/);
    expect(recentInjections()[0].budget).toMatchObject({ remaining: 7, limit: 7, hard: 7 });

    const long = { ...talentPromptInput('story', 'regular', undefined, 8), worldview: view };
    long.settings.memory.immediateWindowSize = 1;
    long.draft!.userInput = long.userInput = '向前走';
    long.state.journal.forEach((row, i) => {
      row.story.narrative = i === 3 ? '物流' : '向前走';
    });
    for (const scanDepth of [2, 6]) {
      await lib.savePreferences({ ...defaultWorldbookPreferences, scanDepth });
      const index = sent.length;
      await expect(runStageRequest(long, config, vault, { stream: false }, client)).rejects.toThrow();
      expect(sent).toHaveLength(index + 1);
      expect(sent[index].includes('WB_HIT_471')).toBe(scanDepth === 6);
      expect(recentInjections()[0].scanned).toBe(scanDepth);
    }

    const generators = [
      ...stages.map(input => ({
        label: input.stage,
        generate: () => runStageRequest(input, config, vault, { presetSelection: null, stream: false }, client),
      })),
      ...tasks.map(input => ({
        label: input.kind,
        generate: () => completeCreation(input, config, vault, { signal: new AbortController().signal }, client),
      })),
    ];
    await lib.savePreferences({ ...defaultWorldbookPreferences, contextTokens: 1000 });
    for (const [i, { label, generate }] of generators.entries()) {
      const before = sent.length;
      await expect(generate(), label).rejects.toMatchObject({ code: 'rejected', status: 400 });
      expect(sent.length, label).toBe(before + 1);
      expect(sent[before]).toContain(longFoundation);
      expect(sent[before]).not.toMatch(/WB_(MAIN_KEY|HIT)_/);
      const required = JSON.parse(sent[i]);
      required.messages = required.messages.filter((message: { content: string }) => !message.content.startsWith('<PLAYER_WORLDBOOK>'));
      expect(sent[before], label).toBe(JSON.stringify(required));
      expect(recentInjections()[0]).toMatchObject({
        budget: { limit: 0 }, included: 0, wireTokens: conservativeTokens(sent[before]),
      });
    }

    // A zero optional cap must send the same complete input as a very low reference.
    // Return valid replies here so each creation parser runs through to completion.
    const lowReference = sent.slice(-tasks.length);
    const replies: Partial<Record<CreationCompletionInput['kind'], string>> = {
      profession: JSON.stringify({ professionDescription: '仓管员', professionSkills: ['清点'], professionLongTermImpact: '熟悉货源' }),
      companion: JSON.stringify({ name: '顾舟' }),
      system: JSON.stringify({ name: '仓库账簿' }),
      talent: JSON.stringify({
        name: '观微', coreDomain: '观察', mechanismName: '辨别细节', introduction: '熟悉货运单据。',
        mechanism: '比较签收日期。', longTermImpact: '积累同行信任。', boundary: '需要原始凭据。',
      }),
    };
    await lib.savePreferences({ ...defaultWorldbookPreferences, budgetCap: 0 });
    for (const [i, task] of tasks.entries()) {
      completion = replies[task.kind] ?? '港口的仓库。';
      const n = sent.length;
      const result = await completeCreation(task, config, vault, { signal: new AbortController().signal }, client);
      expect(result.kind).toBe(task.kind);
      if (task.kind === 'talent') expect(result).toMatchObject({ fields: { name: task.draft.name, coreDomain: '观察' } });
      expect(sent).toHaveLength(n + 1);
      expect(sent[n], task.kind).toBe(lowReference[i]);
      expect(recentInjections()[0]).toMatchObject({
        channel: 'creation.' + task.kind, budget: { budgetCap: 0, limit: 0 }, included: 0, wireTokens: conservativeTokens(sent[n]),
      });
    }
    completion = undefined;

    // With all books off, the complete wire is identical at small and large references,
    // including the contemporary NPC roster and historical recall of a long-running save.
    const enabled = await lib.enabledBooks(true);
    if (!enabled.ok) throw Error(enabled.code);
    for (const { ref } of enabled.books) {
      expect(await lib.setEnabled(ref.bookId, false)).toMatchObject({ ok: true, enabled: false });
    }
    expect(await lib.setOfficial(undefined, false)).toEqual({ ok: true });
    const worldview = await lib.worldview();
    expect(worldview.books).toHaveLength(0);
    expect(Object.values(worldview.official)).not.toContain(true);
    const large = { ...talentPromptInput('variables', 'regular', undefined, 180), worldview };
    const personWithMemories = npcMemoryState().npc['npc-a'];
    for (let i = 0; i < 64; i++) {
      const id = 'long-save-npc-' + i;
      large.state.npc[id] = {
        ...personWithMemories, id, identityKey: id, name: '旧城人物' + i,
        memories: personWithMemories.memories.map((memory, index) => ({
          ...memory,
          id: id + '-memory-' + index,
          sourceTurnIds: [],
          affectedEntityRefs: [{ kind: 'npc', id }],
        })),
      };
    }
    contextRejected = true;
    const beforeLarge = sent.length;
    for (const contextTokens of [1000, defaultWorldbookPreferences.contextTokens]) {
      await lib.savePreferences({ ...defaultWorldbookPreferences, contextTokens });
      const error = await runStageRequest(large, config, vault, { stream: false }, client).catch((error: unknown) => error);
      expect(error).toMatchObject({ code: 'rejected', status: 400 });
      expect(readFailureDiagnostic(error)).toMatchObject({
        upstreamClass: 'invalid_parameter', httpStatus: 400, upstreamError: { code: 'context_length_exceeded' },
      });
    }
    expect(sent).toHaveLength(beforeLarge + 2);
    expect(sent[beforeLarge]).toBe(sent[beforeLarge + 1]);
    expect(sent[beforeLarge]).toContain('旧城人物63');
    expect(sent[beforeLarge]).toContain('A的私人经历21');
    expect(sent[beforeLarge]).not.toMatch(/WB_BASE_|PLAYER_WORLDBOOK/);
  } finally {
    lib.close();
    server.closeAllConnections();
    server.close();
  }
});

it('保留旧配置和历史快照，明确选择后才解除冲突；不重复占槽或覆盖其他页替换', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const lib = await library(),
    other = await library();
  const db = await request(indexedDB.open(WORLDBOOK_LIBRARY_DB));
  try {
    const ids = [await book(lib, true), await book(lib, true), await book(lib, true)];
    await lib.setOfficial(undefined, false);
    await transaction(db, ['enabled'], 'readwrite', async (tx) => {
      for (const bookId of ids) await request(tx.objectStore('enabled').add({ bookId, enabledAt: 1, main: true }));
    });
    const shelf = await lib.shelf();
    if (!shelf.ok) throw Error('shelf');
    expect(shelf.selection.conflict?.sort()).toEqual([...ids].sort());
    await expect(lib.worldview()).rejects.toThrow('slot_conflict');
    expect(await lib.setEnabled(ids[0], false)).toMatchObject({ code: 'slot_conflict' });
    expect(await lib.deleteBook(ids[0])).toMatchObject({ code: 'slot_conflict' });
    const prior = {
      official: shelf.official,
      books: shelf.books.map(({ book, latest }) => ({
        bookId: book.bookId,
        title: book.title,
        versionId: book.latestVersionId,
        contentHash: latest!.contentHash,
        entries: [],
      })),
    };
    await transaction(db, ['turnWorldviews'], 'readwrite', (tx) =>
      request(tx.objectStore('turnWorldviews').put(prior, ['save', 'owner', 'old']))
    );
    expect(await lib.readWorldview('save', 'owner', 'old')).toEqual(prior);
    expect(await lib.setSlots([ids[0], ids[0]], shelf.selection)).toMatchObject({ code: 'slot_duplicate' });
    expect(await lib.setSlots([ids[0], ids[1]], shelf.selection)).toEqual({ ok: true });
    expect((await lib.worldview()).books).toHaveLength(2);
    expect(await lib.setSlot(1, ids[0])).toMatchObject({ code: 'slot_duplicate' });
    const race = await Promise.all([lib.setSlot(0, ids[2], ids[0]), other.setSlot(0, true, ids[0])]);
    expect(race.filter((r) => r.ok)).toHaveLength(1);
    expect(race.find((r) => !r.ok)?.code).toBe('version_conflict');
    await lib.setOfficial();
    expect((await lib.worldview()).books).toHaveLength(0);
    expect(await lib.listBooks()).toMatchObject({
      books: expect.arrayContaining(ids.map((bookId) => expect.objectContaining({ bookId }))),
    });
  } finally {
    db.close();
    lib.close();
    other.close();
  }
});

it('已冻结的主书即使原书编辑并删除，Worker 仍能读取旧关键词；释放最后一份草稿才清理', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const lib = await library(),
    reader = new LibraryReader();
  try {
    const id = await book(lib, true);
    await lib.setSlot(1, id);
    const snapshot = await lib.captureWorldview('save', 'owner', 'v1');
    const { versionId, contentHash } = snapshot.books[0];
    await lib.captureWorldview('save2', 'owner', 'v2');
    expect(
      await lib.reviseBook(id, { entries: { hit: { content: '新关键词资料' } } }, { baseVersionId: versionId })
    ).toMatchObject({ ok: true });
    expect(await lib.deleteBook(id)).toEqual({ ok: true });
    expect(await reader.read(id, versionId)).toEqual({ ok: true, release: null });
    await lib.forgetWorldviews('save', 'owner');
    expect(await reader.read(id, versionId, contentHash)).toMatchObject({
      ok: true,
      release: { entries: expect.arrayContaining([expect.objectContaining({ content: 'WB_MAIN_KEY_219' })]) },
    });
    expect(await lib.readWorldview('save2', 'owner', 'v2')).toEqual(snapshot);
    await lib.forgetGeneration('save2', 'owner', 'v2');
    expect(await reader.read(id, versionId, contentHash)).toEqual({ ok: true, release: null });
  } finally {
    reader.close();
    lib.close();
  }
});

it('显式导入位置、深度和扫描参数保持，只有新建条目取玩家设置', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const lib = await library();
  try {
    const imported = await importWorldbookValue({
      name: '旧书',
      entries: { '0': { uid: 0, key: ['渡口'], content: '船', depth: 2, position: 4, scanDepth: 13 } },
    });
    if (!imported.ok) throw Error('import');
    const { bookId, versionId } = imported.release;
    await lib.install(imported.release);
    const prefs = { ...defaultWorldbookPreferences, injectionDepth: 17, scanDepth: 4, recursive: true };
    expect(await lib.savePreferences(prefs)).toEqual({ ok: true });
    const saved = await lib.reviseBook(
      bookId,
      { add: [{ entryId: 'new', content: '新船' }] },
      { baseVersionId: versionId }
    );
    if (!saved.ok) throw Error(saved.message);
    expect(saved.release.entries).toMatchObject([
      { depth: 2, position: 4, scanDepth: 13 },
      { depth: 17, scanDepth: null },
    ]);
    expect(await lib.preferences()).toEqual(prefs);
    expect(await lib.savePreferences(defaultWorldbookPreferences, defaultWorldbookPreferences)).toMatchObject({
      code: 'version_conflict',
    });
  } finally {
    lib.close();
  }
});

it('同轮主书关键词优先于普通书，高优先级常驻以外的补充资料仍受剩余空间硬限', () => {
  const hit = { ...blankEntry('hit'), keys: ['月港'], content: '甲'.repeat(40) };
  const result = runWorldbookTrigger({
    books: [
      { bookId: 'normal', versionId: 'v', entries: [{ ...hit, order: 9999, ignoreBudget: true }] },
      { bookId: 'primary', versionId: 'v', main: true, entries: [{ ...hit, order: 1 }] },
    ],
    messages: ['空', '空', '空', '空', '空', '月港'],
    trigger: 'normal',
    timedState: EMPTY_TIMED_STATE,
    messageCount: 10,
    seed: 'one',
    contextTokens: 128000,
    storyRemainingTokens: 90,
  });
  expect(result.activated.map((a) => a.bookId)).toEqual(['primary']);
  expect(result.budget).toMatchObject({ used: 61, hard: 90, limit: 90 });
  expect(result.decisions.find((d) => d.bookId === 'normal')?.reason).toBe('hard_budget_exceeded');
});

it('转义后突破硬限的补充条目即使忽略软预算也不应进入请求', () => {
  const e = { ...blankEntry('escaped'), constant: true, ignoreBudget: true, content: '<'.repeat(100) };
  const result = runWorldbookTrigger({
    books: [{ bookId: 'html', versionId: 'v', entries: [e] }],
    messages: [],
    trigger: 'normal',
    timedState: EMPTY_TIMED_STATE,
    messageCount: 1,
    seed: 's',
    contextTokens: 128000,
    storyRemainingTokens: 100,
  });
  expect(result.activated).toEqual([]);
  expect(result.decisions[0].reason).toBe('hard_budget_exceeded');
});

it.each([100, 20])('普通书内容长度 %i 超限或先占预算时，次轮主书关键词仍优先', (size) => {
  const entry = (id: string, key: string, content: string) => ({ ...blankEntry(id), keys: [key], content });
  const result = runWorldbookTrigger({
    books: [
      { bookId: 'ordinary', versionId: 'v', entries: [entry('other', '月港', '乙'.repeat(size))] },
      {
        bookId: 'main',
        versionId: 'v',
        main: true,
        entries: [entry('A', '月港', '航灯' + '甲'.repeat(18)), entry('B', '航灯', '丙'.repeat(20))],
      },
    ],
    messages: ['月港'],
    trigger: 'normal',
    timedState: EMPTY_TIMED_STATE,
    messageCount: 1,
    seed: 'recursive',
    contextTokens: 128000,
    storyRemainingTokens: 80,
    settings: { recursive: true },
  });
  expect(result.activated.map((a) => [a.entryId, a.loop])).toEqual([
    ['A', 1],
    ['B', 2],
  ]);
  expect(result.budget).toMatchObject({ used: 62, hard: 80, overflowed: true });
  expect(result.decisions.find((d) => d.entryId === 'other')).toMatchObject({
    status: 'not_activated',
    reason: 'hard_budget_exceeded',
  });
});
