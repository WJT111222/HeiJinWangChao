import type { Locator, Page } from '@playwright/test';
import { aiConfigKey, type AiStage } from '../src/services/ai/configuration';
import { inspectedContext } from '../src/services/ai/inspection';
import { augustOpening as sf } from '../src/tests/fixtures/openingAugust';
import { talentAi } from '../src/tests/fixtures/talentAi';
import { settingsKey } from '../src/ui/settings/model';
import { goToCreationStep } from './helpers/creation';
import { closeWorkflowSheet, openWorkflow, waitForCommittedTurn, workflowTrigger } from './helpers/gameLayout';
import { confirmCity, openInternational, searchCity, selectCountry, travelFile } from './helpers/international';
import { beginCityChoice, setupJourney } from './helpers/internationalCreation';
import { stored } from './helpers/storyReading';
import { expect, test } from './helpers/test';

const button = (page: Page | Locator, name: string) => page.getByRole('button', { name, exact: true });
const draft = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('heijin.creation.v2')!));
const zone = (page: Page | Locator) => page.getByLabel('IANA 时区', { exact: true });
const local = sf.timeZone;
const cityId = sf.form.customCity.id;

async function inspect(page: Page, theme: string, name: string, focus: Locator) {
  await expect(focus).toBeVisible();
  await focus.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expect(focus).toBeInViewport();
  expect(await focus.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (!process.env.TZ_SHOTS || test.info().repeatEachIndex) return;
  await page.evaluate(() => document.fonts.ready);
  const path = [process.env.TZ_SHOTS, [test.info().project.name, theme, name].join('-') + '.png'].join('/');
  await page.screenshot({ path, animations: 'disabled', scale: 'css' });
}

async function createOpening(page: Page, theme: 'day' | 'night', timeZone: string, pauseCommit = false) {
  const calls: AiStage[] = [], context: ReturnType<typeof inspectedContext>[] = [];
  const replies = { ...sf, variables: theme === 'day' ? sf.variables : sf.mixedVariables };
  const { config, settings } = talentAi('deepseek');
  config.channels[0].baseUrl = 'https://opening.mock.invalid/v1';
  settings.display.appearance = theme;
  const fields = structuredClone(sf.form);
  fields.customCity.geography.timeZone = timeZone;
  await page.goto('/prompts/manifest.json');
  await page.evaluate(async ({ config, settings, aiConfigKey, settingsKey, fields }) => {
    const { newCreation, creationKey, creationStep } = await import('/src/ui/creation/model.ts' as string);
    const form = { ...newCreation(), ...fields, step: creationStep.confirm, saveId: 'save-a' };
    localStorage.setItem(creationKey, JSON.stringify(form));
    localStorage.setItem(aiConfigKey, JSON.stringify(config));
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    sessionStorage.setItem('heijin.credential.v1:' + config.channels[0].id, 'synthetic-opening-key');
  }, { config, settings, aiConfigKey, settingsKey, fields });
  // Intercept only the model transport. Playwright routing would disable browser caching on both reloads.
  await page.exposeFunction('openingReply', (raw: string) => {
    const payload = JSON.parse(raw);
    const stage: AiStage = payload.model;
    calls.push(stage);
    context.push(inspectedContext(payload.messages));
    return replies[stage];
  });
  await page.addInitScript(() => {
    const native = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.origin === location.origin) return native(input, init);
      if (url.href === 'https://opening.mock.invalid/v1/models' && init?.method === 'GET') return Response.json({ data: [] });
      if (url.href !== 'https://opening.mock.invalid/v1/chat/completions' || init?.method !== 'POST')
        throw Error('不允许外部请求');
      const content = await Reflect.get(window, 'openingReply')(String(init.body));
      return Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] });
    };
  });
  await page.goto('/');
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await expect(page.locator('.creation-review-city')).toContainText(timeZone);
  const create = button(page, '确认并创建存档');
  if (timeZone !== local) {
    const custom = button(page, '使用自定义时区');
    await expect(custom).toBeVisible();
    await expect(create).toBeDisabled();
    await custom.click();
  }
  if (pauseCommit) await page.evaluate(async () => {
    // Interrupt this page only after all four real candidates have reached IndexedDB.
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    SaveRepository.prototype.commitTurn = () => {
      Reflect.set(window, 'readyToCommit', true);
      return new Promise(() => {});
    };
  });
  await create.click();
  if (pauseCommit) {
    await page.waitForFunction(() => Reflect.get(window, 'readyToCommit'));
    await page.reload();
  }
  await page.getByTestId('story-reader').waitFor();
  return { calls, context };
}

for (const theme of ['day', 'night'] as const) {
  const tags = { tag: theme === 'day' ? ['@core', '@ui-webkit'] : ['@ui-webkit'] };
  const wrong = theme === 'day' ? 'Asia/Shanghai' : 'America/New_York';

  test(`开局时区 · 目录自定义、刷新与主动恢复 · ${theme}`, tags, async ({ page, isMobile }) => {
    const { calls } = await setupJourney(page, theme);
    await beginCityChoice(page);
    await inspect(page, theme, '01-china', button(page, '中国开局'));
    await openInternational(page);
    await searchCity(page, 'US', 'San Francisco', cityId);
    await confirmCity(page);
    const ticket = travelFile(page);
    const intro = page.getByLabel('城市介绍（可选）');
    await intro.fill('海湾上的桥与薄雾。');
    await expect(ticket).toContainText(local);
    await inspect(page, theme, '02-catalog', button(page, '修改时区'));
    await button(page, '修改时区').click();
    await zone(page).fill('US/Pacific');
    await expect(button(page, '使用自定义时区')).toHaveCount(0);
    await expect(button(page, '恢复默认时区')).toHaveCount(0);
    await zone(page).fill(wrong);
    await expect(ticket).toContainText('城市默认时区');
    await expect(ticket).toContainText(local);
    await expect(ticket).toContainText(wrong);
    await inspect(page, theme, '03-different', button(page, '恢复默认时区'));
    if (isMobile) await inspect(page, theme, '03b-confirm-custom', button(page, '使用自定义时区'));
    await button(page, '使用自定义时区').click();
    await expect(ticket).toContainText('起点已确认');
    if (theme === 'night') {
      const catalog = '**/geography/v1/**';
      await page.route(catalog, route => route.fulfill({ status: 503 }));
      await page.reload();
      await expect(ticket).toContainText('无法获取城市默认时区');
      await expect(ticket).toContainText(wrong);
      await expect(button(page, '恢复默认时区')).toHaveCount(0);
      await page.unroute(catalog);
    }
    await page.reload();
    await expect(ticket).toContainText(wrong);
    await expect(ticket).toContainText(local);
    if (isMobile) await button(page, '更换城市').click();
    await searchCity(page, 'US', 'San Francisco', cityId);
    await expect(ticket).toContainText(wrong);
    await button(page, '恢复默认时区').click();
    await expect(ticket).not.toContainText('当前使用时区');
    await confirmCity(page);
    await expect(intro).toHaveValue('海湾上的桥与薄雾。');
    await inspect(page, theme, '04-restored', button(page, '修改时区'));
    await goToCreationStep(page, 6);
    await expect(page.locator('.creation-review-city')).toContainText(local);
    expect((await draft(page)).customCity).toMatchObject({ id: cityId, geography: { timeZone: local } });
    expect(calls).toEqual([]);
  });

  test(`开局时区 · 手填地点更改需重新确认 · ${theme}`, tags, async ({ page, isMobile }) => {
    const { calls } = await setupJourney(page, theme);
    await beginCityChoice(page);
    await openInternational(page);
    await selectCountry(page, 'US');
    await button(page, '手动填写城市').click();
    const area = page.getByLabel('一级行政区（可选）');
    const name = page.getByLabel('城市或聚落名称', { exact: true });
    await area.selectOption('NY');
    await name.fill('New York');
    await zone(page).fill('America/New_York');
    const reconfirm = button(page, '确认当前时区');
    await name.fill(' New York ');
    await expect(reconfirm).toHaveCount(0);
    if (theme === 'day') await area.selectOption('CA');
    else await name.fill('Brooklyn');
    await expect(reconfirm).toBeVisible();
    await expect(button(page, '确认起点')).toBeDisabled();
    if (theme === 'day') await name.fill('San Francisco');
    await inspect(page, theme, '05-manual', reconfirm);
    await page.reload();
    await expect(reconfirm).toBeVisible();
    await page.getByRole('button', { name: /下一步/ }).click();
    await expect(reconfirm).toBeVisible();
    await button(page.getByRole('navigation', { name: '角色创建步骤' }), '确认与开局').click();
    await expect(reconfirm).toBeVisible();
    await expect(page.locator('.creation-review-city')).toHaveCount(0);
    await reconfirm.click();
    await confirmCity(page);
    await expect(travelFile(page)).toContainText('America/New_York');
    await expect(button(page, '恢复默认时区')).toHaveCount(0);
    await button(page, '修改时区').click();
    await zone(page).fill('UTC');
    await button(page, '取消选择').click();
    await expect(travelFile(page)).toContainText('America/New_York');
    expect((await draft(page)).customCity.geography.timeZone).toBe('America/New_York');
    await button(page, '修改时区').click();
    if (isMobile) await page.setViewportSize({ width: 320, height: 380 });
    const longZone = 'America/Argentina/ComodRivadavia';
    await zone(page).fill(longZone);
    await expect(zone(page)).toBeFocused();
    await confirmCity(page);
    await inspect(page, theme, '06-long-zone', travelFile(page).getByText(longZone, { exact: true }));
    expect(calls).toEqual([]);
  });

  test(`开局时区 · 旧金山纠正 ${wrong}、保留候选与主动续开 · ${theme}`, tags, async ({ page, isMobile }) => {
    const { calls, context } = await createOpening(page, theme, wrong);
    const note = page.getByRole('note', { name: '开局时间恢复' });
    await expect(note).toContainText('UTC-07:00');
    await expect(note).toContainText(theme === 'day' ? 'UTC+08:00' : 'UTC-04:00');
    const failed = await stored(page);
    expect(failed.state).toMatchObject({ turnNumber: 0, openingTimePending: true, timeZone: wrong });
    expect(failed.draft.stageStatus).toMatchObject({ story: 'ready', entities: 'ready', variables: 'failed' });
    const inspectZone = button(note, '检查开局时区');
    await inspect(page, theme, '07-failure', inspectZone);
    await inspectZone.click();
    const dialog = page.getByRole('dialog', { name: '检查开局时区' });
    await expect(dialog).toContainText('旧金山');
    await expect(dialog).toContainText('美国');
    await expect(zone(dialog)).toHaveValue(wrong);
    await expect(button(dialog, '确认修改')).toBeDisabled();
    await expect(dialog).toContainText(local);
    await expect(dialog).toContainText('保留正文');
    await inspect(page, theme, '08-repair', dialog);
    if (isMobile) {
      const viewport = page.viewportSize()!;
      await page.setViewportSize({ width: 320, height: 380 });
      await zone(dialog).fill('UTC');
      await expect(zone(dialog)).toBeFocused();
      await inspect(page, theme, '08b-keyboard', button(dialog, '确认修改'));
      await page.setViewportSize(viewport);
    }
    await button(dialog, '恢复默认时区').click();
    await expect(zone(dialog)).toHaveValue(local);
    await button(dialog, '取消').click();
    await expect(dialog).toHaveCount(0);
    expect(await stored(page)).toEqual(failed);
    await inspectZone.click();
    if (theme === 'night') await zone(dialog).fill(local);
    else await button(dialog, '恢复默认时区').click();
    await expect(zone(dialog)).toHaveValue(local);
    const save = button(dialog, '确认修改');
    await inspect(page, theme, '09-impact', save);
    await save.click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(/开局时区已更新为/)).toContainText(local);
    await page.reload();
    await expect(page.locator('.composer-workflow-action')).toHaveAccessibleName('继续生成主角与现场');
    await openWorkflow(page);
    await button(page, '检查开局时区').click();
    await expect(zone(dialog)).toHaveValue(local);
    await expect(button(dialog, '确认修改')).toBeDisabled();
    await button(dialog, '取消').click();
    if (isMobile) await closeWorkflowSheet(page);
    else if (await page.locator('.workflow-disclosure[open]').count()) await workflowTrigger(page).click();
    const restored = await stored(page);
    expect(restored.state).toMatchObject({ timeZone: local, turnNumber: 0, openingCityProfile: { geography: { timeZone: local } } });
    expect(restored.draft.story).toEqual(failed.draft.story);
    expect(restored.draft.entities).toEqual(failed.draft.entities);
    expect(restored.draft.userInput).toEqual(failed.draft.userInput);
    expect(calls).toEqual(['story', 'entities', 'variables']);
    await page.locator('.composer-workflow-action').click();
    await waitForCommittedTurn(page, 1);
    const { state } = await stored(page);
    expect(state).toMatchObject({ timeZone: local, worldClock: sf.endAt,
      protagonist: { locationId: 'motel-taohua-base' }, protagonistFaction: { organizationId: 'taohua_gang' },
      economy: { balances: { USD: { cash: 430000 } }, properties: { 'motel-asset': { name: '桃花汽车旅馆' } } },
      journal: [{ scene: { worldClock: sf.startAt }, story: failed.draft.story }] });
    await expect(button(page, '检查开局时区')).toHaveCount(0);
    await inspect(page, theme, '10-settled', page.getByTestId('story-reader'));
    expect(calls).toEqual(['story', 'entities', 'variables', 'variables', 'world']);
    // Prompt examples may mention Beijing. The live game context must contain only the effective zone.
    expect(context[0]?.OPENING_TIME).toMatchObject({ status: 'pending', timeZone: wrong });
    for (const [index, timeZone] of [[2, wrong], [3, local]] as const) {
      expect(context[index]).toMatchObject({ OPENING_TIME: { status: 'pending' },
        CURRENT_TIME: { timeZone }, SAVE_STATE: { timeZone, worldClock: null } });
    }
    expect(JSON.stringify(context[3])).not.toContain(wrong);
    await page.reload();
    await waitForCommittedTurn(page, 1);
    expect((await stored(page)).state).toEqual(state);
    expect(calls).toHaveLength(5);
  });
}

const recoveryTags = { tag: ['@core', '@ui-webkit'] };

test('校时复核 · 等价别名保留已完成的四阶段并直接结算', recoveryTags, async ({ page, isMobile }) => {
  const { calls } = await createOpening(page, 'night', local, true);
  const finish = button(page, '完成本回合结算');
  await expect(finish).toBeEnabled();
  const ready = await stored(page);
  expect(ready.draft.stageStatus).toMatchObject({ story: 'ready', entities: 'ready', variables: 'ready', world: 'ready' });
  await openWorkflow(page);
  await button(page, '检查开局时区').click();
  const dialog = page.getByRole('dialog', { name: '检查开局时区' });
  await zone(dialog).fill('US/Pacific');
  await expect(dialog).toContainText('当前已使用等价时区');
  await expect(dialog).not.toContainText('需重新生成');
  await expect(button(dialog, '确认修改')).toBeDisabled();
  await expect(button(dialog, '恢复默认时区')).toBeDisabled();
  await inspect(page, 'night', '16-equivalent', dialog);
  await button(dialog, '取消').click();
  if (isMobile) await closeWorkflowSheet(page);
  else if (await page.locator('.workflow-disclosure[open]').count()) await workflowTrigger(page).click();
  // Exercise the transaction too, even when the UI has correctly disabled this no-op.
  const changes = await page.evaluate(async () => {
    const { SaveRepository } = await import('/src/services/storage/saveRepository.ts' as string);
    const repo = await SaveRepository.open();
    const writes: string[] = [];
    const store = IDBObjectStore.prototype;
    const put = store.put;
    try {
      const before = await repo.loadVariableSnapshot('save-a');
      store.put = function (...args) { writes.push(this.name); return put.apply(this, args); };
      const after = await repo.setOpeningTimeZone(before, 'US/Pacific');
      return { writes, sameEpoch: before.epoch === after.epoch };
    } finally { store.put = put; repo.close(); }
  });
  expect(changes).toEqual({ writes: [], sameEpoch: true });
  expect(await stored(page)).toEqual(ready);
  expect(calls).toEqual(['story', 'entities', 'variables', 'world']);
  await finish.click();
  await waitForCommittedTurn(page, 1);
  expect((await stored(page)).state).toMatchObject({ timeZone: local, worldClock: sf.endAt, journal: [{ story: ready.draft.story }] });
  expect(calls).toEqual(['story', 'entities', 'variables', 'world']);
});

// Stall only the local geography files. Delayed responses can arrive even after an abort.
function holdCatalog() {
  const native = window.fetch.bind(window);
  let blocked = true, offline = false;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  Reflect.set(window, 'catalogMode', (mode: 'offline' | 'online') => {
    blocked = false;
    offline = mode === 'offline';
    release();
  });
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.pathname.startsWith('/geography/v1/')) {
      if (blocked) await pending;
      if (offline) throw new TypeError('Offline');
    }
    return native(input, init);
  };
}
const catalogMode = (page: Page, mode: 'offline' | 'online') =>
  page.evaluate(mode => Reflect.get(window, 'catalogMode')(mode), mode);

async function restoredChoice(page: Page, theme: 'day' | 'night') {
  await page.goto('/prompts/manifest.json');
  await page.evaluate(async fields => {
    const { newCreation, creationKey, creationStep } = await import('/src/ui/creation/model.ts' as string);
    localStorage.setItem(creationKey, JSON.stringify({ ...newCreation(), ...fields, step: creationStep.city }));
  }, sf.form);
  const { calls } = await setupJourney(page, theme);
  await page.evaluate(holdCatalog);
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  await button(page, '修改时区').click();
  await zone(page).fill('America/New_York');
  await expect(travelFile(page)).toContainText('正在核对城市默认时区');
  await expect(button(page, '确认起点')).toBeDisabled();
  return calls;
}

test('校时复核 · 草稿等待、跳步及离线知情确认', recoveryTags, async ({ page }) => {
  const calls = await restoredChoice(page, 'day');
  await inspect(page, 'day', '11-loading', button(page, '确认起点'));
  await zone(page).press('Enter');
  await button(page.getByRole('navigation', { name: '角色创建步骤' }), '确认与开局').click();
  await expect(page.locator('.creation-review-city')).toHaveCount(0);
  await expect(button(page, '确认起点')).toBeDisabled();
  expect((await draft(page)).cityTimeZoneDraft).toBe('America/New_York');
  await catalogMode(page, 'offline');
  const ticket = travelFile(page);
  await expect(ticket).toContainText('暂时无法获取城市默认时区');
  await expect(ticket).toContainText('America/New_York');
  await expect(button(page, '恢复默认时区')).toHaveCount(0);
  const use = button(page, '使用当前时区');
  await inspect(page, 'day', '13-offline', use);
  await zone(page).fill('Not/A_Zone');
  await expect(use).toBeDisabled();
  await zone(page).fill('America/New_York');
  await use.click();
  await expect(ticket).toContainText('起点已确认');
  await catalogMode(page, 'online');
  await goToCreationStep(page, 6);
  await expect(page.locator('.creation-review-city')).toContainText('America/New_York');
  expect((await draft(page)).customCity.geography.timeZone).toBe('America/New_York');
  expect(calls).toEqual([]);
});

test('校时复核 · 目录超时后重新核对，最新输入优先', { tag: '@ui-webkit' }, async ({ page }) => {
  await page.clock.install();
  const calls = await restoredChoice(page, 'night');
  const ticket = travelFile(page);
  await page.clock.fastForward(5100);
  await expect(ticket).toContainText('核对超时');
  const retry = button(page, '重新核对');
  await inspect(page, 'night', '14-timeout', retry);
  await retry.click();
  await expect(ticket).toContainText('正在核对城市默认时区');
  await zone(page).fill('US/Pacific');
  await catalogMode(page, 'online');
  await expect(button(page, '确认起点')).toBeEnabled();
  await expect(zone(page)).toHaveValue('US/Pacific');
  await expect(button(page, '使用自定义时区')).toHaveCount(0);
  await expect(button(page, '恢复默认时区')).toHaveCount(0);
  await inspect(page, 'night', '15-alias', button(page, '确认起点'));
  await zone(page).fill('America/New_York');
  await expect(ticket).toContainText(local);
  await expect(ticket).toContainText('America/New_York');
  await expect(button(page, '使用自定义时区')).toBeEnabled();
  await inspect(page, 'night', '12-different', button(page, '恢复默认时区'));
  await button(page, '恢复默认时区').click();
  await expect(zone(page)).toHaveValue(local);
  await confirmCity(page);
  expect((await draft(page)).customCity.geography.timeZone).toBe(local);
  expect(calls).toEqual([]);
});

test('校时复核 · 开局包在确认页核对，换包后不能沿用离线确认', { tag: '@ui-webkit' }, async ({ page }) => {
  const { calls } = await setupJourney(page, 'day');
  await page.evaluate(async fields => {
    const { newCreation } = await import('/src/ui/creation/model.ts' as string);
    const { OpeningPackStore } = await import('/src/ui/creation/openingPacks.ts' as string);
    for (const timeZone of ['America/New_York', 'Asia/Tokyo']) {
      fields.customCity.geography.timeZone = timeZone;
      new OpeningPackStore(localStorage).save(timeZone, { ...newCreation(), ...fields });
    }
  }, sf.form);
  await page.getByRole('button', { name: /开始新游戏/ }).click();
  const create = button(page, '确认并创建存档');
  for (const timeZone of ['America/New_York', 'Asia/Tokyo']) {
    await page.evaluate(holdCatalog);
    await button(page, '我的开局包').click();
    await page.getByRole('radio', { name: new RegExp(timeZone) }).check();
    await button(page, '套用开局包').click();
    await button(page, '确认替换并套用').click();
    await expect(page.locator('.creation-review-city')).toContainText(timeZone);
    await expect(create).toBeDisabled();
    await catalogMode(page, 'offline');
    await expect(button(page, '使用当前时区')).toBeVisible();
    await expect(create).toBeDisabled();
    await button(page, '使用当前时区').click();
    await expect(create).toBeEnabled();
    await goToCreationStep(page, 1);
  }
  expect(calls).toEqual([]);
});

test('校时复核 · 存档加载期间不能修改，离线纠正并主动续开', recoveryTags, async ({ page, isMobile }) => {
  const { calls } = await createOpening(page, 'day', 'Asia/Shanghai');
  const note = page.getByRole('note', { name: '开局时间恢复' });
  await expect(note).toContainText('UTC-07:00');
  const before = await stored(page);
  await page.evaluate(holdCatalog);
  await button(note, '检查开局时区').click();
  const dialog = page.getByRole('dialog', { name: '检查开局时区' });
  const input = zone(dialog);
  await input.fill('America/New_York');
  await input.press('Enter');
  await expect(dialog).toContainText('正在核对城市默认时区');
  await expect(button(dialog, '确认修改')).toBeDisabled();
  await inspect(page, 'day', '17-dialog-loading', dialog);
  await catalogMode(page, 'offline');
  await expect(dialog).toContainText('暂时无法获取城市默认时区');
  await expect(button(dialog, '恢复默认时区')).toHaveCount(0);
  expect(await stored(page)).toEqual(before);
  const save = button(dialog, '使用当前时区');
  await input.fill('Unknown/City');
  await expect(save).toBeDisabled();
  if (isMobile) {
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 380 });
    const longZone = 'America/Argentina/ComodRivadavia';
    await input.fill(longZone);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(longZone);
    await expect(input).toBeInViewport({ ratio: 1 });
    await expect(save).toBeInViewport({ ratio: 1 });
    const field = (await input.boundingBox())!, submit = (await save.boundingBox())!;
    expect(field.y + field.height).toBeLessThanOrEqual(submit.y);
    await expect(dialog.locator('.city-zone-notice b')).toHaveText(longZone);
    for (const selector of ['fieldset', '.modal-body', '.mobile-sheet-footer', '.city-zone-notice'])
      expect(await dialog.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await inspect(page, 'day', '19-keyboard', input);
    await page.setViewportSize(viewport);
  }
  await input.fill(local);
  await expect(dialog).toContainText(local);
  await inspect(page, 'day', '18-dialog-offline', dialog);
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.composer-workflow-action')).toHaveAccessibleName('继续生成主角与现场');
  const after = await stored(page);
  expect(after.state).toMatchObject({ timeZone: local, turnNumber: 0, openingCityProfile: { geography: { timeZone: local } } });
  expect(after.draft).toMatchObject({ story: before.draft.story, entities: before.draft.entities, userInput: before.draft.userInput });
  expect(calls).toEqual(['story', 'entities', 'variables']);
  await page.locator('.composer-workflow-action').click();
  await waitForCommittedTurn(page, 1);
  await inspect(page, 'day', '20-offline-settled', page.getByTestId('story-reader'));
  expect((await stored(page)).state).toMatchObject({ timeZone: local, worldClock: sf.endAt, journal: [{ story: before.draft.story }] });
  expect(calls).toEqual(['story', 'entities', 'variables', 'variables', 'world']);
});
