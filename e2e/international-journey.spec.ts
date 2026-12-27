import './openingCityTimeZone';
import { readFileSync } from 'node:fs';
import type { Browser, Page } from '@playwright/test';
import type { GameState } from '../src/domain/state';
import type { TurnDraft } from '../src/domain/drafts';
import { officialResources } from '../src/domain/worldbook/mainWorldbook';
import { inspectedContext } from '../src/services/ai/inspection';
import { departure, arrival } from '../src/tests/fixtures/globalTravel';
import { joinFamily } from '../src/tests/fixtures/harem';
import { ask, askTools, chat, mockAssistant, open as openAssistant, results } from './helpers/assistantActions';
import { choose, createCustom } from './helpers/customAssistant';
import { goToCreationStep } from './helpers/creation';
import { goHome, openSettings, openWorkflow, waitForCommittedTurn } from './helpers/gameLayout';
import { loadGameReader } from './helpers/gameReader';
import { openLibrary, openStoredSave } from './helpers/home';
import { confirmCity, openInternational, searchCity } from './helpers/international';
import { beginCityChoice, confirmCreation, finishCityChoice, setupJourney, tokyoOpening,
  type JourneyCall, type JourneyTurn } from './helpers/internationalCreation';
import { cmd, nextTurn, stages } from './helpers/systemFlow';
import { expect, test } from './helpers/test';

const timezoneId = 'Pacific/Honolulu';
test.use({ timezoneId });
const tags = { tag: ['@core', '@ui-webkit'] };
const tokyo = 'geo-gn-1850147';
const books = ['01_worldview.md', '02_modern_underworld.md', '03_global_worldview.md', '04_global_modern_underworld.md']
  .map(file => readFileSync('prompts/worldbooks/heijin/' + file, 'utf8').trim());
type Snapshot<Draft = TurnDraft> = { state: GameState; draft: Draft; instance?: string; edition: string };

async function read(page: Page): Promise<Snapshot>;
async function read(page: Page, saveId: string): Promise<Snapshot<TurnDraft | undefined>>;
async function read(page: Page, saveId?: string) {
  return page.evaluate(async saveId => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open(), id = saveId ?? location.hash.slice('#game/'.length);
    try {
      const saves = await repo.list();
      if (saves.length !== 1 || saves[0].saveId !== id) throw Error('创角未产生唯一存档');
      const { state, draft, instance } = await repo.loadGame(id);
      return { state, draft, instance, edition: await repo.readOfficialEdition(id, instance) };
    } finally { repo.close(); }
  }, saveId);
}

function trackGeography(page: Page) {
  const requests: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/geography/')) requests.push(path);
  });
  return requests;
}

function outbound(calls: JourneyCall[], city: string, edition: 'v2' | 'v3', expected = stages) {
  expect(calls.map(call => call.model)).toEqual(expected);
  return calls.map(({ messages }) => {
    const text = messages.map(message => message.content).join('\n');
    const matches = books.map(book => text.split(book).length - 1);
    expect(matches).toEqual(edition === 'v2' ? [1, 1, 0, 0] : [0, 0, 1, 1]);
    const first = edition === 'v2' ? 0 : 2;
    expect(text.indexOf(books[first])).toBeLessThan(text.indexOf(books[first + 1]));
    const context = inspectedContext(messages);
    if (!context) throw Error('实际请求缺少游戏上下文');
    expect(context.OPENING_CITY).toMatchObject({ name: city });
    expect(text).not.toMatch(/\/geography\/|geo-gn-(?:2643743|3448439|5128581)|"currencyData"|"aliasIndex"/);
    return context;
  });
}

async function review(page: Page, city: string, timeZone: string, version: string) {
  const card = page.locator('.creation-review-city');
  await expect(card).toBeVisible();
  await expect(card.locator('dt:text-is("城市") + dd')).toHaveText(city);
  await expect(card.locator('dt:text-is("开局地域") + dd')).toHaveText(city === '北京' ? '中国开局' : '国际开局');
  await expect(card.locator('dt:text-is("城市时区") + dd')).toHaveText(timeZone);
  await expect(card.locator('dt:text-is("官方世界书") + dd')).toContainText(version);
  const draft = await page.evaluate(() => JSON.parse(localStorage.getItem('heijin.creation.v2')!));
  expect(draft).toMatchObject({ clockMode: 'local', openingTimePending: true, step: 6 });
  return draft.saveId as string;
}

async function scene(page: Page, state: GameState) {
  const header = await page.locator('header[aria-label="城市与当前场景"]').evaluate(element => ({
    at: element.querySelector('time')?.getAttribute('datetime'),
    time: element.querySelector('time')?.textContent,
    place: element.querySelector('.where b, .where .name')?.textContent,
    background: element.closest('.game-layout.city-night')?.getAttribute('data-city'),
    city: element.querySelector('.mobile-seal, .bar-city h1')?.textContent,
    date: element.textContent,
  }));
  expect(header.at).toBe(state.worldClock);
  expect(header.time).toBe(state.worldClock.slice(11, 16));
  expect(header.place).toBe(state.locations[state.protagonist.locationId].name);
  const weekdays: Record<string, string> = { '20': '星期日', '21': '星期一', '22': '星期二' };
  const day = state.worldClock.slice(8, 10);
  expect(header.date).toContain('2026/12/' + day + ' ' + weekdays[day]);
  const international = state.openingCityId === tokyo;
  expect(header.background).toBe(international ? 'custom' : 'bj');
  expect(header.city).toBe((page.viewportSize()?.width ?? 0) <= 900
    ? international ? 'T' : '京' : international ? 'Tokyo' : '北京');
}

async function selectBook(page: Page, from: 'v2' | 'v3', to: 'v2' | 'v3') {
  await openSettings(page);
  await page.getByRole('button', { name: /^世界书/ }).click();
  const panel = page.getByRole('region', { name: '内置主世界书' });
  const book = (id: string) => panel.getByRole('button', { name: id === 'v2' ? 'V2.0 · 现代中国' : 'V3.0 · 全球篇', exact: true });
  await expect(book(from)).toHaveAttribute('aria-pressed', 'true');
  await book(to).click();
  await expect(book(to)).toHaveAttribute('aria-pressed', 'true');
  await expect(book(from)).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '关闭资料界面' }).click();
  await expect(panel).toHaveCount(0);
}

test('开局对象时钟只采用 at，初始化一次并在刷新后保留', { tag: '@core' }, async ({ page }) => {
  const clock = { at: '2024-07-15T07:20:00+08:00', timeZone: 'Asia/Shanghai', locationId: 'shanghai', elapsedSeconds: 4500 };
  const story = '北京站里，林舟和陈宁核对车票，钱包里还有一百元现金。';
  const mock = await setupJourney(page, 'day', {
    story, contacts: ['ning'],
    entities: [cmd('npc[ning]', { kind: 'ordinary', identityKey: 'identity-ning', name: '陈宁', aliases: [], skills: [],
      onScene: true, locationId: 'beijing', affinity: 0, relationshipText: '朋友', memories: [], knownInformation: [] })],
    variables: [
      cmd('opening.initialState', { balances: [{ account: { currencyId: 'CNY', kind: 'cash' }, amount: 10000 }] }),
      cmd('worldClock', clock),
      cmd('items[ticket]', { name: '车票', category: 'document', quantity: 1, conditionText: '完好', ownerRef: { kind: 'protagonist', id: 'protagonist' } }),
    ],
  });
  await beginCityChoice(page);
  await page.getByRole('radio', { name: '北京', exact: true }).check();
  await finishCityChoice(page);
  await confirmCreation(page);
  const saved = await read(page);
  expect(saved.state).toMatchObject({ revision: 1, turnNumber: 1, worldClock: clock.at, openingCityId: 'beijing', timeZone: 'Asia/Shanghai',
    protagonist: { locationId: 'beijing' }, npc: { ning: { name: '陈宁' } }, items: { ticket: { name: '车票', quantity: 1 } },
    economy: { balances: { CNY: { cash: 10000 } } }, journal: [{ scene: { worldClock: clock.at }, story: { narrative: story } }] });
  expect(saved.state.locations).not.toHaveProperty('shanghai');
  expect(inspectedContext(mock.calls[3].messages)?.TIME_WINDOW).toEqual({ from: clock.at, to: clock.at });
  await loadGameReader(page, () => page.reload());
  await waitForCommittedTurn(page, 1);
  expect(await read(page)).toEqual(saved);
  expect(mock.calls.map(call => call.model)).toEqual(stages);
});

test('中国开局从北京赴洛杉矶，后宫档案、开局背景和 V2.0 保持不变', tags, async ({ page }) => {
  const requests = trackGeography(page);
  const mock = await setupJourney(page, 'day', {
    story: '北京机场里，林舟与陈宁决定一起生活。下午两点，两人在登机口挥手告别。',
    contacts: ['ning'],
    entities: [
      cmd('npc[ning]', { kind: 'ordinary', identityKey: 'identity-ning', name: '陈宁', age: 28, gender: 'female',
        aliases: [], skills: [], onScene: true, locationId: 'beijing', affinity: 30, relationshipText: '恋人', memories: [], knownInformation: [] }),
      cmd('harem.changes', [joinFamily('ning', 100)]),
    ],
    variables: [cmd('worldClock', '2026-12-20T13:50:00+08:00'), cmd('worldClock', departure),
      cmd('opening.initialState', { balances: [{ account: { currencyId: 'CNY', kind: 'cash' }, amount: 10000 }] })],
  });
  await beginCityChoice(page);
  await expect(page.getByRole('button', { name: '中国开局', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('radio', { name: '北京', exact: true }).check();
  await finishCityChoice(page);
  const saveId = await review(page, '北京', 'Asia/Shanghai', 'V2.0');
  expect(mock.calls).toEqual([]);
  await confirmCreation(page);
  const start = await read(page);
  expect(start).toMatchObject({ edition: 'v2', state: { saveId, openingCityId: 'beijing', timeZone: 'Asia/Shanghai',
    worldClock: departure, turnNumber: 1, economy: { balances: { CNY: { cash: 10000 } } },
    harem: { members: { ning: { identityKey: 'identity-ning', changes: [{ to: 100 }] } } } } });
  expect(start.state.pureLove).toBeUndefined();
  const [story] = outbound(mock.calls, '北京', 'v2');
  expect(story.OPENING_TIME).toMatchObject({ status: 'pending', timeZone: 'Asia/Shanghai' });
  await scene(page, start.state);
  mock.turn = {
    story: '十二小时后，林舟抵达洛杉矶。当地时间仍是十二月二十日上午十点。',
    entities: [cmd('locations[la]', { name: '洛杉矶' })],
    variables: [cmd('worldClock', arrival), cmd('protagonist.locationId', 'la')],
  };
  await nextTurn(page, 2, '乘航班从北京飞往洛杉矶。');
  const landed = await read(page);
  expect(landed).toMatchObject({ edition: 'v2', instance: start.instance, state: { turnNumber: 2, openingCityId: 'beijing',
    worldClock: arrival.at, timeZone: arrival.timeZone, protagonist: { locationId: 'la' } } });
  expect(Date.parse(landed.state.worldClock) - Date.parse(start.state.worldClock)).toBe(43200000);
  expect(landed.state.economy).toEqual(start.state.economy);
  expect(landed.state.harem).toEqual(start.state.harem);
  const world = outbound(mock.calls.slice(4), '北京', 'v2')[3];
  expect(world.TIME_WINDOW).toMatchObject({ from: departure, to: arrival.at });
  await scene(page, landed.state);
  expect(requests).toEqual([]);
});

test('首次开局草稿写入失败后改选 V3.0，重试只打开原 V2.0 档，主动切换后才生成', tags, async ({ page }) => {
  // Two confirmations, a settings change and a full workflow, as in action-workflow.spec.ts.
  test.setTimeout(60000);
  const mock = await setupJourney(page, 'day', {
    story: '北京站的钟指向下午两点，林舟翻开了旅行手册。',
    variables: [cmd('worldClock', '2026-12-20T13:50:00+08:00'), cmd('worldClock', departure)],
  });
  await beginCityChoice(page);
  await page.getByRole('radio', { name: '北京', exact: true }).check();
  await finishCityChoice(page);
  const saveId = await review(page, '北京', 'Asia/Shanghai', 'V2.0');
  // Fail only the first draft write. The save and control record use the real database.
  await page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const prototype = SaveRepository.prototype, saveDraft = prototype.saveDraft;
    prototype.saveDraft = async function () {
      prototype.saveDraft = saveDraft;
      throw Error('模拟首次开局草稿写失败');
    };
  });
  const confirm = page.getByRole('button', { name: '确认并创建存档', exact: true });
  await confirm.click();
  await expect(page.getByText(/模拟首次开局草稿写失败/)).toBeVisible();
  const reminder = page.getByRole('complementary', { name: '助手故障提醒' });
  await expect(reminder).toBeVisible();
  const navigation = page.getByRole('navigation', { name: '角色创建步骤' });
  const [rail, notice, footer] = await Promise.all([navigation.boundingBox(), reminder.boundingBox(), confirm.boundingBox()]);
  expect(rail!.y + rail!.height).toBeLessThanOrEqual(notice!.y);
  expect(notice!.y + notice!.height).toBeLessThanOrEqual(footer!.y);
  const interrupted = await read(page, saveId);
  expect(interrupted).toMatchObject({ edition: 'v2', state: { saveId, turnNumber: 0, journal: [] } });
  expect(interrupted.draft).toBeUndefined();
  expect(mock.calls).toEqual([]);

  await page.getByRole('button', { name: '修改城市与世界', exact: true }).click();
  await page.getByRole('radio', { name: '全球版 V3.0', exact: true }).check();
  await goToCreationStep(page, 6);
  expect(await review(page, '北京', 'Asia/Shanghai', 'V3.0')).toBe(saveId);
  await confirm.click();
  await expect(page.getByText(/当前存档已绑定 V2\.0/)).toBeVisible();
  await expect(page.getByTestId('story-reader')).toBeVisible();
  const opened = await read(page);
  expect(opened.state).toEqual(interrupted.state);
  expect(opened).toMatchObject({ edition: 'v2', instance: interrupted.instance,
    draft: { turnKind: 'opening', draftRevision: 0, storyRevision: 0, stageStatus: { story: 'pending' } } });
  expect(mock.calls).toEqual([]);

  await selectBook(page, 'v2', 'v3');
  await openWorkflow(page);
  const generate = page.getByRole('button', { name: '自动生成开局', exact: true });
  await expect(generate).toBeEnabled();
  expect(mock.calls).toEqual([]);
  await generate.click();
  await waitForCommittedTurn(page, 1);
  const settled = await read(page);
  expect(settled).toMatchObject({ edition: 'v3', instance: interrupted.instance, state: { saveId, turnNumber: 1,
    openingCityId: 'beijing', worldClock: departure, journal: [{ story: { narrative: mock.turn.story } }] } });
  outbound(mock.calls, '北京', 'v3');
});

async function verifyBackup(page: Page, browser: Browser, isMobile: boolean, original: Snapshot) {
  await goHome(page);
  const ticket = page.locator(isMobile ? '.mh-ticket[data-city=custom]' : '.save-card[data-city=custom]');
  await expect(ticket.locator(isMobile ? '.mh-to span' : '.thumb .city')).toHaveText('Tokyo');
  const downloading = page.waitForEvent('download');
  const source = isMobile ? page.getByRole('main', { name: '游戏首页与存档馆' }) : ticket;
  await source.getByRole('button', { name: '导出备份', exact: true }).click();
  const download = await downloading;
  const file = await download.path(), raw = readFileSync(file, 'utf8');
  expect(download.suggestedFilename()).toMatch(/\.heijin\.json$/);
  expect(JSON.parse(raw)).toMatchObject({ format: 'heijin-backup', version: 10, checksum: expect.stringMatching(/^sha256:/),
    saves: [{ officialEdition: 'v3', state: { saveId: original.state.saveId, turnNumber: 5 } }] });
  expect(raw).not.toMatch(/system-flow-mock|"clockMode"|"cityDraft"|"manualCityDraft"/);

  // Separate browser storage, including both IndexedDB databases. Share only the read-notice preference.
  const origin = new URL(page.url()).origin;
  const notice = await page.evaluate(() => {
    const name = 'heijin.notices.hidden-on.v1';
    return { name, value: localStorage.getItem(name)! };
  });
  const other = await browser.newPage({ baseURL: origin, timezoneId, viewport: page.viewportSize(), isMobile, hasTouch: isMobile,
    storageState: { cookies: [], origins: [{ origin, localStorage: [notice] }] } });
  try {
    const requests = trackGeography(other);
    const posts: string[] = [];
    other.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
    await other.route(url => url.origin !== origin, route => route.abort());
    await other.goto('/');
    await openLibrary(other);
    const dialog = other.locator('.backup-import-dialog');
    const chooser = isMobile ? other.waitForEvent('filechooser') : undefined;
    await other.getByRole('button', { name: '导入备份', exact: true }).click();
    if (chooser) await (await chooser).setFiles(file);
    else await dialog.locator('input[type=file]').setInputFiles(file);
    await expect(dialog.locator('.bk-tag')).toHaveText('新存档');
    await expect(dialog).toContainText('第 5 回合');
    await dialog.getByRole('button', { name: '导入存档' }).click();
    await expect(dialog).toHaveCount(0);
    await openStoredSave(other, original.state.title);
    await waitForCommittedTurn(other, 5);
    const imported = await read(other);
    expect(imported.instance).not.toBe(original.instance);
    expect(imported.edition).toBe(original.edition);
    expect(imported.state).toEqual(original.state);
    expect(imported.draft).toEqual({ ...original.draft, draftRevision: original.draft.draftRevision + 1 });
    await scene(other, imported.state);
    expect(posts).toEqual([]);
    expect(requests).toEqual([]);
  } finally { await other.close(); }
}

const boarding = '2026-12-21T00:30:00+09:00';
const landing = { ...arrival, at: '2026-12-20T18:30:00-08:00', elapsedSeconds: 39600 };
const overnight = '2026-12-21T00:30:00-08:00';
const beijing = { locationId: 'beijing', timeZone: 'Asia/Shanghai', at: '2026-12-22T04:30:00+08:00', elapsedSeconds: 43200 };

function familyDeparture(state: GameState): JourneyTurn {
  const segmentId = state.pureLove!.activeSegmentId!;
  const { npcId, identityKey } = state.pureLove!.segments[segmentId];
  const target = { npcId, identityKey, segmentId };
  return {
    story: '过了零点，陈宁和养女小乔一起为林舟庆祝生日。陈宁告诉他医生已确认她怀孕。零点半，林舟走进飞往洛杉矶的机舱。',
    contacts: [npcId, 'jo'],
    entities: [
      cmd('npc[jo]', { identityKey: 'jo-identity', kind: 'ordinary', name: '小乔', age: 8, aliases: [], skills: [],
        onScene: false, locationId: tokyo, affinity: 30, relationshipText: '养女', memories: [], knownInformation: [] }),
      cmd('pureLove.changes', [
        { ...target, op: 'pregnancy', value: { status: 'confirmed', visibility: 'player_known', confirmedAt: boarding } },
        { ...target, op: 'child', childNpcId: 'jo', childIdentityKey: 'jo-identity', kinship: 'adoptive', visibility: 'player_known' },
      ]),
      cmd('locations[cabin]', { name: '机舱' }),
    ],
    variables: [cmd('worldClock', boarding), cmd('protagonist.locationId', 'cabin')],
  };
}

test('东京创角五回合，经洛杉矶返京，冻结重试、生日与家庭、原币兑换、备份和撤回', tags,
  async ({ page, context, browser, isMobile }, info) => {
    // Same budget as the other real-UI creation and multi-turn scenarios in continuous-turns.spec.ts.
    test.setTimeout(120000);
    const requests = trackGeography(page);
    const mock = await setupJourney(page);
    let resumeByAssistant = false;
    const answer = '已核对正式存档和世界书。';
    const assistant = await mockAssistant(page, (_, round) => {
      if (round % 2 === 0) return answer;
      if (resumeByAssistant) return askTools({ id: 'resume', name: 'workflow_resume', args: {} });
      return askTools({ id: 'where', name: 'save_query', args: { view: 'geography' } },
        { id: 'books', name: 'worldbook_list', args: {} }, { id: 'balances', name: 'save_query', args: { view: 'balances' } });
    });
    async function queryAssistant(question = '请读取开局城市、当前位置、当地时间、世界书及各币种余额。') {
      const before = assistant.length;
      await openAssistant(page, isMobile);
      const answers = chat(page).locator('.assistant-answer');
      const answerCount = await answers.count();
      await ask(page, question);
      await expect(answers).toHaveCount(answerCount + 1);
      await expect(chat(page).locator('.assistant-answer').last()).toHaveText(answer);
      expect(assistant).toHaveLength(before + 2);
      if (process.env.GLOBAL_UI_SHOTS && !info.repeatEachIndex && [0, 4, 6, 8].includes(before)) {
        await page.screenshot({ path: process.env.GLOBAL_UI_SHOTS + '/' + info.project.name + '-assistant-journey-' + before + '.png',
          animations: 'disabled', scale: 'css' });
      }
      const data = results(assistant.at(-1)!);
      await chat(page).getByRole('button', { name: '关闭智能助手', exact: true }).click();
      return data;
    }
    async function assistantScene(state: GameState, edition: 'v2' | 'v3', country: string | null, frozen?: 'v2' | 'v3') {
      const [where, books, balances] = await queryAssistant();
      expect(where).toMatchObject({ owner: { saveId: state.saveId, revision: state.revision },
        data: { opening: { scope: 'international', city: { id: tokyo, name: 'Tokyo' }, confirmedGeography: { country: { code: 'JP' } } },
          current: { location: { id: state.protagonist.locationId }, country: country ? { id: country } : null,
            recordedClock: state.worldClock, timeZone: state.timeZone } } });
      expect(books.data).toMatchObject({ boundEdition: edition, books: officialResources(edition).map(bookId => ({ bookId, edition })) });
      if (frozen) expect(books.data.frozenStory).toMatchObject({ edition: frozen });
      expect(balances.data.rows.find((row: { currencyId: string }) => row.currencyId === 'JPY')).toMatchObject({
        precision: 0, accounts: [{ kind: 'cash', status: 'known', minor: state.economy.balances.JPY.cash },
          { kind: 'onlineBalance', status: 'not-established' }],
      });
    }
    await beginCityChoice(page, 'pureLove');
    expect(requests).toEqual([]);
    await openInternational(page);
    await searchCity(page, 'JP', '東京', tokyo);
    await confirmCity(page);
    await page.getByLabel('城市介绍（可选）').fill('车站旁的旧书店每周有一场二手书市。');
    await finishCityChoice(page, 'pureLove');
    const saveId = await review(page, 'Tokyo', 'Asia/Tokyo', 'V3.0');
    expect(mock.calls).toEqual([]);
    expect(requests.length).toBeGreaterThan(0);
    const catalogRequests = [...requests];
    await confirmCreation(page);
    const initial = await read(page);
    expect(initial.state).toMatchObject({ saveId, turnNumber: 1, openingCityId: tokyo, title: '林舟 · Tokyo',
      timeZone: 'Asia/Tokyo', worldClock: '2026-12-20T23:50:00+09:00',
      openingCityProfile: { name: 'Tokyo', intro: '车站旁的旧书店每周有一场二手书市。', geography: {
        country: { code: 'JP' }, admin1: { code: '40' }, timeZone: 'Asia/Tokyo', currencySuggestion: { id: 'JPY', precision: 0 } } },
      protagonist: { name: '林舟', profession: '教师', age: 29, birthDate: { year: 1996, month: 12, day: 21 }, locationId: tokyo },
      relationshipMode: 'pureLove', pureLove: { segments: { 'opening-partner': { status: 'married', origin: 'opening' } } },
      economy: { otherAssets: { watch: { currencyId: 'JPY', estimatedValue: 3000 } } },
      journal: [{ story: { narrative: tokyoOpening.story }, scene: { worldClock: '2026-12-20T23:40:00+09:00' } }] });
    expect(initial.state.harem).toBeUndefined();
    expect(initial.state.openingTimePending).toBeUndefined();
    expect(initial.state.economy.balances).toEqual({ JPY: { cash: 10000 }, USD: { cash: 5000 } });
    expect(initial.edition).toBe('v3');
    const [story, , variables] = outbound(mock.calls, 'Tokyo', 'v3');
    expect(story.OPENING_TIME).toMatchObject({ status: 'pending', timeZone: 'Asia/Tokyo' });
    expect(story.SAVE_STATE).toMatchObject({ worldClock: null });
    expect(story.OPENING_CITY).not.toHaveProperty('currencySuggestion');
    expect(variables.OPENING_CITY).toMatchObject({ currencyWindows: [{ id: 'JPY', precision: 0 }] });
    await scene(page, initial.state);
    await assistantScene(initial.state, 'v3', 'geo-country-JP');
    await openAssistant(page, isMobile);
    await createCustom(page, '旅途记录员', '以存档记录为准。');
    const dialog = chat(page);
    await expect(dialog.locator('.assistant-turn')).toHaveCount(0);
    await dialog.getByRole('button', { name: '关闭智能助手', exact: true }).click();
    await assistantScene(initial.state, 'v3', 'geo-country-JP');
    expect(JSON.stringify(assistant[2])).not.toContain(answer);
    await openAssistant(page, isMobile);
    await choose(page, '使用浮生');
    await expect(dialog.locator('.assistant-answer')).toHaveText(answer);
    await dialog.getByRole('button', { name: '关闭智能助手', exact: true }).click();
    expect(await read(page)).toEqual(initial);
    expect(mock.calls).toHaveLength(4);


    const states = [initial.state];
    async function settled(turn: number, at: string, zone: string, locationId: string, seconds: number, edition = 'v3') {
      const before = states[turn - 2], saved = await read(page), { state } = saved;
      expect(saved).toMatchObject({ instance: initial.instance, edition, draft: { userInput: '' } });
      expect(state).toMatchObject({ saveId, turnNumber: turn, revision: before.revision + 1, openingCityId: tokyo,
        worldClock: at, timeZone: zone, protagonist: { locationId, age: 30 } });
      expect((Date.parse(at) - Date.parse(before.worldClock)) / 1000).toBe(seconds);
      expect(state.openingCityProfile).toEqual(initial.state.openingCityProfile);
      expect(state.economy.otherAssets).toEqual(initial.state.economy.otherAssets);
      expect(state.journal.slice(0, -1)).toEqual(before.journal);
      expect(state.journal.at(-1)).toMatchObject({ story: { narrative: mock.turn.story },
        scene: { worldClock: before.worldClock, timeZone: before.timeZone, locationId: before.protagonist.locationId },
        settlement: { entities: { skipped: [] }, variables: { skipped: [] }, world: { skipped: [] } } });
      expect(state.memories.short.at(-1)?.createdAtGameTime).toBe(at);
      if (turn > 2) expect(state.pureLove).toEqual(states[1].pureLove);
      await scene(page, state);
      states.push(state);
      return saved;
    }

    mock.turn = familyDeparture(initial.state);
    await nextTurn(page, 2, '同家人道别后登机，准备飞往洛杉矶。');
    const flight = await settled(2, boarding, 'Asia/Tokyo', 'cabin', 2400);
    expect(flight.state.pureLove).toMatchObject({
      segments: { 'opening-partner': { pregnancy: { status: 'confirmed', at: boarding, confirmedAt: boarding } } },
      children: [{ parentNpcId: 'companion', childNpcId: 'jo', childIdentityKey: 'jo-identity', kinship: 'adoptive' }],
    });
    expect(flight.state.npc.jo).toMatchObject({ identityKey: 'jo-identity', name: '小乔' });
    expect(flight.state.economy).toEqual(initial.state.economy);
    outbound(mock.calls.slice(4), 'Tokyo', 'v3');
    await assistantScene(flight.state, 'v3', null);

    mock.turn = {
      story: '飞行十一小时后，林舟抵达洛杉矶。当地还是周日傍晚，他用现金付了两美元五十美分车费。',
      entities: [cmd('locations[geo-country-US]', { name: '美国' }), cmd('locations[la]', { name: '洛杉矶', parentId: 'geo-country-US' })],
      variables: [cmd('worldClock', landing), cmd('protagonist.locationId', 'la'), 'add economy.balances[USD].cash = -250'],
      failWorld: true,
    };
    await page.getByLabel('你的行动', { exact: true }).fill('抵达洛杉矶后搭车进城。');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    const resume = page.locator('.composer-workflow-action[data-kind="continue"]');
    await expect(resume).toHaveAccessibleName('继续生成场外与网络');
    const pending = await read(page);
    expect(pending.state).toEqual(flight.state);
    expect(pending.draft.stageStatus).toMatchObject({ story: 'ready', entities: 'ready', variables: 'ready', world: 'failed' });
    const failed = outbound(mock.calls.slice(8), 'Tokyo', 'v3')[3];
    expect(failed.TIME_WINDOW).toMatchObject({ from: boarding, to: landing.at });
    await loadGameReader(page, () => page.reload());
    await expect(resume).toBeEnabled();
    expect(await read(page)).toEqual(pending);
    // Switch the save preference while Story is frozen. Only the next new turn may use V2.
    await selectBook(page, 'v3', 'v2');
    await assistantScene(flight.state, 'v2', null, 'v3');
    mock.turn.failWorld = false;
    resumeByAssistant = true;
    const [operation] = await queryAssistant('现在请继续未完成阶段并结算。');
    expect(operation.operation).toMatchObject({ status: 'applied', changes: expect.arrayContaining([
      { path: '/turnNumber', before: 2, after: 3 },
    ]) });
    resumeByAssistant = false;
    await waitForCommittedTurn(page, 3);
    const landed = await settled(3, landing.at, landing.timeZone, landing.locationId, 39600, 'v2');
    expect(landed.state.economy.balances).toEqual({ JPY: { cash: 10000 }, USD: { cash: 4750 } });
    expect(landed.state.journal.at(-1)?.story).toEqual(pending.draft.story);
    expect(outbound(mock.calls.slice(12), 'Tokyo', 'v3', ['world'])[0].TIME_WINDOW).toEqual(failed.TIME_WINDOW);
    await assistantScene(landed.state, 'v2', 'geo-country-US');

    mock.turn = {
      story: '六小时后已过午夜。林舟收到十美元现金稿费，并在柜台用一千日元兑换了七美元。',
      variables: [cmd('worldClock', overnight), cmd('economy.incomes[royalty]', {
        currencyId: 'USD', source: '稿费', amount: 1000, status: 'received', account: 'cash', receivedAt: overnight,
      }), 'push economy.exchanges = ' + JSON.stringify({
        from: { currencyId: 'JPY', kind: 'cash' }, to: { currencyId: 'USD', kind: 'cash' }, sourceMinor: 1000,
        quote: { fromCurrencyId: 'JPY', toCurrencyId: 'USD', rate: '0.007', asOf: overnight, source: 'story', note: '柜台成交' },
      })],
    };
    await nextTurn(page, 4, '领取稿费，按柜台报价把一千日元兑换成美元。');
    const local = await settled(4, overnight, landing.timeZone, landing.locationId, 21600, 'v2');
    outbound(mock.calls.slice(13), 'Tokyo', 'v2');
    expect(local.state.economy.balances).toEqual({ JPY: { cash: 9000 }, USD: { cash: 6450 } });
    expect(Object.values(local.state.economy.incomes)).toMatchObject([{ receivedAt: overnight, currencyId: 'USD', amount: 1000 }]);
    expect(local.state.appliedCommands.filter(row => row.exchange)).toMatchObject([{ exchange: { at: overnight, netTargetMinor: 700 } }]);
    await assistantScene(local.state, 'v2', 'geo-country-US');

    await selectBook(page, 'v2', 'v3');
    mock.turn = {
      story: '十二小时后，林舟抵达北京。窗外的天空刚刚泛白。',
      entities: [cmd('locations[china]', { name: '中国' }), cmd('locations[beijing]', { name: '北京', parentId: 'china' })],
      variables: [cmd('worldClock', beijing), cmd('protagonist.locationId', 'beijing')],
    };
    const finalAction = '从洛杉矶乘航班回北京。';
    await nextTurn(page, 5, finalAction);
    const home = await settled(5, beijing.at, beijing.timeZone, beijing.locationId, 43200);
    expect(home.state.economy).toEqual(local.state.economy);
    expect(outbound(mock.calls.slice(17), 'Tokyo', 'v3')[3].TIME_WINDOW).toMatchObject({ from: overnight, to: beijing.at });
    await assistantScene(home.state, 'v3', 'china');
    await verifyBackup(page, browser, isMobile, home);
    expect(requests).toEqual(catalogRequests);

    await page.close();
    const reopened = await context.newPage();
    await reopened.goto('/');
    await openStoredSave(reopened, home.state.title);
    await waitForCommittedTurn(reopened, 5);
    expect(await read(reopened)).toEqual(home);
    await reopened.getByRole('button', { name: '撤回（4）', exact: true }).click();
    await reopened.getByRole('button', { name: '确认撤回', exact: true }).click();
    await expect(reopened.getByLabel('你的行动', { exact: true })).toHaveValue(finalAction);
    const restored = await read(reopened);
    expect(restored.edition).toBe('v3');
    expect(restored.state).toEqual({ ...local.state, revision: home.state.revision + 1, updatedAt: restored.state.updatedAt });
    await scene(reopened, restored.state);
    expect(mock.calls).toHaveLength(21);
    await info.attach('journey.json', { contentType: 'application/json', body: JSON.stringify({
      stages: mock.calls.map(call => call.model),
      turns: states.map(state => ({ turn: state.turnNumber, clock: state.worldClock, zone: state.timeZone, age: state.protagonist.age,
        locationId: state.protagonist.locationId, balances: state.economy.balances })),
      restored: { turn: restored.state.turnNumber, zone: restored.state.timeZone, edition: restored.edition },
    }, null, 2) });
  });
