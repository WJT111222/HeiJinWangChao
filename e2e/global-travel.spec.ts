import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { GameState } from '../src/domain/state';
import type { TurnDraft } from '../src/domain/drafts';
import { inspectedContext } from '../src/services/ai/inspection';
import { arrival, departure, travelReply } from '../src/tests/fixtures/globalTravel';
import { variableReply } from '../src/tests/fixtures/variableReply';
import { waitForCommittedTurn } from './helpers/gameLayout';
import { loadGameReader } from './helpers/gameReader';
import { expect, test } from './helpers/test';

// Both story zones differ from the browser. The flight crosses midnight on its departure clock.
test.use({ timezoneId: 'Pacific/Honolulu' });
const start = '2026-12-20T13:50:00+08:00';
const midnight = '2026-12-21T00:00:00+08:00';
const lunch = '2026-12-20T11:00:00-08:00';
const home = { at: '2026-12-21T15:00:00+08:00', locationId: 'beijing', timeZone: 'Asia/Shanghai', elapsedSeconds: 43200 };
const itinerary = [
  { action: '核对去洛杉矶的行程，在北京登机出发。', story: '十分钟后，林舟从北京出发。行程单上写着目的地洛杉矶。',
    at: departure, locationId: 'beijing', timeZone: home.timeZone, seconds: 600, reply: travelReply(departure) },
  { action: '在飞往洛杉矶的机舱中休息十小时。', story: '机舱里灯光暗了下来，十小时后飞机仍在途中。',
    at: midnight, locationId: 'cabin', timeZone: home.timeZone, seconds: 36000, reply: travelReply(midnight, 'cabin') },
  { action: '继续飞行两小时，降落后走出航站楼。', story: '又经过两小时，林舟正式抵达洛杉矶。',
    ...arrival, seconds: 7200, reply: travelReply({ ...arrival, elapsedSeconds: 7200 }, 'la') },
  { action: '在洛杉矶逛一小时书店，再考虑回北京的计划。', story: '林舟在洛杉矶的书店度过了一小时，想起了回北京的计划。',
    at: lunch, locationId: 'la', timeZone: arrival.timeZone, seconds: 3600, reply: travelReply(lunch) },
  { action: '乘航班返回北京。', story: '经过十二小时，林舟已经抵达北京。',
    ...home, seconds: 43200, reply: travelReply(home, 'beijing') },
];

const books = ['01_worldview.md', '02_modern_underworld.md', '03_global_worldview.md', '04_global_modern_underworld.md']
  .map(name => readFileSync('prompts/worldbooks/heijin/' + name, 'utf8').trim());
const stages = ['story', 'entities', 'variables', 'world'];
type Request = { stage: string; matches: number[]; context: Record<string, unknown> };

async function startGame(page: Page, recovery = false) {
  const calls: Request[] = [];
  const mock = { story: '', variables: '', failWorld: false };
  // Intercept only this synthetic provider's transport. Browser caching stays enabled across reloads.
  await page.context().exposeFunction('travelProvider', (body: string) => {
    const { model: stage, messages } = JSON.parse(body);
    const text = messages.map((message: { content: string }) => message.content).join('\n');
    const context = inspectedContext(messages);
    if (!context) throw Error('找不到出站上下文');
    calls.push({ stage, context, matches: books.map(book => text.split(book).length - 1) });
    if (stage === 'world' && mock.failWorld) return null;
    const content = stage === 'story'
      ? '<thinking>按已发生的旅程叙述。</thinking><正文>' + mock.story + '</正文><短期记忆>' + mock.story + '</短期记忆><变量规划>[]</变量规划>'
      : stage === 'entities' ? '<接触者>[]</接触者>' + variableReply({ commands: [] })
      : stage === 'variables' ? mock.variables
      : JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] });
    return content;
  });
  await page.context().addInitScript(() => {
    const native = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (!String(input).startsWith('https://travel.mock.invalid/')) return native(input, init);
      if (init?.method === 'GET') return Response.json({ data: [] });
      const content = await Reflect.get(window, 'travelProvider')(String(init?.body));
      // A rejection needs explicit continuation, unlike a transient 5xx with its own retry.
      if (content === null) return new Response('mock request rejected', { status: 400 });
      return Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] });
    };
  });
  await page.goto('/prompts/manifest.json');
  await page.evaluate(async ({ at, edition }) => {
    const [{ SaveRepository }, { seedTravel }, { talentAi }, { saveAiConfig }, { CredentialVault }, { settingsKey }] =
      await Promise.all(['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/globalTravel.ts',
        '/src/tests/fixtures/talentAi.ts', '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts',
        '/src/ui/settings/model.ts'].map(path => import(path)));
    const { config, settings } = talentAi('openai');
    config.channels[0].baseUrl = 'https://travel.mock.invalid/v1';
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(config.channels[0].id, 'synthetic-travel-key');
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    const repo = await SaveRepository.open();
    try { await seedTravel(repo, at, edition); } finally { repo.close(); }
  }, { at: recovery ? departure : start, edition: recovery ? 'v2' : 'v3' });
  if (recovery) await loadGameReader(page, () => page.goto('/#game/save-a'));
  return { calls, mock };
}

// Drive the real four-stage workflow on this browser's origin, independent of React progress
// rendering. The reader reopens the persisted save after every commit, including after refresh.
async function advance(page: Page, action: string) {
  const result = await page.evaluate(async action => {
    if (location.hash) {
      const left = new Promise<void>(resolve => window.addEventListener('hashchange', () => resolve(), { once: true }));
      location.hash = '';
      await left;
    }
    const paths = ['/src/services/storage/saveRepository.ts', '/src/workflows/turnCoordinator.ts',
      '/src/services/ai/configuration.ts', '/src/services/ai/credentials.ts', '/src/ui/settings/model.ts'];
    const [{ SaveRepository }, { TurnCoordinator }, { readAiConfig }, { CredentialVault }, { settingsKey, SettingsSchema }] =
      await Promise.all(paths.map(path => import(path)));
    const repo = await SaveRepository.open(), runner = new TurnCoordinator(repo);
    try {
      const { draft, instance } = await repo.loadGame('save-a');
      const bound = await repo.bindTurnAction(draft, action, true, true, true, instance);
      const generated = await runner.generate({ draft: bound, expectedInstance: instance, config: readAiConfig(localStorage),
        vault: new CredentialVault(sessionStorage, localStorage), settings: SettingsSchema.parse(JSON.parse(localStorage.getItem(settingsKey)!)) });
      if (generated.status !== 'complete') throw Error('旅程候选不完整');
      const { replayed } = await repo.commitTurn({ draft: generated.draft, nextAction: '', useVariableStage: true,
        useWorldStage: true, useEntityStage: true }, instance);
      return { replayed, skipped: generated.skipped };
    } finally { runner.dispose(); repo.close(); }
  }, action);
  expect(result).toEqual({ replayed: false, skipped: [] });
}

async function read(page: Page): Promise<{ state: GameState; draft: TurnDraft; edition: string; instance: string | null }> {
  return page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try {
      const { state, draft, instance } = await repo.loadGame('save-a');
      return { state, draft, instance, edition: await repo.readOfficialEdition('save-a', instance) };
    } finally { repo.close(); }
  });
}

async function send(page: Page, action: string) {
  await page.locator('#player-input').fill(action);
  await page.getByRole('button', { name: '发送', exact: true }).click();
}

async function scene(page: Page, at: string, name: string) {
  const header = page.locator('header[aria-label="城市与当前场景"]');
  const shown = await header.evaluate(element => ({
    at: element.querySelector('time')?.getAttribute('datetime'), time: element.querySelector('time')?.textContent,
    where: element.querySelector('.where')?.textContent, date: element.textContent,
    city: element.querySelector('.mobile-seal, .bar-city h1')?.textContent,
  }));
  expect(shown.at).toBe(at);
  expect(shown.time).toBe(at.slice(11, 16));
  expect(shown.where).toContain(name);
  expect(shown.date).toContain(at.startsWith('2026-12-20') ? '2026/12/20 星期日' : '2026/12/21 星期一');
  expect(shown.city).toBe((page.viewportSize()?.width ?? 0) > 900 ? '北京' : '京');
}

async function portable(page: Page) {
  return page.evaluate(async () => {
    const [{ SaveRepository }, { serializeBackup, parseBackup }] = await Promise.all([
      '/src/services/storage/saveRepository.ts', '/src/services/storage/backup.ts',
    ].map(path => import(path)));
    const source = await SaveRepository.open(), target = await SaveRepository.open('travel-import');
    try {
      const encoded = await serializeBackup(await source.exportBackup(['save-a']), 'travel-test');
      const { entries, checksum } = await parseBackup(encoded);
      if (entries.length !== 1 || !entries[0].ok) throw Error('旅行备份无法解析');
      const match = await target.compareBackup(entries[0]);
      await target.importBackup(entries[0], match.confirmation);
      const { state, draft, instance } = await target.loadGame('save-a');
      return { checksum, kind: match.kind, state, draft, instance, edition: await target.readOfficialEdition('save-a', instance) };
    } finally { target.close(); source.close(); }
  });
}

async function rewind(page: Page, historyTurn?: number) {
  return page.evaluate(async turn => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    try {
      if (turn === undefined) {
        const { state, draft } = await repo.loadGame('save-a');
        return await repo.undoTurn({ saveId: 'save-a', expectedRevision: state.revision, expectedDraft: draft, operationId: 'undo-trip' });
      }
      const { nodes } = await repo.history.list('save-a');
      const node = nodes.find((row: { turnNumber: number }) => row.turnNumber === turn);
      const preview = await repo.history.preview('save-a', node);
      return await repo.history.restore(preview.confirmation, '看看机舱里的航线图。', true, true);
    } finally { repo.close(); }
  }, historyTurn);
}

test('北京往返洛杉矶同档五回合，跨日回拨、签到与账本、异库导入和刷新',
  { tag: ['@core', '@ui-webkit'] }, async ({ page }, info) => {
    const { calls, mock } = await startGame(page);
    const initial = await read(page);
    const states = [initial.state];
    for (const [index, leg] of itinerary.entries()) {
      const before = states[index];
      mock.story = leg.story;
      mock.variables = leg.reply;
      await advance(page, leg.action);
      if (!index) await loadGameReader(page, () => page.goto('/#game/save-a'));
      else await page.evaluate(() => { location.hash = 'game/save-a'; });
      await waitForCommittedTurn(page, index + 2);
      const saved = await read(page), { state } = saved;
      expect(saved).toMatchObject({ instance: initial.instance, edition: 'v3', draft: { userInput: '' } });
      expect(state).toMatchObject({ turnNumber: index + 2, revision: before.revision + 1, openingCityId: 'beijing',
        worldClock: leg.at, timeZone: leg.timeZone, protagonist: { locationId: leg.locationId } });
      const elapsed = (Date.parse(state.worldClock) - Date.parse(before.worldClock)) / 1000;
      expect(elapsed).toBe(leg.seconds);
      expect(state.journal.slice(0, -1)).toEqual(before.journal);
      expect(state.journal.at(-1)).toMatchObject({ playerAction: leg.action, story: { narrative: leg.story },
        scene: { worldClock: before.worldClock, timeZone: before.timeZone, locationId: before.protagonist.locationId },
        settlement: { variables: { skipped: [] } } });
      expect(state.memories.short.at(-1)?.createdAtGameTime).toBe(leg.at);
      expect(state.events).toEqual(initial.state.events);
      expect(state.economy.currencies).toEqual(initial.state.economy.currencies);
      expect(state.economy.balances).toEqual({ CNY: { cash: 10000, onlineBalance: index >= 2 ? 20500 : 20000 },
        USD: { cash: 4321, onlineBalance: 8765 } });
      expect(Object.values(state.economy.incomes)).toMatchObject(index < 2 ? [] :
        [{ receivedAt: arrival.at, amount: 500, currencyId: 'CNY', account: 'onlineBalance' }]);
      expect(state.system?.tasks[0].status).toBe(index < 2 ? 'active' : 'completed');
      expect(state.system?.records.filter(row => row.kind === 'completed')).toHaveLength(index < 2 ? 0 : 1);
      expect(state.system?.records.filter(row => row.source === 'periodic')).toHaveLength(index < 4 ? 0 : 1);
      expect(state.system?.stats.find(stat => stat.id === 'points')?.value).toBe([30, 30, 37, 37, 40][index]);
      const requests = calls.slice(index * 4);
      expect(requests.map(row => row.stage)).toEqual(stages);
      for (const { stage, matches, context } of requests) {
        const basis = stage === 'world' ? state : before;
        expect(matches).toEqual([0, 0, 1, 1]);
        expect(context.OPENING_CITY).toMatchObject({ name: '北京' });
        expect(context.CURRENT_TIME).toEqual({ worldClock: basis.worldClock, timeZone: basis.timeZone,
          utcOffset: basis.worldClock.slice(-6), worldWeekday: basis.worldClock.startsWith('2026-12-20') ? '星期日' : '星期一' });
        expect(context.SAVE_STATE).toMatchObject({ worldClock: basis.worldClock, timeZone: basis.timeZone,
          protagonist: { locationId: basis.protagonist.locationId } });
      }
      expect(requests[0].context.TIME_PREFLIGHT).toMatchObject({ from: before.worldClock,
        calendar: { fromWeekday: index === 2 ? '星期一' : '星期日' } });
      expect(requests[3].context.TIME_WINDOW).toMatchObject({ from: before.worldClock, to: leg.at });
      await scene(page, leg.at, state.locations[leg.locationId].name);
      states.push(state);
      if (index === 2) {
        expect(Date.parse(state.worldClock) - Date.parse(states[1].worldClock)).toBe(43200000);
        const copy = await portable(page);
        expect(copy.instance).not.toBe(initial.instance);
        expect(copy).toMatchObject({ kind: 'new', checksum: 'valid', edition: 'v3' });
        expect(copy.state).toEqual(state);
        expect(copy.draft).toEqual({ ...saved.draft, draftRevision: saved.draft.draftRevision + 1 });
        await loadGameReader(page, () => page.reload());
        expect(await read(page)).toEqual(saved);
        await scene(page, arrival.at, '洛杉矶');
      }
    }
    expect(calls).toHaveLength(20);
    await info.attach('travel.json', { contentType: 'application/json', body: JSON.stringify(states.map(state => ({
      turn: state.turnNumber, clock: state.worldClock, timeZone: state.timeZone, location: state.protagonist.locationId,
      balances: state.economy.balances, rewards: state.system?.records,
    })), null, 2) });
  });

test('同档五回合关页重开，撤回到洛杉矶并从历史恢复至机舱',
  { tag: ['@core', '@ui-webkit'] }, async ({ page, context }) => {
    const { calls, mock } = await startGame(page);
    const states = [(await read(page)).state];
    for (const leg of itinerary) {
      mock.story = leg.story;
      mock.variables = leg.reply;
      await advance(page, leg.action);
      const { state } = await read(page);
      expect(state).toMatchObject({ worldClock: leg.at, timeZone: leg.timeZone, protagonist: { locationId: leg.locationId } });
      states.push(state);
    }
    await page.close();
    const reopened = await context.newPage();
    await loadGameReader(reopened, () => reopened.goto('/#game/save-a'));
    expect((await read(reopened)).state).toEqual(states[5]);
    await scene(reopened, home.at, '北京');
    const undo = await rewind(reopened);
    expect(undo.state).toEqual({ ...states[4], revision: states[5].revision + 1, updatedAt: undo.state.updatedAt });
    expect(undo.input).toBe(itinerary[4].action);
    const restored = await rewind(reopened, states[2].turnNumber);
    expect(restored.state).toEqual({ ...states[2], revision: undo.state.revision + 1, updatedAt: restored.state.updatedAt });
    await loadGameReader(reopened, () => reopened.reload());
    expect(await read(reopened)).toMatchObject({ edition: 'v3', state: restored.state, draft: { userInput: '看看机舱里的航线图。' } });
    await scene(reopened, midnight, '机舱');
    expect(calls).toHaveLength(20);
  });

test('到达耗时矛盾及场外失败均不预结算，刷新只续缺失阶段，撤回还原出发地',
  { tag: ['@core', '@ui-webkit'] }, async ({ page }) => {
    const { calls, mock } = await startGame(page, true);
    const base = await read(page);
    const spend = 'add economy.balances[USD].cash = -250';
    mock.story = '十二小时后，林舟正式抵达洛杉矶，付了两美元五十美分的现金。';
    mock.variables = travelReply({ ...arrival, elapsedSeconds: 36000 }, 'la', spend);
    await send(page, '搭乘从北京出发的航班前往洛杉矶。');
    const retry = page.locator('.composer-workflow-action[data-kind="continue"]');
    await expect(retry).toBeEnabled();
    const failed = await read(page);
    expect(failed.state).toEqual(base.state);
    expect(failed.draft.stageStatus).toMatchObject({ story: 'ready', entities: 'ready', variables: 'failed' });
    expect(failed.draft.failures.at(-1)).toMatchObject({ stage: 'variables', errorCode: 'time_data' });
    expect(calls.map(row => row.stage)).toEqual(stages.slice(0, 3));
    await loadGameReader(page, () => page.reload());
    expect(await read(page)).toEqual(failed);
    mock.variables = travelReply(arrival, 'la', spend);
    mock.failWorld = true;
    await retry.click();
    await expect(retry).toHaveAccessibleName('继续生成场外与网络');
    const pending = await read(page);
    expect(pending.state).toEqual(base.state);
    expect(pending.draft.stageStatus).toMatchObject({ variables: 'ready', world: 'failed' });
    expect(calls.map(row => row.stage)).toEqual(['story', 'entities', 'variables', 'variables', 'world']);
    expect(pending.draft.variables?.result.commands).toMatchObject([
      { type: 'SetWorldClock', worldClock: arrival.at, arrival: { locationId: 'la', timeZone: arrival.timeZone, elapsedSeconds: 43200 } },
      { type: 'UpdateProtagonist', changes: { locationId: 'la' } }, { type: 'SpendFunds', amount: 250 },
    ]);
    await loadGameReader(page, () => page.reload());
    expect(await read(page)).toEqual(pending);
    mock.failWorld = false;
    await retry.click();
    await waitForCommittedTurn(page, 2);
    const { state, edition } = await read(page);
    expect(edition).toBe('v2');
    expect(state).toMatchObject({ timeZone: arrival.timeZone, worldClock: arrival.at, protagonist: { locationId: 'la' },
      economy: { balances: { CNY: { cash: 10000, onlineBalance: 20500 }, USD: { cash: 4071, onlineBalance: 8765 } } } });
    expect(state.journal[1].story).toEqual(failed.draft.story);
    expect(Object.values(state.economy.incomes)).toHaveLength(1);
    expect(calls.map(row => row.stage)).toEqual(['story', 'entities', 'variables', 'variables', 'world', 'world']);
    for (const row of calls) expect(row.matches).toEqual([1, 1, 0, 0]);
    const undo = await rewind(page);
    expect(undo.state).toEqual({ ...base.state, revision: state.revision + 1, updatedAt: undo.state.updatedAt });
    await loadGameReader(page, () => page.reload());
    expect(await read(page)).toMatchObject({ state: undo.state, edition: 'v2' });
    await scene(page, departure, '北京');
  });

test('东京待定开局首次结算取得日元，设备时区不干预夏令时和非整点偏移',
  { tag: ['@core', '@ui-webkit'] }, async ({ page }) => {
    await page.goto('/prompts/manifest.json');
    const result = await page.evaluate(async () => {
      const [{ buildCreationState, newCreation }, { defaultSettings }, { createTurnDraft, rerollStory }, { settleTurn },
        { parseStoryEnvelope }, { openingTimeSelection, pendingOpeningClock }, { matchesTimeZone, formatInstant, resolveWallTime }] =
        await Promise.all(['/src/ui/creation/model.ts', '/src/ui/settings/model.ts', '/src/domain/drafts.ts',
          '/src/domain/turnCommit.ts', '/src/services/validation/aiOutputs.ts', '/src/domain/openingTime.ts',
          '/src/domain/localTime.ts'].map(path => import(path)));
      const settings = defaultSettings();
      settings.prompts.actionOptions = settings.runtime.useVariableStage = false;
      const state = buildCreationState({ ...newCreation(), saveId: 'save-a', city: 'custom', cityConfirmed: true,
        customProfession: '摄影师', person: { name: '林舟', age: '28', gender: '女性', appearance: '', personality: '' },
        customCity: { id: 'geo-gn-1850147', name: '東京', region: 'JP', geography: { source: 'geonames', dataVersion: '3.0.2',
          country: { code: 'JP', name: '日本' }, timeZone: 'Asia/Tokyo' } } }, settings);
      const startAt = '2026-12-21T00:05:00+09:00';
      const guide = JSON.stringify([{ group: 'time', subjectHint: 'time:opening', observedFact: { startAt, endAt: startAt } }]);
      const envelope = parseStoryEnvelope('<正文>林舟收起相机。</正文><短期记忆>林舟收起相机。</短期记忆><变量规划>' +
        guide + '</变量规划>', 'opening', settings, 1, true, true, true, [], false, state.timeZone);
      const draft = rerollStory(createTurnDraft('save-a', 0, 'first', 'opening', '', false, false, false), envelope.story);
      const settled = settleTurn(state, draft, state.updatedAt);
      const ny = 'America/New_York';
      return { pending: state.worldClock === pendingOpeningClock && !state.openingCityProfile.geography.currencySuggestion,
        at: settled.worldClock, zone: settled.timeZone, weekday: openingTimeSelection(state, draft).weekday,
        currency: settled.economy.currencies.JPY, balances: settled.economy.balances,
        gap: matchesTimeZone('2026-03-08T02:30:00-05:00', ny),
        fold: ['-04:00', '-05:00'].map(offset => matchesTimeZone('2026-11-01T01:30:00' + offset, ny)),
        ambiguous: resolveWallTime(Date.UTC(2026, 10, 1, 1, 30), ny) === undefined,
        nepal: formatInstant(Date.parse(settled.worldClock), 'Asia/Kathmandu') };
    });
    expect(result).toMatchObject({ pending: true, at: '2026-12-21T00:05:00+09:00', zone: 'Asia/Tokyo', weekday: '星期一',
      currency: { id: 'JPY', precision: 0 }, balances: {}, gap: false, fold: [true, true], ambiguous: true,
      nepal: '2026-12-20T20:50:00+05:45' });
    expect(result.balances).toEqual({});
  });
