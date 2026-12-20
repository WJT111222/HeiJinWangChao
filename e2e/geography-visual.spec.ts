import type { Locator, Page } from '@playwright/test';
import phase2 from '../src/tests/fixtures/phase2Creation.json' with { type: 'json' };
import { expect, test } from './helpers/test';
import { openLibrary, openStoredSave, waitForTicket } from './helpers/home';
import { travelFile } from './helpers/international';

// 固定 GeoNames 身份和 v1 种子。预览、存档馆和正文都应展示同一组楼群或票面纹路。
const samples = [
  { id: 'geo-gn-1850147', name: 'Tokyo', country: { code: 'JP', name: 'Japan' }, seed: 1801910292, firstTower: '0.0,111.8,25.6,24.2', ticketPrefix: 'M0 7.1L4 11.4' },
  { id: 'geo-gn-3448439', name: 'São Paulo', country: { code: 'BR', name: 'Brazil' }, seed: 342650497, firstTower: '0.0,89.3,15.3,46.7', ticketPrefix: 'M0 7.1L4 10.0' },
];
const longName = 'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch';
type Sample = (typeof samples)[number] | { name: string; country: { code: string; name: string }; id?: undefined };
type Theme = 'day' | 'night';

test.use({ reducedMotion: 'reduce' });

async function prepare(page: Page, sample: Sample, theme: Theme) {
  await page.route('**/city-fixture.html', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto('/city-fixture.html');
  await page.unroute('**/city-fixture.html');
  return page.evaluate(async ({ sample, theme, legacy }) => {
    const paths = ['/src/ui/creation/model.ts', '/src/ui/settings/model.ts', '/src/domain/cities/international.ts',
      '/src/services/storage/saveRepository.ts', '/src/tests/fixtures/turn.ts', '/src/services/storage/backup.ts',
      '/src/domain/openingCity.ts', '/src/app/product.ts'];
    const [creation, { defaultSettings, settingsKey }, { confirmManualCity }, { SaveRepository },
      { completeDraft, elapsedVariables, submission }, { serializeBackup }, { customCitySeed }, { PRODUCT_VERSION }] =
      await Promise.all(paths.map(path => import(path)));
    const { id, name, country } = sample;
    const city = id ? { id, name, region: country.name, geography: { country, source: 'geonames', dataVersion: '3.0.2' } }
      : confirmManualCity({ name, country });
    const settings = defaultSettings();
    settings.display.appearance = theme;
    for (const config of Object.values(settings.memory.summaries) as { automatic: boolean }[]) config.automatic = false;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
    // 一、二期样本没有地理时区，使用二期客户端保存的已定 V2 草稿恢复。
    const fields = { saveId: 'save-a', step: creation.creationStep.city, city: 'custom', customCity: city,
      cityConfirmed: true, customProfession: '教师', openingTimePending: undefined, openingPreference: '',
      person: { name: '林舟', age: '30', gender: '男性', appearance: '', personality: '' },
      worldClock: theme === 'day' ? '2026-10-18T08:00:00+08:00' : '2026-10-18T20:00:00+08:00' };
    const form = creation.CreationDraftSchema.parse({ ...legacy, ...fields });
    localStorage.setItem(creation.creationKey, JSON.stringify(creation.CreationSchema.parse(form)));
    let errorCode;
    try { creation.buildCreationState({ ...creation.newCreation(), ...fields }, settings); }
    catch (error) { if (error instanceof Error && 'code' in error) errorCode = error.code; else throw error; }
    const repo = await SaveRepository.open('geography-visual-source');
    try {
      const initial = await repo.create(creation.buildCreationState(form, settings));
      const turns = [];
      for (let i = 1; i <= 5; i++) {
        const variables = await elapsedVariables(repo, '沿着街道走了五分钟', 300);
        if (i === 1) variables.commands.unshift({ type: 'InitializeOpeningState', commandId: 'weather',
          evidence: '窗外落着小雨', changes: { weatherText: '小雨' } });
        const draft = await completeDraft(repo, { variables, narrative: '【旁白】窗外落着小雨。林舟撑着伞，沿着街道走了五分钟。' +
          '书店门口的檐下，几位客人正凑在一起翻看旧书。', summary: '雨中散步。',
          world: { worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [] } });
        await repo.commitTurn(submission(draft, i < 5 ? '沿街散步' : ''));
        const state = await repo.load(form.saveId);
        turns.push([state.turnNumber, state.openingCityId, state.weatherText]);
      }
      const file = await serializeBackup(await repo.exportBackup([form.saveId]), PRODUCT_VERSION);
      return { id: city.id, seed: customCitySeed(city.id), turns, file, errorCode, zone: initial.timeZone, clock: initial.worldClock };
    } finally { repo.close(); }
  }, { sample, theme, legacy: phase2.draft });
}

// 日间会重着色，比较所有几何坐标而不比较颜色、缩放或无障碍属性。
async function geometry(svg: Locator) {
  await expect(svg).toBeVisible();
  const shapes = await svg.locator('rect,path').evaluateAll(nodes => nodes.map(node =>
    node.getAttribute('d') ?? ['x', 'y', 'width', 'height'].map(key => node.getAttribute(key)).join(',')));
  expect(shapes.length).toBeGreaterThan(10);
  return shapes;
}

async function verify(page: Page, mobile: boolean, sample: Sample, theme: Theme) {
  const { id, seed, turns, file, errorCode, zone, clock } = await prepare(page, sample, theme);
  expect(errorCode).toBe('TIME_ZONE');
  expect(zone).toBeUndefined();
  expect(clock).toBe(theme === 'day' ? '2026-10-18T08:00:00+08:00' : '2026-10-18T20:00:00+08:00');
  if (sample.id) {
    expect(id).toBe(sample.id);
    expect(seed).toBe(sample.seed);
  } else expect(id).toMatch(/^geo-local-/);
  expect(turns).toEqual([1, 2, 3, 4, 5].map(i => [i, id, '小雨']));
  const capture = async (stage: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (process.env.GEO_VISUAL_EVIDENCE && test.info().repeatEachIndex === 0) await page.screenshot({ path: test.info().outputPath(stage + '.jpg'),
      animations: 'disabled', quality: 92 });
  };

  await page.goto('/#create');
  await expect(page.getByRole('button', { name: '国际开局', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-appearance', theme);
  // 旧草稿按已存国际身份恢复到行旅档案，仍逐项比较印章、地区、种子和完整剪影。
  const card = travelFile(page);
  await expect(card).toHaveAttribute('data-selected-city', id);
  await expect(card).toHaveAttribute('data-seed', String(seed));
  await expect(card.locator('.journey-name')).toHaveText(sample.name);
  await card.scrollIntoViewIfNeeded();
  const seal = [...sample.name][0];
  await expect(card.locator('.journey-seal')).toHaveText(seal);
  await expect(card.locator('.journey-region')).toHaveText(sample.country.name);
  let art = await geometry(card.locator('.journey-art svg'));
  if (sample.id) expect(art.find(value => value.startsWith('0.0,'))).toBe(sample.firstTower);
  if (!mobile) {
    await expect(page.locator('.dz-no')).toContainText('-' + sample.country.code);
    await expect(page.locator('.dz-city-seal')).toHaveText(seal);
  }
  await capture('preview');
  if (mobile) {
    await page.getByRole('button', { name: '展开完整车票预览' }).click();
    await expect(page.locator('.creation-ticket-band b')).toHaveText(sample.name);
    art = await geometry(page.locator('.creation-ticket-mid svg'));
    const pattern = await page.evaluate(async value => {
      const path = '/src/ui/home/ticketView.ts';
      return (await import(path)).guilloche(value);
    }, seed);
    expect(art).toEqual(pattern);
    if (sample.id) expect(art[0].startsWith(sample.ticketPrefix)).toBe(true);
    await capture('ticket');
  }
  await page.goto('/');
  await openLibrary(page);
  const importFile = { name: 'city.json', mimeType: 'application/json', buffer: Buffer.from(file) };
  const chooser = mobile ? page.waitForEvent('filechooser') : undefined;
  await page.getByRole('button', { name: '导入备份', exact: true }).click();
  const dialog = page.locator('.backup-import-dialog');
  if (chooser) await (await chooser).setFiles(importFile);
  else await dialog.locator('input[type=file]').setInputFiles(importFile);
  await expect(dialog.locator('.bk-tag')).toHaveText('新存档');
  await expect(dialog.locator('.bk-seal')).toHaveText(seal);
  await capture('import');
  await dialog.getByRole('button', { name: '导入存档' }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await openLibrary(page);
  if (mobile) {
    await waitForTicket(page, 0);
    await expect(page.locator('.mh-board')).toHaveAttribute('aria-label', new RegExp(sample.name));
    await expect(page.locator('.mh-em')).toHaveText(seal);
  }
  const save = page.locator(mobile ? '.mh-ticket[data-city=custom]' : '.save-card[data-city=custom]');
  await expect(save.locator(mobile ? '.mh-to span' : '.thumb .city')).toHaveText(sample.name);
  expect(await geometry(save.locator(mobile ? '.mh-mid svg' : '.thumb svg'))).toEqual(art);
  if (mobile) {
    const origin = save.locator('.mh-route > div:first-child span');
    await expect(origin).toHaveText('林舟');
    await expect(origin).toBeInViewport();
    if (sample.name === 'Tokyo') {
      const original = page.viewportSize()!;
      await page.setViewportSize({ width: 320, height: 568 });
      for (const field of [origin, save.locator('.mh-to span')]) {
        expect(await field.evaluate(el => {
          const text = document.createRange();
          text.selectNodeContents(el);
          return text.getClientRects().length;
        })).toBe(1);
      }
      await page.setViewportSize(original);
    }
  } else {
    const label = await save.locator('.thumb .city').boundingBox();
    const clip = await save.locator('.clip').boundingBox();
    expect(label!.x + label!.width).toBeLessThanOrEqual(clip!.x);
  }
  await capture('home');
  await openStoredSave(page);
  for (const stage of ['game', 'reload']) {
    if (stage === 'reload') await page.reload();
    await expect(page.locator('.game-layout.city-night')).toHaveAttribute('data-city', 'custom');
    await expect(page.locator('.atmo[data-city=custom][data-wx=rain]')).toHaveAttribute('data-time', theme);
    await expect(page.locator('.wx-rain')).toBeVisible();
    await expect(page.locator('.chapter').filter({ hasText: '第 5 回合' }).locator('.p-mark')).toHaveText(seal);
    await expect(page.locator(mobile ? '.mobile-city-pill .where b' : '.bar-city h1')).toHaveText(sample.name);
    if (mobile) {
      await expect(page.locator('.mobile-city-pill .mobile-seal')).toHaveText(seal);
      await expect(page.locator('.city-skyline')).toHaveCount(0);
    } else expect(await geometry(page.locator('.skyline-svg svg'))).toEqual(art);
    await capture(stage);
  }
}

for (const sample of samples) for (const theme of ['day', 'night'] as const) {
  const core = sample === samples[0] && theme === 'day' ? ' @core' : '';
  test(`国际城市 ${sample.name} ${theme} 创角、五回合、跨库导入与刷新 @ui-webkit${core}`, async ({ page, isMobile }) => {
    await verify(page, isMobile, sample, theme);
  });
}

test('本地手填长城市名跨库保留，窄屏预览与存档无横向溢出 @ui-webkit', async ({ page, isMobile }) => {
  await page.setViewportSize(isMobile ? { width: 320, height: 690 } : { width: 1024, height: 860 });
  await verify(page, isMobile, { name: longName, country: { code: 'GB', name: 'United Kingdom' } }, 'day');
});
