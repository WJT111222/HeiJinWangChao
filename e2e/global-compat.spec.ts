import type { Page } from '@playwright/test';
import type { GameState } from '../src/domain/state';
import type { TurnDraft } from '../src/domain/drafts';
import { inspectedContext } from '../src/services/ai/inspection';
import { pendingOpeningClock } from '../src/domain/openingTime';
import phase2 from '../src/tests/fixtures/phase2Creation.json' with { type: 'json' };
import { variableReply, variableTextEnvelope } from '../src/tests/fixtures/variableReply';
import { openWorldArchive, waitForCommittedTurn } from './helpers/gameLayout';
import { loadGameReader } from './helpers/gameReader';
import { expect, test } from './helpers/test';

test.use({ timezoneId: 'Pacific/Honolulu' });
const tags = { tag: ['@core', '@ui-webkit'] };
const packKey = 'heijin.opening-pack.v1:' + phase2.pack.id;

async function readGame(page: Page): Promise<{ state: GameState; draft: TurnDraft; edition: string }> {
  return page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open(), id = location.hash.slice(6);
    try {
      const { state, draft, instance } = await repo.loadGame(id);
      return { state, draft, edition: await repo.readOfficialEdition(id, instance) };
    } finally { repo.close(); }
  });
}

const samples = [
  { label: '重庆跨年 Z 草稿恢复', pack: false, start: '2026-01-01T00:30:00+08:00',
    end: '2026-01-01T00:40:00+08:00', currency: 'CNY', city: 'chongqing', edition: 'v2' },
  { label: '东京旧开局包套用', pack: true, start: '2025-12-31T23:58:00+09:00',
    end: '2026-01-01T00:08:00+09:00', currency: 'JPY', city: phase2.pack.settings.customCity.id, edition: 'v3' },
];

for (const sample of samples) test('二期' + sample.label + '，建档后首回合正式结算并刷新', tags, async ({ page }) => {
  const { pack, start, end, currency, city, edition } = sample;
  const calls: string[] = [], contexts: Record<string, unknown>[] = [];
  let initial: Awaited<ReturnType<typeof readGame>> | undefined;
  const story = pack ? '东京街角的咖啡馆里，林晨从除夕夜十一点五十八分坐到了元旦零点八分。'
    : '重庆街角的咖啡馆里，林晨从元旦零点三十分坐到了零点四十分。';
  const commands = [...(pack ? [start, end] : [end]).map(clock => 'set worldClock = "' + clock + '"'),
    'set opening.initialState = ' + JSON.stringify({ balances: [{ account: { currencyId: currency, kind: 'cash' }, amount: 9700 }] })];

  await page.exposeFunction('compatProvider', async (raw: string) => {
    const { model, messages } = JSON.parse(raw);
    const context = inspectedContext(messages);
    if (!context) throw Error('无法读取实际出站上下文');
    calls.push(model);
    contexts.push(context);
    // Inspect the actual new save before the Story response can change any candidates.
    if (model === 'story') initial = await readGame(page);
    return model === 'story' ? '<thinking>按当地时刻开场。</thinking><正文>' + story + '</正文><短期记忆>' + story + '</短期记忆><变量规划>[]</变量规划>'
      : model === 'entities' ? '<接触者>[]</接触者>' + variableReply({ commands: [] })
      : model === 'variables' ? variableTextEnvelope('<命令>\n' + commands.join('\n') + '\n</命令>')
      : JSON.stringify({ worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] });
  });
  await page.addInitScript(() => {
    const native = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.origin === location.origin) return native(input, init);
      if (url.origin !== 'https://compat.mock.invalid') throw Error('不允许外部请求');
      if (init?.method === 'GET') return Response.json({ data: [] });
      const content = await Reflect.get(window, 'compatProvider')(String(init?.body));
      return Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] });
    };
  });
  await page.goto('/prompts/manifest.json');
  await page.evaluate(async ({ key, raw }) => {
    const paths = ['/src/tests/fixtures/talentAi.ts', '/src/services/ai/configuration.ts',
      '/src/services/ai/credentials.ts', '/src/ui/settings/model.ts'];
    const [{ talentAi }, { saveAiConfig }, { CredentialVault }, { settingsKey }] = await Promise.all(paths.map(p => import(p)));
    const { config, settings } = talentAi('openai');
    config.channels[0].baseUrl = 'https://compat.mock.invalid/v1';
    saveAiConfig(localStorage, config);
    new CredentialVault(sessionStorage, localStorage).set(config.channels[0].id, 'synthetic-compat-only');
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    localStorage.setItem(key, raw);
  }, { key: pack ? packKey : 'heijin.creation.v2', raw: JSON.stringify(pack ? phase2.pack : phase2.draft) });
  await page.goto('/#create');
  if (pack) {
    await page.getByRole('button', { name: '我的开局包', exact: true }).click();
    await page.getByRole('radio', { name: new RegExp(phase2.pack.name) }).check();
    await page.getByRole('button', { name: '套用开局包', exact: true }).click();
    await page.getByRole('button', { name: '确认替换并套用' }).click();
  }
  await expect(page.getByText(pack ? '开局时间待确认' : '初始游戏时间：2026/01/01 00:30', { exact: true })).toBeVisible();
  await expect(page.locator('.creation-review dt:text-is("年龄") + dd')).toHaveText(pack ? '25' : '26');
  const draft = await page.evaluate(() => JSON.parse(localStorage.getItem('heijin.creation.v2')!));
  if (pack) {
    expect(draft).toMatchObject({ ...phase2.pack.settings, clockMode: 'local', openingTimePending: true, worldClock: pendingOpeningClock, step: 6 });
    expect(draft.saveId).not.toBe(phase2.pack.id);
  } else expect(draft).toEqual(phase2.draft);
  expect(calls).toEqual([]);
  await loadGameReader(page, () => page.getByRole('button', { name: '确认并创建存档', exact: true }).click());
  await waitForCommittedTurn(page, 1);
  expect(calls).toEqual(['story', 'entities', 'variables', 'world']);
  expect(initial).toMatchObject({ edition, state: { saveId: draft.saveId, openingCityId: city, turnNumber: 0,
    worldClock: draft.worldClock, protagonist: { age: Number(draft.person.age), birthDate: draft.person.birthDate } } });
  if (pack) {
    expect(initial?.state).toMatchObject({ openingTimePending: true, timeZone: 'Asia/Tokyo' });
    expect(contexts[0].OPENING_TIME).toMatchObject({ status: 'pending', timeZone: 'Asia/Tokyo' });
    expect(contexts[0].SAVE_STATE).toMatchObject({ worldClock: null });
  } else {
    expect(initial?.state.timeZone).toBeUndefined();
    expect(contexts[0].CURRENT_TIME).toEqual({ worldClock: start, worldWeekday: '星期四' });
  }
  expect(contexts[3].CURRENT_TIME).toMatchObject({ worldClock: end, worldWeekday: '星期四' });
  const saved = await readGame(page);
  expect(saved).toMatchObject({ edition, draft: { userInput: '' }, state: { saveId: draft.saveId, openingCityId: city,
    turnNumber: 1, worldClock: end, protagonist: { age: 26, birthDate: draft.person.birthDate },
    economy: { balances: { [currency]: { cash: 9700 } } }, journal: [{ story: { narrative: story },
      scene: { worldClock: pack ? start : phase2.draft.worldClock } }] } });
  expect(saved.state.timeZone).toBe(pack ? 'Asia/Tokyo' : undefined);
  expect(saved.state.openingTimePending).toBeUndefined();
  await loadGameReader(page, () => page.reload());
  await expect(page.locator('header[aria-label="城市与当前场景"] time')).toHaveAttribute('datetime', end);
  expect(await readGame(page)).toEqual(saved);
  expect(await page.evaluate(() => localStorage.getItem('heijin.creation.v2'))).toBeNull();
  if (pack) expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), packKey)).toEqual(phase2.pack);
  expect(calls).toHaveLength(4);
});

test('旧纪事 Z 与显式零偏移同刻分组，跨年展示、详情和年代筛选保留各自日期', tags, async ({ page, isMobile }) => {
  const times = { legacy: '2021-12-31T16:30:00.125Z', local: '2022-01-01T00:30:00.125+08:00', utc: '2021-12-31T16:30:00.125+00:00' };
  const cn = '2022年1月1日 00:30:00.125 UTC+08:00', utc = '2021年12月31日 16:30:00.125 UTC+00:00';
  await page.goto('/prompts/manifest.json');
  await page.evaluate(async times => {
    const paths = ['/src/services/storage/saveRepository.ts', '/src/tests/fixtures/world.ts',
      '/src/tests/fixtures/turn.ts', '/src/tests/fixtures/historyV2.ts'];
    const [{ SaveRepository }, { worldState, worldResult }, { completeDraft, submission }, { historyCommand, chronicle }] =
      await Promise.all(paths.map(p => import(p)));
    const repo = await SaveRepository.open();
    try {
      await repo.create(worldState());
      const variables = { commands: [], rejectedSuggestions: [], unresolved: [] };
      await repo.commitTurn(submission(await completeDraft(repo, { variables }), ''));
      const commands = Object.entries(times).map(([id, at]) => {
        const cmd = historyCommand(id, chronicle(id, { precision: 'instant', at }));
        cmd.entry.title = '新年纪事 ' + id;
        return cmd;
      });
      await repo.commitTurn(submission(await completeDraft(repo, { variables, world: worldResult(commands) }), ''));
    } finally { repo.close(); }
  }, times);
  await loadGameReader(page, () => page.goto('/#game/save-a'));
  const before = await readGame(page);
  expect(before.state.timeline).toEqual(expect.arrayContaining(Object.entries(times).map(([id, at]) =>
    expect.objectContaining({ id, chronicle: expect.objectContaining({ time: { precision: 'instant', at } }) }))));
  await openWorldArchive(page);
  await page.getByRole('complementary', { name: '世界资料' }).getByRole('button', { name: '历史时间轴', exact: true }).click();
  const slot = page.locator('.history-slot');
  await expect(slot).toHaveCount(1);
  await expect(slot).toHaveAttribute('data-time-key', 'instant:' + Date.parse(times.legacy));
  await expect(slot.locator('[data-history-id]')).toHaveCount(3);
  await expect(slot).toContainText(cn);
  await expect(slot).toContainText(utc);
  const year = page.getByRole('combobox', { name: '年代' });
  for (const value of ['2022', '2021']) {
    if (isMobile) {
      await year.click();
      await page.getByRole('option', { name: value + '年', exact: true }).click();
    } else await year.selectOption(value);
    await expect(slot.locator('.history-time time')).toHaveText(value === '2022' ? cn : utc);
    await expect(slot.locator('[data-history-id]')).toHaveCount(value === '2022' ? 2 : 1);
    if (value === '2022') {
      await slot.locator('[data-history-id="legacy"]').click();
      await expect(page.getByRole('article', { name: '纪事详情' })).toContainText(cn);
      await page.getByRole('button', { name: '返回时间轴' }).click();
    } else await expect(slot.locator('[data-history-id="utc"]')).toBeVisible();
  }
  expect(await readGame(page)).toEqual(before);
});

test('设备时区与旧国际档不同，正文诊断与开局结算均采用城市快照', tags, async ({ page }) => {
  await page.goto('/prompts/manifest.json');
  const result = await page.evaluate(async () => {
    const { sfOpening: sf } = await import('/src/tests/fixtures/openingSanFrancisco.ts' as string);
    const { buildCreationState, newCreation } = await import('/src/ui/creation/model.ts' as string);
    const { defaultSettings } = await import('/src/ui/settings/model.ts' as string);
    const { createTurnDraft, rerollStory } = await import('/src/domain/drafts.ts' as string);
    const { openingTimeZone } = await import('/src/domain/openingTime.ts' as string);
    const { parseStoryEnvelope } = await import('/src/services/validation/aiOutputs.ts' as string);
    const { openingSettlementIssue } = await import('/src/services/validation/turnCommit.ts' as string);
    const { settleTurn } = await import('/src/domain/turnCommit.ts' as string);
    const settings = defaultSettings();
    settings.runtime.useVariableStage = false;
    settings.prompts.actionOptions = false;
    const state = buildCreationState({ ...newCreation(), ...sf.form }, settings);
    delete state.timeZone;
    const initial = createTurnDraft(state.saveId, 0, 'open', 'opening', '', false, false, false);
    const candidate = (startAt: string, endAt: string) => {
      const raw = JSON.stringify([{ group: 'time', subjectHint: 'time:opening', observedFact: { startAt, endAt } }]);
      const text = sf.story.replace(/<变量规划>.*<\/变量规划>/, '<变量规划>' + raw + '</变量规划>');
      return rerollStory(initial, parseStoryEnvelope(text, 'opening', settings, 1, true, true, true, [], false, openingTimeZone(state)).story);
    };
    const bad = candidate(sf.startAt.replace('-07:00', '-08:00'), sf.endAt.replace('-07:00', '-08:00'));
    const failure = openingSettlementIssue(state, bad);
    const saved = settleTurn(state, candidate(sf.startAt, sf.endAt), state.updatedAt);
    return { diagnostic: failure?.diagnostic, before: state.worldClock, after: saved.worldClock, zone: saved.timeZone };
  });
  expect(result).toMatchObject({
    diagnostic: { reason: 'opening_offset', clockSource: 'story', expectedOffset: '-07:00', receivedOffset: '-08:00',
      savedTimeZone: 'America/Los_Angeles', useVariableStage: false },
    before: pendingOpeningClock, after: '1980-09-15T18:20:00-07:00', zone: 'America/Los_Angeles',
  });
});
